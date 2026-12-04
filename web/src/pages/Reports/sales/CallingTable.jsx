// src/pages/Reports/sales/CallingTable.jsx
//
// The rows behind a Calling report number (159), shared by the drill page and
// the caller page's tabs. Three shapes: call rows (dial, dial_first), contact
// rows (contact, given) and the caller page's leads. A chip row with counts
// narrows in place; every row carries a solid chip and a 3px left edge from
// reportKey (the lead's status wins over the result). Actions come first:
// Call history, Open lead, and on contact rows a manager of the list can tick
// and Pull back / Give to… with the Calling Lists dialogs.
import { useMemo, useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { CalendarX, ExternalLink, History, Undo2, Users } from "lucide-react";

import { Button, Checkbox, Chip, EmptyState, IconButton, Skeleton } from "../../../components/ui";
import { useApiQuery } from "../../../hooks/useApiQuery";
import useUiScale from "../../../hooks/useUiScale";
import { SALES_ENDPOINTS } from "../../../api/salesQueries";
import { CALLING_ENDPOINTS, CALL_RESULT, call, refreshCalling } from "../../../api/callingQueries";
import { reportKey } from "../../../styles/tokens";
import { statusChipColors } from "../../Sales/leadStatus";
import ContactHistoryDrawer from "../../Sales/CallingLists/ContactHistoryDrawer";
import GiveModal from "../../Sales/CallingLists/GiveModal";
import Tip from "../../Sales/CallingLists/Tip";
import { ActionDialog } from "../../Sales/CallingLists/ContactsTab";
import { handOutBlock } from "../../Sales/CallingLists/CallingLists";
import { ReportTable } from "../ReportShell";
import {
  CONTACT_LABEL, CONTACT_ORDER, LEAD_LABEL, LEAD_ORDER, RESULT_LABEL, RESULT_ORDER, contactState, durText, isCallRow, leadState, resultOf, rowKey, rowLabel,
} from "./calling";
import { rowsCsv } from "./salesReportUtils";

const fs = (px) => `calc(${px}rem / 15)`;
const int = (n) => Number(n || 0).toLocaleString("en-IN");
const rupees = (n) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** Which shape a drill's metric draws. */
export const shapeOf = (metric) => (metric === "contact" || metric === "given" ? "contact" : "call");

/** The drill query; the page and its table share it through the cache (one request). Refetches on focus. */
export const useCallingRows = (body, enabled = true) => useApiQuery({
  queryKey: ["salesRows", "calling", body], endpoint: SALES_ENDPOINTS.reports.salesRows, params: body,
  enabled, retry: false, showErrorMessage: false, staleTime: 0,
});

/** After a hand-over: every calling screen, and this report's summary and rows. */
export function refreshReport(qc) {
  refreshCalling(qc);
  qc.invalidateQueries({ queryKey: ["salesReport"] });
  qc.invalidateQueries({ queryKey: ["salesRows"] });
}

const when = (iso) => {
  if (!iso) return null;
  const d = dayjs(iso);
  return d.isSame(dayjs(), "day") ? d.format("HH:mm") : d.format("D MMM HH:mm");
};
const csvTime = (iso) => (iso ? dayjs(iso).format("YYYY-MM-DD HH:mm") : null);

// Chip filters per shape: what a row is, its words, and the hue of its chip.
const CHIPS = {
  call: { of: (r) => resultOf(r), label: RESULT_LABEL, order: RESULT_ORDER,
    key: { no_answer: "stock", busy: "stock", callback: "late", not_interested: "stock", wrong_number: "lost", dnc: "lost", interested: "new", duplicate: "stock" } },
  contact: { of: (r, now) => contactState(r, now), label: CONTACT_LABEL, order: CONTACT_ORDER,
    key: { notcalled: "stock", held: "stock", callback: "late", cbover: "idle", pool: "stock", lead: "new", closed: "stock" } },
  lead: { of: (r) => leadState(r), label: LEAD_LABEL, order: LEAD_ORDER, key: { open: "new", won: "won", lost: "lost" } },
};

/** A solid chip on reportKey; wrong number / do not call are outlined in red. `active` = a picked filter (filled, white text). */
export function KeyChip({ label, k, outlined = false, notInt = false, active = false, ...rest }) {
  if (active) return <Chip size="sm" variant="solid" tone="primary" colors={{ bg: reportKey[k].bg, text: reportKey[k].text }} label={label} {...rest} />;
  if (outlined) return <Chip size="sm" variant="outlined" tone="error" colors={{ bg: "transparent", text: reportKey.lost.text }} label={label} {...rest} />;
  const text = k === "stock" ? (notInt ? reportKey.stock.chipText : reportKey.stock.text) : reportKey[k].text;
  return <Chip size="sm" colors={{ bg: reportKey[k].bg, text }} label={label} {...rest} />;
}

const leadStatusCell = (r) => (r.StatusCode
  ? <Chip size="sm" label={r.StatusName || r.StatusCode} colors={statusChipColors(r.StatusCode)} />
  : "—");

// The columns of each shape: `value` is the plain text (search, CSV); `cell` draws it.
function specsOf(shape, { p, now, rows, gaps }) {
  const listCell = (r) => (Number(r.CanOpen) && r.CallListId
    ? <Link to={`/sales/calling-lists/${r.CallListId}`} onClick={(e) => e.stopPropagation()} style={{ color: p.text.primary }}>{r.CallListName}</Link>
    : r.CallListName ?? "—");
  const contact = { key: "contact", header: "Contact", hint: "The person on the list. The name shows only to a manager of the list, or on your own calls of today.",
    value: (r) => r.LeadName ?? null, cell: (r) => <span style={{ fontWeight: 600 }}>{r.LeadName ?? "—"}</span> };
  const mobile = { key: "mobile", header: "Mobile", hint: "The number, shown only to a manager of the list.", value: (r) => r.MobileNo ?? null };
  const list = { key: "list", header: "List", hint: "The calling list the contact is on. Click it to open the list.", value: (r) => r.CallListName ?? null, cell: listCell };
  const chip = (header, hint) => ({ key: "result", header, hint, size: 110, value: (r) => rowLabel(r, now),
    cell: (r) => <KeyChip label={rowLabel(r, now)} {...rowKey(r, now)} /> });
  // 120: the header (uppercase + sort arrows) is wider than the embedded table's 80 px floor and was cut to "CALL BAC…".
  const callbackAt = { key: "callbackAt", header: "Call back at", hint: "When the call back is booked for; kept or missed once it is known.", size: 120,
    value: (r) => csvTime(r.CallbackAt),
    cell: (r) => {
      if (!r.CallbackAt) return "—";
      const out = isCallRow(r) && (r.Detail2 === "kept" || r.Detail2 === "missed") ? r.Detail2 : null;
      return (
        <Box component="span" sx={{ display: "inline-flex", gap: fs(6), alignItems: "center" }}>
          {when(r.CallbackAt)}
          {out && <KeyChip label={out} k={out === "kept" ? "won" : "late"} />}
        </Box>
      );
    } };
  const leadStatus = { key: "leadStatus", header: "Lead status", hint: "The status of the lead this contact became, as it stands today.", size: 120,
    value: (r) => r.StatusName ?? null, cell: leadStatusCell };
  const showMobile = rows.some((r) => r.MobileNo);

  if (shape === "lead") {
    return [
      { key: "lead", header: "Lead", hint: "The lead this call made.", value: (r) => r.LeadName ?? null, cell: contact.cell },
      { key: "made", header: "Made on", hint: "When the caller saved Interested and the lead was made.", value: (r) => csvTime(r.EventAt), cell: (r) => when(r.EventAt) },
      { key: "statusNow", header: "Status now", hint: "The lead's status today: green won, red lost, indigo still open.", value: (r) => r.StatusName ?? null,
        cell: (r) => <KeyChip label={r.StatusName || LEAD_LABEL[leadState(r)]} {...rowKey(r, now)} /> },
      ...(showMobile ? [mobile] : []), list,
      { key: "notes", header: "Notes", hint: "What the caller wrote on the call.", size: 150, value: (r) => r.Notes ?? null },
    ];
  }
  if (shape === "contact") {
    return [
      contact, ...(showMobile ? [mobile] : []), list,
      { key: "with", header: "With", hint: "Who holds the contact now (for a hand-out, who got it).", value: (r) => r.HeldByName ?? r.PersonName ?? null },
      chip("Status", "Where the contact stands now: not called yet, call back, lead, closed…"),
      { key: "givenAt", header: "Given at", hint: "When the contact was handed to the person who has it.", value: (r) => csvTime(r.HeldAt ?? r.EventAt),
        cell: (r) => when(r.HeldAt ?? r.EventAt) ?? "—" },
      { key: "tries", header: "Tries", hint: "How many times this contact has been called.", align: "right", size: 64, value: (r) => (r.Tries == null ? null : Number(r.Tries)) },
      { key: "lastResult", header: "Last result", hint: "What the last call on this contact came to.", value: (r) => CALL_RESULT[r.LastResult] ?? r.LastResult ?? null },
      { key: "lastCalled", header: "Last called", hint: "When this contact was last called.", value: (r) => csvTime(r.LastCalledAt), cell: (r) => when(r.LastCalledAt) ?? "—" },
      callbackAt, leadStatus,
    ];
  }
  return [
    { key: "when", header: "When", hint: "When the result was saved. “not dialled”: saved without tapping Call.", value: (r) => csvTime(r.EventAt),
      cell: (r) => (
        <Box component="span" sx={{ display: "inline-flex", flexDirection: "column" }}>
          <span>
            {when(r.EventAt)}
            {r.Amount == null && <span style={{ marginLeft: fs(6), color: reportKey.zero, fontSize: fs(12) }}>not dialled</span>}
          </span>
          {gaps?.[r.RefId] && (
            <span data-testid="call-gap" style={{ color: reportKey.late.text, fontSize: fs(12), fontWeight: 600 }}>
              {`no calls for ${durText(gaps[r.RefId])} before this`}
            </span>
          )}
        </Box>
      ) },
    contact, ...(showMobile ? [mobile] : []), list,
    { key: "caller", header: "Caller", hint: "Who made the call.", value: (r) => r.PersonName ?? null },
    chip("Result", "What the call came to. On a lead, the colour follows the lead's status today."),
    { key: "notes", header: "Notes", hint: "What the caller wrote on the call.", size: 150, value: (r) => r.Notes ?? null },
    { key: "try", header: "Try no.", hint: "Which call on this contact it was: 1 is the first.", align: "right", size: 64,
      value: (r) => (r.AttemptsBefore == null ? null : Number(r.AttemptsBefore) + 1) },
    callbackAt, leadStatus,
  ];
}

/** A drill's CSV: the columns of its shape, the rows as plain text. */
export function callingCsv(shape, rows, now = dayjs()) {
  const specs = specsOf(shape, { p: { text: {} }, now, rows });
  return rowsCsv(specs, rows.map((r) => Object.fromEntries(specs.map((c) => [c.key, c.value(r)]))));
}

const IN_HAND = ["held", "callback"];

export default function CallingTable({
  body, shape = shapeOf(body.Metric), canAct = false, initialChip = "all", gaps = null, sortRows = null, enabled = true, testId = "calling-rows-table",
}) {
  const p = useTheme().tokens;
  const scale = useUiScale();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const now = dayjs();
  const [chip, setChip] = useState(initialChip);
  const [sel, setSel] = useState(() => new Set());
  const [dialog, setDialog] = useState(null); // "give" | "recall"
  const [drawer, setDrawer] = useState(null);
  const { data, isLoading, error } = useCallingRows(body, enabled);

  const all = useMemo(() => (sortRows ? sortRows(data?.rows ?? []) : data?.rows ?? []), [data, sortRows]);
  const chips = CHIPS[shape];
  const counts = all.reduce((m, r) => { const c = chips.of(r, now); m[c] = (m[c] ?? 0) + 1; return m; }, {});
  const rows = chip === "all" ? all : all.filter((r) => chips.of(r, now) === chip);
  const total = data?.total ?? 0;

  // Ticking: contact rows in hand, on a list the viewer manages, for a `calling` edit holder.
  const selectable = (r) => canAct && shape === "contact" && Boolean(Number(r.CanOpen)) && IN_HAND.includes(r.Detail1);
  const picked = rows.filter((r) => sel.has(r.RefId));
  const oneList = picked.length > 0 && new Set(picked.map((r) => r.CallListId)).size === 1;
  const list = oneList ? { Id: picked[0].CallListId, Name: picked[0].CallListName, Status: picked[0].CallListStatus } : null;
  const block = list && handOutBlock(list);
  const ticks = rows.filter(selectable);
  const toggle = (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allTicked = ticks.length > 0 && ticks.every((r) => sel.has(r.RefId));
  const done = () => { setSel(new Set()); refreshReport(qc); };

  const specs = specsOf(shape, { p, now, rows: all, gaps });
  // Sized to what the widest row draws (tick + history + open lead, 34 design px each), never under
  // the "Actions" header; MRT takes px, so the design px follow the root font size.
  const icons = Math.max(0, ...rows.map((r) => Number(selectable(r)) + Number(Boolean(canAct && r.ContactId)) + Number(Boolean(Number(r.LeadCanOpen) && r.LeadId))));
  const actions = {
    key: "actions",
    size: Math.round(Math.max(ticks.length ? 110 : 80, icons * 34 + 24) * scale),
    grow: false,
    // never sortable: while loading every cell is blank, so it read as sortable and the arrows cut "Actions" to "ACT…"
    sortable: false,
    header: ticks.length ? (
      <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: fs(6) }}>
        <Checkbox size="sm" checked={allTicked} onChange={() => setSel(allTicked ? new Set() : new Set(ticks.map((r) => r.RefId)))} aria-label="Tick every contact in hand" data-testid="tick-all" />
        Actions
      </Box>
    ) : "Actions",
    cell: ({ _r: r }) => (
      <Box sx={{ display: "flex", alignItems: "center", gap: fs(2) }} onClick={(e) => e.stopPropagation()}>
        {selectable(r) && <Checkbox size="sm" checked={sel.has(r.RefId)} onChange={() => toggle(r.RefId)} aria-label="Tick this contact" data-testid={`tick-${r.RefId}`} />}
        {/* contactHistory is a `calling` edit route: nobody else gets the button. */}
        {canAct && r.ContactId && (
          <Tip title="See every call on this contact: who rang, when, what came of it and their notes">
            <IconButton size="sm" tone="info" aria-label="Call history" onClick={() => setDrawer(r.ContactId)} data-testid={`history-${r.RefId}`}><History size={16} /></IconButton>
          </Tip>
        )}
        {Boolean(Number(r.LeadCanOpen)) && r.LeadId && (
          <Tip title="Open the lead this contact became">
            <IconButton size="sm" tone="primary" aria-label="Open lead" onClick={() => navigate(`/sales/leads/${r.LeadId}`)} data-testid={`open-lead-${r.RefId}`}><ExternalLink size={16} /></IconButton>
          </Tip>
        )}
      </Box>
    ),
  };
  const columns = [actions, ...specs.map((c) => ({ ...c, cell: (row) => (c.cell ? c.cell(row._r) : row[c.key] ?? "—") }))];
  const tableRows = rows.map((r) => ({ _r: r, ...Object.fromEntries(specs.map((c) => [c.key, c.value(r)])) }));
  const edge = (row) => { const k = rowKey(row._r, now); return k.outlined ? null : reportKey[k.k].dot ?? reportKey[k.k].text; };

  if (error) return <Box sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>Failed to load these rows.</Box>;
  if (data && !all.length) return <EmptyState icon={<CalendarX />} title="Nothing here in this period" />;

  const context = data?.truncated ? `Showing the first ${int(all.length)} of ${int(total)} — narrow the dates` : `${int(total)} ${total === 1 ? "row" : "rows"}`;
  const wonTotal = data?.sums?.WonValueTotal;
  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: 0 }} data-testid={`${testId}-wrap`}>
      <Box sx={{ px: fs(12), py: fs(8), display: "flex", alignItems: "center", gap: fs(6), flexWrap: "wrap", fontSize: fs(13), color: p.text.secondary }}>
        {isLoading ? <Skeleton variant="text" width={180} /> : (
          <>
            <span role={data?.truncated ? "status" : undefined}>{context}</span>
            {Number(wonTotal) > 0 && <span style={{ color: reportKey.won.text, fontWeight: 600 }}>· won {rupees(wonTotal)}</span>}
            <Box sx={{ width: fs(8) }} />
            <Chip size="sm" tone="primary" variant={chip === "all" ? "solid" : "tonal"} label={`All ${int(all.length)}`} onClick={() => setChip("all")} data-testid="chip-all" aria-pressed={chip === "all"} />
            {chips.order.filter((c) => counts[c]).map((c) => (
              <KeyChip key={c} k={chips.key[c]} outlined={c === "wrong_number" || c === "dnc"} label={`${chips.label[c]} ${int(counts[c])}`}
                active={chip === c} onClick={() => setChip(chip === c ? "all" : c)} aria-pressed={chip === c} data-testid={`chip-${c}`} />
            ))}
          </>
        )}
      </Box>
      {picked.length > 0 && (
        <Box data-testid="bulk-bar" sx={{ display: "flex", alignItems: "center", gap: 1, mx: fs(12), mb: fs(8), p: `${fs(8)} ${fs(12)}`, background: p.primary.subtle, borderRadius: fs(8) }}>
          <Box sx={{ fontWeight: 700, fontSize: fs(13) }}>{`${picked.length} ticked`}</Box>
          <Box sx={{ flex: 1 }} />
          <Tip title={!oneList ? "Pick contacts of one list" : block ?? "Hand the ticked contacts to one person now."}>
            <Button size="sm" leftIcon={<Users size={14} />} disabled={!oneList || Boolean(block)} onClick={() => setDialog("give")} data-testid="bulk-give">Give to…</Button>
          </Tip>
          <Tip title={oneList ? "Take the ticked contacts back from their callers into the pool." : "Pick contacts of one list"}>
            <Button size="sm" variant="tonal" leftIcon={<Undo2 size={14} />} disabled={!oneList} onClick={() => setDialog("recall")} data-testid="bulk-recall">Pull back</Button>
          </Tip>
        </Box>
      )}
      {/* Keyed by its columns: MRT keeps the first column order it saw, so a Mobile column arriving with the rows would land last. */}
      <ReportTable key={specs.map((c) => c.key).join()} rows={tableRows} columns={columns} rowKey={(row) => `${row._r.Metric}-${row._r.RefId}`} testId={testId} loading={isLoading} rowEdge={edge} embedded />

      {dialog === "give" && list && (
        <GiveModal open list={list} contactIds={picked.map((r) => r.ContactId)} moveCallbacks={picked.every((r) => r.Detail1 === "callback")}
          onClose={() => { setDialog(null); done(); }} onDone={() => refreshReport(qc)} />
      )}
      {dialog === "recall" && list && (
        <ActionDialog open title={`Pull back ${picked.length} contacts?`} confirmText="Pull back" confirmTip="Send them back to the pool now." onClose={() => setDialog(null)} onDone={done}
          message="They go back to the pool and can be handed out again. Booked call backs are pulled back too."
          action={() => call(CALLING_ENDPOINTS.recall, { CallListId: list.Id, ContactIds: picked.map((r) => r.ContactId), IncludeCallbacks: true })} />
      )}
      <ContactHistoryDrawer contactId={drawer} onClose={() => setDrawer(null)} />
    </Box>
  );
}
