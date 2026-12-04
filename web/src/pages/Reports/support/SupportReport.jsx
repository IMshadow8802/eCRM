// src/pages/Reports/support/SupportReport.jsx
//
// The three support summaries (Team report, By category, Ageing): the sales
// reports' filter row and SummaryTable over sp_RptSupport lines. Every number
// is a link into the Complaints register, filtered to exactly the rows it
// counted. All state is in the address bar; walking down the Team report
// pushes `at`, so Back walks up the chain. No export (owner ruling).
import { useMemo } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarX, ChevronRight } from "lucide-react";
import dayjs from "dayjs";

import { Button, Card, Chip, EmptyState, PageHeader, Skeleton } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { SUPPORT_ENDPOINTS } from "../../../api/supportQueries";
import { ReportFilterRow } from "../sales/SalesReport";
import SummaryTable from "../sales/SummaryTable";
import { lineView, readFilters, writeFilters } from "../sales/salesReportUtils";
import { SUPPORT_COLUMNS, formatMins } from "./columns";
import { SUPPORT_REPORTS } from "./reports";
import { drillUrl, toBody } from "./supportReportUtils";

const fs = (px) => `calc(${px}rem / 15)`;
const NO_MANAGER_SECTION = "Not under anyone — set “Reports to” in Users";
const count = (n, one, many) => `${Number(n || 0).toLocaleString("en-IN")} ${Number(n) === 1 ? one : many}`;

// SummaryTable formats int / pct; a duration is drawn here (undefined = its default cell).
const durationCell = (column, line) => (column.format === "dur" ? formatMins(column.value(line)) : undefined);

export default function SupportReport({ report: slug }) {
  const report = SUPPORT_REPORTS[slug];
  const p = useTheme().tokens;
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams, report), [searchParams, report]);
  const qs = (f) => {
    const s = new URLSearchParams(writeFilters(f, report)).toString();
    return s ? `?${s}` : "";
  };
  const update = (patch) => setSearchParams(writeFilters({ ...filters, ...patch }, report), { replace: true });
  const atUrl = (at) => `${report.path}${qs({ ...filters, at })}`;

  const body = toBody(filters, report);
  const { data, isLoading, error } = useApiQuery({
    queryKey: ["supportReport", report.slug, body],
    endpoint: SUPPORT_ENDPOINTS.reports.support,
    params: body,
    enabled: !filters.error,
    retry: false,
    showErrorMessage: false,
  });
  const lines = data?.rows ?? [];
  const totals = data?.totals ?? {};
  const view = lineView(report, filters);
  const columns = view.columns.map((k) => SUPPORT_COLUMNS[k]);
  const path = data?.path ?? [];
  const person = filters.at ? path[path.length - 1] : null;
  const firstNoManager = lines.find((l) => Number(l.NoManager));

  const nameCell = (l) => {
    const strong = { color: p.text.primary, fontWeight: 600, textDecoration: "none" };
    let who;
    if (l.LineKind === "team") {
      who = (
        <>
          <Link to={atUrl(l.GroupKey)} style={{ ...strong, display: "inline-flex", alignItems: "center", gap: fs(4) }}>
            {l.GroupLabel}
            <ChevronRight size={14} color={p.primary.main} aria-hidden />
          </Link>
          <span style={{ color: p.text.secondary, fontSize: fs(12), fontWeight: 500 }}>· team of {l.TeamSize}</span>
        </>
      );
    } else {
      who = (
        <span style={{ fontWeight: 600 }}>
          {l.GroupLabel}
          {l.LineKind === "own" && <span style={{ color: p.text.secondary, fontWeight: 500 }}> — own complaints</span>}
        </span>
      );
    }
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: fs(8), minWidth: 0 }}>
        {who}
        {/* The API sends these flags as 1/0: `{0 && …}` would print a stray "0". */}
        {l.IsActive != null && !Number(l.IsActive) && <span style={{ color: p.text.tertiary, fontSize: fs(13), fontWeight: 500 }}>inactive</span>}
        {Boolean(Number(l.NoManager)) && <Chip size="sm" tone="warning" label="No manager set" />}
      </Box>
    );
  };

  const context = (() => {
    if (slug === "team") {
      return filters.at ? count(lines.length, "line", "lines") : (
        <><b style={{ color: p.text.primary, fontWeight: 600 }}>Starts at you</b> · {count(lines.length, "line", "lines")} · a manager's line is their whole team, themselves included</>
      );
    }
    if (slug === "ageing") {
      const asOf = data?.asOf ? dayjs(data.asOf).format("DD-MM-YYYY HH:mm") : "";
      return `${count(totals.OpenNow, "open complaint", "open complaints")} · as of ${asOf}`;
    }
    return filters.line === "product" ? count(lines.length, "product", "products") : count(lines.length, "category", "categories");
  })();

  const start = `${report.path}${qs({ ...filters, at: null })}`;
  const breadcrumb = filters.at
    ? [{ label: report.title, to: start }, ...path.slice(0, -1).map((x) => ({ label: x.Name, to: atUrl(x.Id) }))]
    : undefined;

  let content;
  if (filters.error) content = <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>{filters.error}</Box>;
  else if (error) content = <Box sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>Failed to load this report.</Box>;
  else if (data && data.nodeOk === false) {
    content = (
      <EmptyState
        icon={<CalendarX />}
        title="You cannot see this person's team"
        action={<Link to={start} style={{ color: p.primary.main, fontWeight: 600 }}>Back to {report.title}</Link>}
      />
    );
  } else if (data && !lines.length) {
    content = (
      <EmptyState
        icon={<CalendarX />}
        title="Nothing in this period"
        action={filters.preset !== "any" && <Button variant="tonal" size="sm" onClick={() => update({ preset: "any" })}>Try Any time</Button>}
      />
    );
  } else {
    content = (
      <>
        <Box sx={{ px: fs(12), py: fs(8), minHeight: fs(44), display: "flex", alignItems: "center", fontSize: fs(13), color: p.text.secondary }}>
          {isLoading ? <Skeleton variant="text" width={180} /> : <div>{context}</div>}
        </Box>
        <SummaryTable
          firstHeader={view.firstHeader}
          columns={columns}
          lines={lines}
          totals={totals}
          previous={null}
          loading={isLoading}
          nameCell={nameCell}
          cellHref={(l, c) => drillUrl(report, filters, l, c)}
          renderCell={durationCell}
          sectionBefore={(l) => (slug === "team" && l === firstNoManager ? NO_MANAGER_SECTION : null)}
          data-testid={`support-${slug}-table`}
        />
      </>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader
        title={person?.Name ?? report.title}
        subtitle={filters.at ? (person ? "their team, added up per person" : undefined) : report.subtitle}
        breadcrumb={breadcrumb}
        actions={<HelpGuide guide={HELP_GUIDES[report.guide]} />}
      />
      <Helmet>
        <title>PRD Infotech | {report.title}</title>
      </Helmet>

      <ReportFilterRow report={report} filters={filters} onChange={update} />

      <Card padding="none" sx={{ display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
        {content}
      </Card>
    </Box>
  );
}
