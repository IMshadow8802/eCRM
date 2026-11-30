// src/pages/Reports/sales/CallingRows.jsx
//
// /reports/sales/calling/rows?metric=…: the rows behind one Calling report
// number (159), as call rows or contact rows (CallingTable). Filters stay in
// the address; a filter change keeps the drill half. Export only for a
// manager of lists (`calling` view).
import { useMemo } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarX } from "lucide-react";

import { Card, EmptyState, PageHeader } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import { useAccess } from "../../../hooks/useAccess";
import { REPORTS } from "./reports";
import { ReportFilterRow } from "./SalesReport";
import CallingTable, { callingCsv, shapeOf, useCallingRows } from "./CallingTable";
import { drillBody, drillTitle, exportName, readDrill, readFilters, writeFilters } from "./salesReportUtils";

const fs = (px) => `calc(${px}rem / 15)`;
const report = REPORTS.calling;
const FILTER_KEYS = ["preset", "from", "to", "line", ...report.filterKeys];

export default function CallingRows() {
  const p = useTheme().tokens;
  const access = useAccess("calling");
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams, report), [searchParams]);
  const drill = useMemo(() => readDrill(searchParams), [searchParams]);
  const ok = Boolean(drill.Metric) && ["dial", "dial_first", "contact", "given"].includes(drill.Metric);
  const body = drillBody(report, filters, drill);
  const shape = shapeOf(drill.Metric);
  const { data } = useCallingRows(body, ok && !filters.error);
  const rows = data?.rows ?? [];

  const update = (patch) => {
    const next = new URLSearchParams(searchParams);
    for (const k of FILTER_KEYS) next.delete(k);
    for (const [k, v] of Object.entries(writeFilters({ ...filters, ...patch }, report))) next.set(k, v);
    setSearchParams(next, { replace: true });
  };
  const qs = new URLSearchParams(writeFilters({ ...filters, CallerId: null }, report)).toString();
  const back = `${report.path}${qs ? `?${qs}` : ""}`;

  // Whose rows: a caller line's drill names the person (who rang, or who holds them).
  const person = drill.GroupKey && filters.line === "caller" ? rows[0]?.PersonName ?? rows[0]?.HeldByName : null;
  const title = data ? drillTitle(drill, data.total ?? 0) : report.title;

  const exportCsv = () => {
    const blob = new Blob([callingCsv(shape, rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportName(report, filters, person);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  let content;
  if (!ok) {
    content = <EmptyState icon={<CalendarX />} title="This link is not complete" action={<Link to={report.path} style={{ color: p.primary.main, fontWeight: 600 }}>Back to {report.title}</Link>} />;
  } else if (filters.error) content = <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>{filters.error}</Box>;
  else content = <CallingTable body={body} shape={shape} canAct={access.edit} />;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader title={title} subtitle={person ?? undefined} breadcrumb={[{ label: report.title, to: back }]} actions={<HelpGuide guide={HELP_GUIDES.salesCallingRows} />} />
      <Helmet>
        <title>PRD Infotech | {report.title}</title>
      </Helmet>
      <ReportFilterRow report={report} filters={filters} onChange={update} hideLines
        onExport={access.view ? exportCsv : undefined} canExport={rows.length > 0} />
      <Card padding="none" sx={{ display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
        {content}
      </Card>
    </Box>
  );
}
