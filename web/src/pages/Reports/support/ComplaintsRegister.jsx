// src/pages/Reports/support/ComplaintsRegister.jsx
//
// The Complaints register (/reports/support/register): every complaint the
// viewer can open, one line each, paged / sorted / searched on the server
// (sp_RptSupportRows). It is also where every support summary number lands:
// the drill half of the address (g, person, rollup, key, flag, age, …)
// narrows it to exactly the rows that number counted, so the total here
// equals the cell. A strip of totals over the whole filtered set sits on top.
import { useMemo } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { MaterialReactTable } from "material-react-table";
import { ExternalLink } from "lucide-react";

import { Chip, Combobox, IconButton, PageHeader, Tooltip } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import useServerTable from "../../../hooks/useServerTable";
import { useUserDirectory } from "../../../hooks/useUserDirectory";
import { SUPPORT_ENDPOINTS } from "../../../api/supportQueries";
import { formatDate, formatDateTime } from "../../../utils/format";
import { statusTone } from "../../Support/ticketStatus";
import { ReportFilterRow } from "../sales/SalesReport";
import { readFilters, writeFilters } from "../sales/salesReportUtils";
import { formatMins } from "./columns";
import { SUPPORT_REPORTS } from "./reports";
import { STATUS_CODES, clearDrill, drillWords, isDrill, readDrill, registerBody } from "./supportReportUtils";

const report = SUPPORT_REPORTS.register;
const fs = (px) => `calc(${px}rem / 15)`;
const dash = (v) => (v === null || v === undefined || v === "" ? "—" : v);
const STATUS_LABELS = { active: "Open + on hold", open: "Open", onhold: "On hold", resolved: "Resolved", closed: "Closed", rejected: "Rejected" };
const STATUS_OPTIONS = STATUS_CODES.map((value) => ({ value, label: STATUS_LABELS[value] }));
const ORIGIN = { team: "team", category: "category", product: "category", priority: "ageing" };
const ticketUrl = (r) => `/support/tickets/${r.TicketId}`;

// MRT column; `id` is the server sort key (sp_RptSupportRows @SortBy) when sortable.
const column = (id, header, cell, sortable = false, extra = {}) => ({
  id, header, accessorFn: (r) => r[id], enableSorting: sortable, Cell: ({ row }) => cell(row.original), ...extra,
});

function Stat({ label, value, tone, p }) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", minWidth: fs(110) }}>
      <span style={{ fontSize: fs(12), color: p.text.secondary, fontWeight: 500 }}>{label}</span>
      <span style={{ fontSize: fs(20), fontWeight: 700, color: tone ?? p.text.primary, fontVariantNumeric: "tabular-nums" }}>{value}</span>
    </Box>
  );
}

export default function ComplaintsRegister() {
  const p = useTheme().tokens;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams, report), [searchParams]);
  const drill = useMemo(() => readDrill(searchParams), [searchParams]);
  const directory = useUserDirectory();

  // Filter changes keep the drill half of the address; they replace the history entry.
  const update = (patch) => {
    const own = writeFilters({ ...filters, ...patch }, report);
    const keep = new URLSearchParams(searchParams);
    for (const k of ["preset", "from", "to", "line", ...report.filterKeys]) keep.delete(k);
    for (const [k, v] of Object.entries(own)) keep.set(k, v);
    setSearchParams(keep, { replace: true });
  };
  const setParam = (key, value) => {
    const next = new URLSearchParams(searchParams);
    if (value == null) next.delete(key); else next.set(key, String(value));
    // Picking a person is a plain "assigned to" filter: never rolled up.
    if (key === "person") next.delete("rollup");
    setSearchParams(next, { replace: true });
  };

  const line = report.lines.find((l) => l.value === filters.line) ?? report.lines[0];
  const body = registerBody(filters, drill);

  const columns = useMemo(() => [
    column("ticketNo", "Number", (r) => <Link to={ticketUrl(r)} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 600 }}>{r.TicketNo}</Link>, true),
    column("raised", "Raised on", (r) => formatDateTime(r.CreatedAt, { empty: "—" }), true),
    column("customer", "Customer", (r) => (
      <Box sx={{ display: "flex", flexDirection: "column" }}>
        <span>{dash(r.CustomerName)}</span>
        {r.CustomerMobile && <span style={{ fontSize: fs(12), color: p.text.secondary }}>{r.CustomerMobile}</span>}
      </Box>
    ), true),
    column("subject", "Complaint", (r) => dash(r.Subject)),
    column("product", "Product · model", (r) => dash([r.BrandName, r.ProductName, r.ModelNo].filter(Boolean).join(" · "))),
    column("category", "Category", (r) => dash(r.CategoryName), true),
    column("priority", "Priority", (r) => dash(r.PriorityName), true),
    column("channel", "Channel", (r) => dash(r.ChannelName)),
    column("office", "Office", (r) => dash(r.BranchName), true),
    column("assignee", "Assigned to", (r) => r.AssigneeName || "Unassigned", true),
    column("status", "Status", (r) => <Chip label={r.StatusName || "—"} size="sm" tone={statusTone(r.StatusCode)} />, true),
    column("due", "Due", (r) => formatDateTime(r.DueAt, { empty: "—" }), true),
    column("overdue", "Overdue by", (r) => (r.OverdueMins != null
      ? <span style={{ color: p.error.main, fontWeight: 600 }}>{formatMins(r.OverdueMins)}</span> : "—"), true),
    column("resolved", "Resolved on", (r) => formatDateTime(r.ResolvedAt, { empty: "—" }), true),
    column("resolveTime", "Time to resolve", (r) => (r.ResolveMins != null ? (
      <span style={{ color: r.OnTime === 0 ? p.error.main : undefined }}>
        {formatMins(r.ResolveMins)}{r.OnTime === 0 ? " · late" : r.OnTime === 1 ? " · on time" : ""}
      </span>
    ) : "—"), true),
    column("resolution", "Resolution", (r) => dash(r.ResolutionName)),
    column("reopened", "Reopened", (r) => (r.ReopenCount ? `${r.ReopenCount}×` : "—"), true),
    column("escalated", "Escalated to", (r) => (r.EscalatedToName ? `${r.EscalatedToName} · ${formatDate(r.EscalatedAt)}` : "—"), true),
    // 240: MRT's 180 default cut this header at 2560 (column px do not grow with the root font)
    column("brandNo", "Brand complaint no.", (r) => dash(r.BrandTicketNo), false, { size: 240 }),
  ], [p]);

  const { table, response, totalRecords } = useServerTable({
    columns,
    queryKey: "support-register",
    endpoint: SUPPORT_ENDPOINTS.reports.supportRows,
    dataKey: "rows",
    extraParams: body,
    enabled: !filters.error,
    initialPageSize: 25,
    getRowId: (r, i) => `${r.TicketId ?? "n"}-${i}`,
    muiSearchTextFieldProps: { placeholder: "Search number, customer, mobile, model or brand no." },
    enableRowActions: true,
    renderRowActions: ({ row }) => (
      <Tooltip title="Open complaint">
        <IconButton size="sm" variant="ghost" tone="primary" aria-label="Open complaint" data-testid={`open-ticket-${row.original.TicketId}`}
          onClick={(e) => { e.stopPropagation(); navigate(ticketUrl(row.original)); }}>
          <ExternalLink size={16} />
        </IconButton>
      </Tooltip>
    ),
    muiTableBodyRowProps: ({ row }) => ({ hover: true, sx: { cursor: "pointer" }, onClick: () => navigate(ticketUrl(row.original)) }),
  });

  const sums = response?.sums ?? {};
  const total = Number(totalRecords) || 0;
  const people = useMemo(() => [...directory.values()]
    .map((u) => ({ value: Number(u.Id), label: u.FullName || u.Username || `#${u.Id}` }))
    .sort((a, b) => a.label.localeCompare(b.label)), [directory]);
  const personName = response?.person?.Name ?? directory.get(drill.PersonId)?.FullName;
  const words = drillWords(drill, { personName, label: searchParams.get("lbl") });
  const graded = (Number(sums.OnTime) || 0) + (Number(sums.Late) || 0);
  const origin = ORIGIN[drill.GroupBy] ? SUPPORT_REPORTS[ORIGIN[drill.GroupBy]] : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader
        title={report.title}
        subtitle={words ?? report.subtitle}
        breadcrumb={origin ? [{ label: origin.title, to: origin.path }] : undefined}
        actions={<HelpGuide guide={HELP_GUIDES[report.guide]} />}
      />
      <Helmet>
        <title>PRD Infotech | {report.title}</title>
      </Helmet>

      <ReportFilterRow report={{ ...report, dateMeans: line.dateMeans }} filters={filters} onChange={update} />

      <Box sx={{ display: "flex", alignItems: "center", gap: fs(8), flexWrap: "wrap" }}>
        <Box sx={{ width: fs(170) }}>
          <Combobox size="sm" fullWidth placeholder="Any status" options={STATUS_OPTIONS} data-testid="filter-status"
            value={STATUS_OPTIONS.find((o) => o.value === drill.StatusCode) ?? null}
            onChange={(opt) => setParam("status", opt?.value ?? null)} />
        </Box>
        <Box sx={{ width: fs(200) }}>
          <Combobox size="sm" fullWidth placeholder="Anyone" options={people} data-testid="filter-assignee"
            value={drill.PersonId && !drill.Rollup ? (people.find((o) => o.value === drill.PersonId) ?? { value: drill.PersonId, label: personName ?? `#${drill.PersonId}` }) : null}
            onChange={(opt) => setParam("person", opt?.value ?? null)} />
        </Box>
        {words && (
          <Chip size="sm" tone="info" label={words} data-testid="drill-chip"
            onDelete={() => setSearchParams(clearDrill(searchParams), { replace: true })} />
        )}
      </Box>

      {filters.error ? (
        <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14) }}>{filters.error}</Box>
      ) : (
        <Box data-testid="register-strip" sx={{ display: "flex", gap: fs(24), flexWrap: "wrap", px: fs(4) }}>
          <Stat p={p} label={`Complaints · ${line.label.toLowerCase()}`} value={total.toLocaleString("en-IN")} />
          <Stat p={p} label="Still open" value={Number(sums.OpenNow || 0).toLocaleString("en-IN")} />
          <Stat p={p} label="Overdue now" value={Number(sums.OverdueNow || 0).toLocaleString("en-IN")} tone={Number(sums.OverdueNow) ? p.error.main : undefined} />
          <Stat p={p} label="Resolved" value={Number(sums.ResolvedN || 0).toLocaleString("en-IN")} />
          <Stat p={p} label="Avg time to resolve" value={Number(sums.ResolvedN) ? formatMins(Number(sums.ResolveMinsSum) / Number(sums.ResolvedN)) : "—"} />
          <Stat p={p} label="Resolved on time" value={graded ? `${((100 * (Number(sums.OnTime) || 0)) / graded).toFixed(1)}%` : "—"} />
        </Box>
      )}

      <div data-testid="complaints-register">
        <MaterialReactTable table={table} />
      </div>
    </Box>
  );
}
