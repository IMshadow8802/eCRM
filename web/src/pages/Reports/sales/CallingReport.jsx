// src/pages/Reports/sales/CallingReport.jsx
//
// The Calling report (159): a work sheet, Today by default. Lines = Caller
// (three bands: in hand now · calls in the period · those leads today) or
// Calling list. Every non-zero number links to its rows; a zero is grey.
// A caller with no calls still has a line. Sorted by Calls; any heading sorts.
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarX } from "lucide-react";
import dayjs from "dayjs";

import { Card, Chip, EmptyState, PageHeader, Skeleton } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { useAccess } from "../../../hooks/useAccess";
import { SALES_ENDPOINTS } from "../../../api/salesQueries";
import { WORK_ENDPOINTS } from "../../../api/workQueries";
import { LIST_STATUS } from "../../../api/callingQueries";
import { keyInk, reportKey } from "../../../styles/tokens";
import { COLUMNS } from "./columns";
import { REPORTS } from "./reports";
import SummaryTable from "./SummaryTable";
import { ReportFilterRow } from "./SalesReport";
import { DEFAULT_HOURS, OLD_WAIT_MIN, ageMinutes, ageText, isIdle, lastCallText } from "./calling";
import { drillUrl, exportName, lineView, readFilters, summaryCsv, toBody, writeFilters } from "./salesReportUtils";

const fs = (px) => `calc(${px}rem / 15)`;
const report = REPORTS.calling;
const count = (n, one, many) => `${Number(n || 0).toLocaleString("en-IN")} ${Number(n) === 1 ? one : many}`;

/** The summary query, shared with the caller page through the cache. Refetches on focus. */
export function useCallingSummary(filters) {
  const body = toBody(filters, report);
  return useApiQuery({
    queryKey: ["salesReport", report.slug, body], endpoint: SALES_ENDPOINTS.reports.sales, params: body,
    enabled: !filters.error, retry: false, showErrorMessage: false, staleTime: 0,
  });
}

/** Calling hours (tblCompanySetting), for the idle rule and the hour strip. */
export function useCallingHours() {
  const { data } = useApiQuery({ queryKey: ["workSettings"], endpoint: WORK_ENDPOINTS.fetchWorkSettings, params: {}, showErrorMessage: false, retry: false });
  const s = data?.settings;
  return { start: s?.CallStartMin ?? DEFAULT_HOURS.start, end: s?.CallEndMin ?? DEFAULT_HOURS.end };
}

/**
 * Last call, Oldest waiting and Leads per 100 calls draw themselves; every
 * other column falls back to the table's own cell (undefined).
 */
export function makeRenderCell({ p, filters, hours, now = dayjs() }) {
  const singleDay = Boolean(filters.from) && filters.from === filters.to;
  const today = singleDay && filters.from === now.format("YYYY-MM-DD");
  const ink = (href, text, color) => (href
    ? <Link to={href} style={{ color, textDecoration: "underline", textUnderlineOffset: "3px", fontWeight: "inherit" }}>{text}</Link>
    : <span style={{ color }}>{text}</span>);
  return (column, line, href) => {
    if (column.key === "lastCall") {
      const v = line.LastCallAt;
      const idle = isIdle(v, { now, hours, today });
      return <span data-idle={idle ? "1" : "0"}>{ink(href, v ? lastCallText(v, singleDay) : "No calls", idle ? reportKey.late.text : keyInk(p, "call"))}</span>;
    }
    if (column.key === "oldestWaiting") {
      const v = line.OldestHeldAt;
      if (!v) return <span style={{ color: reportKey.zero }}>—</span>;
      const old = ageMinutes(v, now) > OLD_WAIT_MIN;
      return <span data-old={old ? "1" : "0"}>{ink(href, ageText(v, now), old ? reportKey.late.text : p.text.primary)}</span>;
    }
    if (column.key === "per100") {
      const v = column.value(line);
      return <span style={{ color: reportKey.zero }}>{v == null ? "—" : v.toFixed(1)}</span>;
    }
    return undefined;
  };
}

/** The address of a caller's page, the frame's filters carried. */
export const callerUrl = (filters, userId) => {
  const s = new URLSearchParams(writeFilters({ ...filters, CallerId: null, line: null }, report)).toString();
  return `${report.path}/caller/${userId}${s ? `?${s}` : ""}`;
};

const sortValue = (c, l) => {
  const v = c.value(l);
  if (c.format === "time" || c.format === "age") return v ? dayjs(v).valueOf() : -Infinity;
  return v == null ? -Infinity : Number(v);
};

export default function CallingReport() {
  const p = useTheme().tokens;
  const access = useAccess("calling");
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams, report), [searchParams]);
  const update = (patch) => setSearchParams(writeFilters({ ...filters, ...patch }, report), { replace: true });
  const [sort, setSort] = useState({ key: "dials", dir: "desc" });
  const hours = useCallingHours();

  const { data, isLoading, error } = useCallingSummary(filters);
  const isCaller = filters.line === "caller";
  const all = data?.rows ?? [];
  // The caller filter narrows the lines on screen only (the proc has no such filter).
  const lines = isCaller && filters.CallerId ? all.filter((l) => Number(l.GroupKey) === filters.CallerId) : all;
  const totals = data?.totals ?? {};
  const view = lineView(report, filters);
  const columns = view.columns.map((k) => COLUMNS[k]);
  const sorted = useMemo(() => {
    const c = COLUMNS[sort.key];
    if (!c) return lines;
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...lines].sort((a, b) => sign * (sortValue(c, a) - sortValue(c, b)) || String(a.GroupLabel).localeCompare(String(b.GroupLabel)));
  }, [lines, sort]);
  const onSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" }));
  const callerOptions = isCaller ? all.map((l) => ({ value: Number(l.GroupKey), label: l.GroupLabel })) : null;
  const renderCell = makeRenderCell({ p, filters, hours });

  const nameCell = (l) => {
    const strong = { color: p.text.primary, fontWeight: 600 };
    if (isCaller) {
      return (
        <Box sx={{ display: "flex", alignItems: "center", gap: fs(8) }}>
          <Link to={callerUrl(filters, l.GroupKey)} style={strong}>{l.GroupLabel}</Link>
          {l.IsActive != null && !Number(l.IsActive) && <span style={{ color: p.text.tertiary, fontSize: fs(13), fontWeight: 500 }}>inactive</span>}
        </Box>
      );
    }
    const st = l.ListStatus && l.ListStatus !== "active" ? LIST_STATUS[l.ListStatus] : null;
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: fs(8) }}>
        <Link to={`/sales/calling-lists/${l.GroupKey}`} style={strong}>{l.GroupLabel}</Link>
        {st && <Chip size="sm" tone={st.tone} label={st.label} />}
      </Box>
    );
  };

  const exportCsv = () => {
    const showCost = all.some((l) => l.ListCost != null);
    const exportOnly = view.exportOnly.filter((k) => !COLUMNS[k].cost || showCost);
    const blob = new Blob([summaryCsv({ ...view, exportOnly }, sorted, totals, null)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportName(report, filters);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  let content;
  if (filters.error) content = <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>{filters.error}</Box>;
  else if (error) content = <Box sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>Failed to load this report.</Box>;
  else if (data && !lines.length) {
    content = <EmptyState icon={<CalendarX />} title={isCaller ? "No callers on your lists" : "No calling lists"} />;
  } else {
    content = (
      <>
        <Box sx={{ px: fs(12), py: fs(8), minHeight: fs(44), display: "flex", alignItems: "center", fontSize: fs(13), color: p.text.secondary }}>
          {isLoading ? <Skeleton variant="text" width={180} /> : <div>{isCaller ? count(lines.length, "caller", "callers") : count(lines.length, "calling list", "calling lists")}</div>}
        </Box>
        <SummaryTable
          firstHeader={view.firstHeader}
          columns={columns}
          lines={sorted}
          totals={totals}
          previous={null}
          loading={isLoading}
          nameCell={nameCell}
          cellHref={(l, c) => drillUrl(report, filters, l, c)}
          bands={view.bands}
          hideTotals={lines.length < 2}
          sort={sort}
          onSort={onSort}
          renderCell={renderCell}
          data-testid="sales-calling-table"
        />
      </>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader title={report.title} subtitle={report.subtitle} actions={<HelpGuide guide={HELP_GUIDES.salesCalling} />} />
      <Helmet>
        <title>PRD Infotech | {report.title}</title>
      </Helmet>
      <ReportFilterRow report={report} filters={filters} onChange={update} callerOptions={callerOptions}
        onExport={access.view ? exportCsv : undefined} canExport={lines.length > 0} />
      <Card padding="none" sx={{ display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
        {content}
      </Card>
    </Box>
  );
}
