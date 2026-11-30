// src/pages/Reports/sales/CallerPage.jsx
//
// /reports/sales/calling/caller/:userId — everything about one caller (159).
// A sub-path of the report, so canAccessPath grants it. No endpoint of its
// own: the caller's line of the summary, and the drill rows with GroupBy
// 'caller' + GroupKey = the user id (never PersonId: a list manager's callers
// are often outside their report tree). The hour strip and the gaps between
// calls are counted in the browser from the Calls rows.
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useParams, useSearchParams } from "react-router-dom";
import dayjs from "dayjs";

import { Card, Chip, PageHeader, Tabs, Tooltip } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import { useAccess } from "../../../hooks/useAccess";
import { LIST_STATUS } from "../../../api/callingQueries";
import { keyInk, reportKey } from "../../../styles/tokens";
import { COLUMNS } from "./columns";
import { REPORTS } from "./reports";
import { formatNumber } from "./SummaryTable";
import { ReportFilterRow } from "./SalesReport";
import CallingTable, { useCallingRows } from "./CallingTable";
import { makeRenderCell, useCallingHours, useCallingSummary } from "./CallingReport";
import { gapsOf, hourStrip } from "./calling";
import { drillBody, drillUrl, readFilters, writeFilters } from "./salesReportUtils";

const fs = (px) => `calc(${px}rem / 15)`;
const report = REPORTS.calling;
const CALLER_COLUMNS = report.lines[0].columns;
const byCallbackTime = (rows) => [...rows].sort((a, b) => dayjs(a.CallbackAt).valueOf() - dayjs(b.CallbackAt).valueOf());

/** The caller's line of the main screen: same names, same colours; a number picks a tab (and chip) or opens its rows. */
function NumberStrip({ line, filters, onPick, renderCell }) {
  const p = useTheme().tokens;
  return (
    <Box data-testid="number-strip" sx={{ display: "flex", flexWrap: "wrap", gap: fs(6) }}>
      {CALLER_COLUMNS.map((k) => {
        const c = COLUMNS[k];
        const n = Number((c.count ?? c.value)(line));
        const own = renderCell(c, line, null);
        const text = own ?? formatNumber(c, c.value(line));
        const zero = !own && text === "0";
        let value;
        if (zero || !c.drill) value = <span style={{ color: zero ? reportKey.zero : undefined }}>{text}</span>;
        else if (c.tab && n) {
          value = (
            <button type="button" onClick={() => onPick(c.tab, c.chip ?? "all")} data-testid={`strip-${k}`}
              style={{ all: "unset", cursor: "pointer", color: keyInk(p, c.k), textDecoration: "underline", textUnderlineOffset: "3px" }}>
              {text}
            </button>
          );
        } else {
          const href = drillUrl(report, filters, line, c);
          value = href ? <Link to={href} style={{ color: keyInk(p, c.k) }} data-testid={`strip-${k}`}>{text}</Link> : text;
        }
        return (
          <Box key={k} sx={{ px: fs(10), py: fs(6), background: p.surface.subtle, borderRadius: fs(8), minWidth: fs(76) }}>
            <Tooltip title={c.hint}>
              <Box component="span" sx={{ display: "block", fontSize: fs(11), fontWeight: 600, color: p.text.secondary, cursor: "help" }}>{c.header}</Box>
            </Tooltip>
            <Box sx={{ fontSize: fs(16), fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{value}</Box>
          </Box>
        );
      })}
    </Box>
  );
}

function HourStrip({ blocks }) {
  const p = useTheme().tokens;
  return (
    <Box data-testid="hour-strip" sx={{ display: "flex", gap: fs(4), flexWrap: "wrap" }}>
      {blocks.map((b) => (
        <Tooltip key={b.key} title={`${b.label}: ${b.count} ${b.count === 1 ? "call" : "calls"}`}>
          <Box data-testid={`hour-${b.key}`} data-count={b.count}
            sx={{
              width: fs(48), py: fs(4), textAlign: "center", borderRadius: fs(6), fontSize: fs(12),
              background: b.count ? reportKey.call.bg : p.surface.card, border: `1px solid ${b.count ? reportKey.call.bg : p.border.default}`,
              color: b.count ? reportKey.call.text : p.text.tertiary,
            }}>
            <div style={{ fontWeight: 700 }}>{b.count}</div>
            <div style={{ fontSize: fs(10) }}>{b.label}</div>
          </Box>
        </Tooltip>
      ))}
    </Box>
  );
}

export default function CallerPage() {
  const p = useTheme().tokens;
  const access = useAccess("calling");
  const uid = Number(useParams().userId);
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => ({ ...readFilters(searchParams, report), line: "caller", CallerId: null }), [searchParams]);
  const update = (patch) => setSearchParams(writeFilters({ ...filters, ...patch, line: null }, report), { replace: true });
  const [pick, setPick] = useState({ tab: "calls", chip: "all" });
  const hours = useCallingHours();
  const renderCell = makeRenderCell({ p, filters, hours });

  const { data: summary } = useCallingSummary(filters);
  const line = { LineKind: "group", GroupKey: uid, ...(summary?.rows ?? []).find((l) => Number(l.GroupKey) === uid) };
  const base = drillBody(report, filters, { Shape: "events", GroupKey: uid });
  const bodies = {
    calls: { ...base, Metric: "dial" },
    inhand: { ...base, Metric: "contact", Flag: "inhand" },
    callbacks: { ...base, Metric: "contact", Flag: "cb" },
    booked: { ...base, Metric: "dial", Flag: "cbbooked" },
    leads: { ...base, Metric: "dial", Result: "interested" },
  };
  const ok = uid > 0 && !filters.error;
  const { data: calls } = useCallingRows(bodies.calls, ok);
  const { data: inhand } = useCallingRows(bodies.inhand, ok);
  const callRows = calls?.rows ?? [];

  const name = line.GroupLabel ?? callRows[0]?.PersonName ?? `Caller #${uid}`;
  const lists = [...new Map([...callRows, ...(inhand?.rows ?? [])].filter((r) => r.CallListId).map((r) => [r.CallListId, r])).values()];
  const times = callRows.map((r) => dayjs(r.EventAt)).sort((a, b) => a.valueOf() - b.valueOf());
  const single = Boolean(filters.from) && filters.from === filters.to;
  const fmt = (d) => d.format(single ? "HH:mm" : "D MMM HH:mm");
  const gaps = useMemo(() => gapsOf(callRows, hours), [callRows, hours]);
  const blocks = calls && !calls.truncated ? hourStrip(callRows, filters, hours) : null;
  const qs = new URLSearchParams(writeFilters({ ...filters, line: null }, report)).toString();

  const tabs = [
    { value: "calls", label: "Calls", badge: line.Dials != null ? Number(line.Dials) : undefined },
    { value: "inhand", label: "In hand now", badge: line.HandNow != null ? Number(line.HandNow) : undefined },
    { value: "callbacks", label: "Call backs", badge: line.HandCb != null ? Number(line.HandCb) : undefined },
    { value: "leads", label: "Leads", badge: line.DialLeads != null ? Number(line.DialLeads) : undefined },
  ];
  const k = `${pick.tab}-${pick.chip}`;
  let panel;
  if (!ok) panel = null;
  else if (pick.tab === "calls") panel = <CallingTable key={k} body={bodies.calls} shape="call" initialChip={pick.chip} gaps={gaps} canAct={access.edit} testId="caller-calls" />;
  else if (pick.tab === "inhand") panel = <CallingTable key={k} body={bodies.inhand} shape="contact" initialChip={pick.chip} canAct={access.edit} testId="caller-inhand" />;
  else if (pick.tab === "leads") panel = <CallingTable key={k} body={bodies.leads} shape="lead" initialChip={pick.chip} canAct={access.edit} testId="caller-leads" />;
  else {
    panel = (
      <>
        <Box sx={{ px: fs(12), pt: fs(10), fontWeight: 700, fontSize: fs(13) }}>Waiting now, by call-back time</Box>
        <CallingTable key={k} body={bodies.callbacks} shape="contact" initialChip={pick.chip} canAct={access.edit} sortRows={byCallbackTime} testId="caller-callbacks" />
        <Box sx={{ px: fs(12), pt: fs(10), fontWeight: 700, fontSize: fs(13) }}>Booked in these days: kept or missed</Box>
        <CallingTable body={bodies.booked} shape="call" canAct={access.edit} testId="caller-booked" />
      </>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader title={name} subtitle={times.length ? `First call ${fmt(times[0])} · Last call ${fmt(times[times.length - 1])}` : "No calls in these days"}
        breadcrumb={[{ label: report.title, to: `${report.path}${qs ? `?${qs}` : ""}` }]} actions={<HelpGuide guide={HELP_GUIDES.salesCallingCaller} />} />
      <Helmet>
        <title>PRD Infotech | {name}</title>
      </Helmet>
      <ReportFilterRow report={report} filters={filters} onChange={update} hideLines />
      {lists.length > 0 && (
        <Box data-testid="caller-lists" sx={{ display: "flex", gap: fs(6), flexWrap: "wrap", alignItems: "center", fontSize: fs(12), color: p.text.secondary }}>
          Lists
          {lists.map((r) => {
            const st = r.CallListStatus && r.CallListStatus !== "active" ? LIST_STATUS[r.CallListStatus] : null;
            return <Chip key={r.CallListId} size="sm" label={st ? `${r.CallListName} · ${st.label}` : r.CallListName} />;
          })}
        </Box>
      )}
      {summary && <NumberStrip line={line} filters={filters} renderCell={renderCell} onPick={(tab, chip) => setPick({ tab, chip })} />}
      {blocks && blocks.length > 0 && <HourStrip blocks={blocks} />}
      <Card padding="none" sx={{ display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
        <Box sx={{ px: fs(8) }}>
          <Tabs value={pick.tab} onChange={(tab) => setPick({ tab, chip: "all" })} items={tabs} size="sm" data-testid="caller-tabs" />
        </Box>
        {panel}
      </Card>
    </Box>
  );
}
