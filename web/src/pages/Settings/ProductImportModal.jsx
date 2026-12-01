// src/pages/Settings/ProductImportModal.jsx — upload the price list + stock sheet (163).
// The sheet is read in the browser (any layout; only the model number must be
// mapped), sent in 500-row chunks, each one transaction. A failed chunk stops the
// run; Continue resends from that chunk (a replayed chunk changes nothing, so a
// resume never double-counts). Lazy: the only importer of utils/sheetRead's
// read-excel-file on this page. No download of anything (owner ruling 4).
import { useEffect, useMemo, useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { CloudUpload, FileSpreadsheet } from "lucide-react";

import { Button, Combobox, Modal, Tooltip } from "../../components/ui";
import { useApiQuery } from "../../hooks/useApiQuery";
import { SALES_ENDPOINTS } from "../../api/salesQueries";
import { PRODUCT_ENDPOINTS } from "../../api/shopQueries";
import { call } from "../../api/callingQueries";
import { chunks, readSheet } from "../../utils/sheetRead";
import { MAX_ROWS, REASONS, buildRows, guessMapping, targetsFor } from "./productSheet";

const fs = (px) => `calc(${px}rem / 15)`;
const COUNTS = [["Rows", "Rows read"], ["NewModels", "New models"], ["PriceChanges", "Price changes"], ["StockRows", "Stock updated"], ["Skipped", "Skipped"]];
const ZERO = Object.fromEntries(COUNTS.map(([k]) => [k, 0]));
const SHOW_SKIPPED = 50;

function Note({ tone = "info", children, testId }) {
  const p = useTheme().tokens;
  const t = p[tone] ?? p.info;
  return (
    <Box role={tone === "error" ? "alert" : "status"} data-testid={testId}
      sx={{ background: t.subtle, border: `1px solid ${t.border}`, color: p.text.primary, borderRadius: fs(8), p: `${fs(10)} ${fs(12)}`, fontSize: fs(13), mt: 1.5 }}>
      {children}
    </Box>
  );
}

export default function ProductImportModal({ open, onClose }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const { data: branchData } = useApiQuery({ queryKey: ["branches"], endpoint: SALES_ENDPOINTS.users.fetchBranches, showErrorMessage: false });
  const offices = useMemo(() => (branchData?.branches ?? []).filter((b) => b.IsActive !== false && b.IsActive !== 0), [branchData]);
  const targets = useMemo(() => targetsFor(offices), [offices]);

  const [sheet, setSheet] = useState(null); // { name, headers, rows }
  const [mapping, setMapping] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // { importId, at (next chunk), counts, skipped, unknown, done, totals }
  const [run, setRun] = useState(null);

  // Offices can arrive after the sheet was read: a stock-code heading then still finds its office.
  useEffect(() => {
    if (!sheet || run) return;
    const guess = guessMapping(sheet.headers, offices);
    setMapping((m) => m.map((t, i) => (t === "ignore" && guess[i]?.startsWith("stock:") ? guess[i] : t)));
  }, [offices]); // only when the offices change: a hand-picked column is kept

  const rows = useMemo(() => (sheet ? buildRows(sheet.rows, mapping) : []), [sheet, mapping]);
  const hasCode = mapping.includes("Code");
  const started = Boolean(run);

  const onFile = async (file) => {
    if (!file) return;
    setError(""); setRun(null); setSheet(null);
    let read;
    try { read = await readSheet(file); } catch { return setError("Could not read this file. Save it as .xlsx or .csv and try again."); }
    if (!read.rows.length) return setError("This sheet has no rows");
    if (read.rows.length > MAX_ROWS) return setError("A sheet can have at most 50,000 rows");
    setSheet({ name: file.name, headers: read.headers, rows: read.rows });
    setMapping(guessMapping(read.headers, offices));
  };

  const go = async () => {
    const parts = chunks(rows);
    setBusy(true); setError("");
    let state = run;
    if (!state) {
      const s = await call(PRODUCT_ENDPOINTS.startImport, { FileName: sheet.name });
      if (!s.ok) { setBusy(false); return setError(s.message); }
      state = { importId: s.data?.importId, at: 0, counts: { ...ZERO }, skipped: [], unknown: new Map(), cats: new Map(), done: false, totals: null };
    }
    for (let i = state.at; i < parts.length; i += 1) {
      const r = await call(PRODUCT_ENDPOINTS.importChunk, { ImportId: state.importId, rows: parts[i] });
      if (!r.ok) {
        setRun({ ...state, at: i });
        setBusy(false);
        return setError(`${r.message}. Stopped at sheet row ${parts[i][0].RowNo + 1}; nothing is lost — press Continue.`);
      }
      const counts = { ...state.counts };
      for (const [k] of COUNTS) counts[k] += Number(r.data?.counts?.[k] ?? 0);
      const unknown = new Map(state.unknown);
      for (const u of r.data?.unknownStockCodes ?? []) unknown.set(u.StockCode, (unknown.get(u.StockCode) ?? 0) + Number(u.Cells ?? 0));
      const cats = new Map(state.cats);
      for (const u of r.data?.unknownCategories ?? []) cats.set(u.Category, (cats.get(u.Category) ?? 0) + Number(u.Rows ?? 0));
      state = { ...state, at: i + 1, counts, skipped: [...state.skipped, ...(r.data?.skipped ?? [])], unknown, cats };
    }
    const f = await call(PRODUCT_ENDPOINTS.finishImport, { ImportId: state.importId, RowsRead: rows.length });
    setBusy(false);
    setRun({ ...state, done: f.ok, totals: f.ok ? f.data : null });
    if (!f.ok) return setError(`${f.message}. Press Continue to finish.`);
    ["products", "model-lookup", "price-changes"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  };

  const shown = run?.totals ? { ...run.counts, ...run.totals, Rows: run.totals.RowsRead ?? run.counts.Rows } : run?.counts;
  const total = rows.length;
  const sent = run ? Math.min(run.at * 500, total) : 0;

  return (
    <Modal open={open} onClose={() => !busy && onClose?.()} size="xl" dismissOnBackdrop={false} data-testid="product-import-modal">
      <Modal.Header title="Import price list and stock" subtitle="Model numbers are matched; new ones are added. A blank price keeps the old one." icon={<FileSpreadsheet size={18} />} onClose={() => !busy && onClose?.()} />
      <Modal.Body>
        {!sheet ? (
          <Box component="label" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]); }}
            sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1, p: 4, border: `2px dashed ${p.border.strong}`, borderRadius: fs(12), background: p.surface.subtle, cursor: "pointer", textAlign: "center" }}>
            <CloudUpload size={32} color={p.primary.main} />
            <Box sx={{ fontWeight: 700 }}>Drop the sheet here, or browse</Box>
            <Box sx={{ fontSize: fs(13), color: p.text.secondary }}>
              .xlsx or .csv · one row per model · columns for model number, price, MRP, incentive, brand, category, and one stock column per showroom or godown (headed with its stock code)
            </Box>
            <input type="file" accept=".xlsx,.csv" hidden data-testid="product-sheet-file" onChange={(e) => onFile(e.target.files?.[0])} />
          </Box>
        ) : (
          <>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5, fontSize: fs(13) }}>
              <FileSpreadsheet size={16} color={p.success.main} />
              <Box sx={{ flex: 1 }}><b>{sheet.name}</b>{` · ${sheet.rows.length.toLocaleString("en-IN")} rows · ${sheet.headers.length} columns`}</Box>
              {!started && <Button size="sm" variant="ghost" onClick={() => setSheet(null)}>Change file</Button>}
            </Box>
            <Box sx={{ fontSize: fs(13), fontWeight: 600, mb: 1 }}>
              What is in each column? <Box component="span" sx={{ color: p.text.secondary, fontWeight: 500 }}>Only the model number is required. A stock column is matched to the office with that stock code (set it on the Offices page).</Box>
            </Box>
            <Box sx={{ display: "flex", gap: 1, overflowX: "auto", pb: 1 }}>
              {sheet.headers.map((h, j) => (
                <Box key={`${h}-${j}`} sx={{ minWidth: fs(160), flex: `0 0 ${fs(160)}` }} data-testid={`pmap-col-${j}`}>
                  <Box sx={{ fontWeight: 600, fontSize: fs(12), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h}</Box>
                  <Box sx={{ fontSize: fs(12), color: p.text.tertiary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", mb: 0.5 }}>{sheet.rows[0]?.[j] || "—"}</Box>
                  <Combobox size="sm" options={targets} disableClearable disabled={busy || started}
                    value={targets.find((t) => t.value === mapping[j]) ?? targets.find((t) => t.value === "ignore")}
                    onChange={(o) => setMapping((m) => m.map((t, i) => (i === j ? o?.value ?? "ignore" : t)))} data-testid={`pmap-${j}`} />
                </Box>
              ))}
            </Box>
            {!hasCode && <Note tone="error" testId="no-code">Choose which column is the model number. Nothing can be imported without one.</Note>}
            {started && !run.done && (
              <Box sx={{ fontSize: fs(13), color: p.text.secondary, mt: 1 }} data-testid="import-progress">{`${sent.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} rows sent`}</Box>
            )}
            {shown && (
              <Box sx={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 1, mt: 1.5 }} data-testid="product-import-counts">
                {COUNTS.map(([k, label]) => (
                  <Box key={k} sx={{ background: p.surface.subtle, borderRadius: fs(8), p: 1 }} data-testid={`pcount-${k}`}>
                    <Box sx={{ fontSize: fs(11), color: p.text.secondary }}>{label}</Box>
                    <Box sx={{ fontSize: fs(18), fontWeight: 700 }}>{Number(shown[k] ?? 0).toLocaleString("en-IN")}</Box>
                  </Box>
                ))}
              </Box>
            )}
            {run?.unknown?.size > 0 && (
              <Note tone="warning" testId="unknown-codes">
                {`No office has these stock codes, so their cells were left out: ${[...run.unknown].map(([c, n]) => `${c} (${n})`).join(", ")}. Add the code on the Offices page and import again.`}
              </Note>
            )}
            {run?.cats?.size > 0 && (
              <Note tone="warning" testId="unknown-categories">
                {`These categories are not on the Lookups page, so those models kept their category (prices and stock were saved): ${[...run.cats].map(([c, n]) => `${c} (${n})`).join(", ")}. Add the category under Lookups and import again.`}
              </Note>
            )}
            {run?.skipped?.length > 0 && (
              <Box component="table" data-testid="skipped-table" sx={{ width: "100%", borderCollapse: "collapse", mt: 1.5, fontSize: fs(12), "& th, & td": { textAlign: "left", p: fs(6), borderBottom: `1px solid ${p.border.subtle}` } }}>
                <thead><tr><th>Sheet row</th><th>Model</th><th>Why</th></tr></thead>
                <tbody>
                  {run.skipped.slice(0, SHOW_SKIPPED).map((s) => (
                    <tr key={`${s.RowNo}-${s.Reason}`}><td>{s.RowNo + 1}</td><td>{s.Code || "—"}</td><td>{REASONS[s.Reason] ?? s.Reason}</td></tr>
                  ))}
                  {run.skipped.length > SHOW_SKIPPED && <tr><td colSpan={3}>{`…and ${run.skipped.length - SHOW_SKIPPED} more`}</td></tr>}
                </tbody>
              </Box>
            )}
          </>
        )}
        {error && <Note tone="error" testId="product-import-error">{error}</Note>}
        {run?.done && <Note tone="success" testId="product-import-done">Price list imported. Stock numbers now show “as of” this upload.</Note>}
      </Modal.Body>
      <Modal.Footer>
        {run?.done ? <Button onClick={onClose} data-testid="product-import-close">Done</Button> : (
          <>
            <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Tooltip title={started ? "Send the rest of the sheet, from where it stopped" : "Send the sheet in parts of 500 rows"}>
              <span>
                <Button disabled={!sheet || !hasCode || !rows.length} loading={busy} onClick={go} data-testid="product-import-go">
                  {started ? "Continue" : `Import ${rows.length.toLocaleString("en-IN")} rows`}
                </Button>
              </span>
            </Tooltip>
          </>
        )}
      </Modal.Footer>
    </Modal>
  );
}
