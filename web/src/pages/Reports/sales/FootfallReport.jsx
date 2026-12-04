// src/pages/Reports/sales/FootfallReport.jsx — /reports/sales/footfall (164).
// Per showroom with a region roll-up, against the same weekday last week (or
// the same span before); a 14-day trend; showroom × hour; per salesperson.
// Every figure comes from sp_RptFootfall (fn_FootfallDays defines them); every
// walk-in number links to the walk-ins it counted (FootfallRows). Footfall and
// the percentages are not walk-ins, so they do not link. Colours are reportKey's
// and nothing else: walk-ins `new`, bills and revenue `won`, browsing `stock`,
// ▲▼ `better` / `worse`. No export (owner ruling 4).
import { useMemo } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarX } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import dayjs from "dayjs";

import { Card, Combobox, DateRangeField, EmptyState, PageHeader, Skeleton } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { SALES_ENDPOINTS } from "../../../api/salesQueries";
import { SHOP_REPORT_ENDPOINTS } from "../../../api/shopQueries";
import { keyInk, reportKey } from "../../../styles/tokens";
import { formatRupees } from "../../../utils/format";
import { byRegion, drillHref, heatStep, hourSpan, readFilters, toBody, trend, trendData, writeFilters } from "./footfall";

const fs = (px) => `calc(${px}rem / 15)`;
const n0 = (v) => Number(v ?? 0).toLocaleString("en-IN");
const rupees = (v) => formatRupees(v, { empty: "—" });
const pctText = (v) => (v == null ? "—" : `${Number(v).toFixed(1)}%`);

function Arrow({ now, before }) {
  const t = trend(now, before);
  if (!t || t.dir === "same") return null;
  if (t.dir === "none") return <span style={{ color: reportKey.zero, fontSize: fs(11), marginLeft: fs(4) }}>{t.text}</span>;
  const color = t.dir === "up" ? reportKey.better : reportKey.worse;
  return <span style={{ color, fontSize: fs(11), fontWeight: 600, marginLeft: fs(4) }} title={`Before: ${n0(before)}`}>{t.dir === "up" ? "▲" : "▼"} {t.text}</span>;
}

/** A number in its key's ink; a link when it has rows behind it, grey when 0. */
function Num({ v, k = "stock", href, text }) {
  const p = useTheme().tokens;
  const shown = text ?? n0(v);
  if (!Number(v)) return <span style={{ color: reportKey.zero }}>{shown}</span>;
  const color = keyInk(p, k);
  return href
    ? <Link to={href} style={{ color, fontWeight: 600, textDecoration: "underline", textDecorationColor: reportKey[k].underline, textUnderlineOffset: "3px" }}>{shown}</Link>
    : <span style={{ color, fontWeight: 600 }}>{shown}</span>;
}

const tableSx = (p) => ({
  width: "100%", borderCollapse: "collapse", fontSize: fs(13),
  "& th": { textAlign: "right", fontWeight: 600, color: p.text.secondary, fontSize: fs(12), p: `${fs(8)} ${fs(10)}`, borderBottom: `1px solid ${p.border.default}`, whiteSpace: "nowrap" },
  "& td": { textAlign: "right", p: `${fs(7)} ${fs(10)}`, borderBottom: `1px solid ${p.border.subtle}`, whiteSpace: "nowrap" },
  "& th:first-of-type, & td:first-of-type": { textAlign: "left" },
});

function StoreRow({ line, filters, keys, label, strong, testId }) {
  const p = useTheme().tokens;
  const d = (extra) => drillHref(filters, { ...keys, ...extra });
  return (
    <tr data-testid={testId} style={strong ? { background: p.surface.subtle, fontWeight: 600 } : undefined}>
      <td>{label}</td>
      <td>{n0(line.Footfall)}<Arrow now={line.Footfall} before={line.PrevFootfall} /></td>
      <td>{line.DoorCount == null ? <span style={{ color: reportKey.zero }}>—</span> : n0(line.DoorCount)}</td>
      <td><Num v={line.WalkIns} k="new" href={d({})} /><Arrow now={line.WalkIns} before={line.PrevWalkIns} /></td>
      <td>{pctText(line.CapturedPct)}</td>
      <td><Num v={line.Bills} k="won" href={d({ Kind: "bill" })} /><Arrow now={line.Bills} before={line.PrevBills} /></td>
      <td>{pctText(line.ConversionPct)}</td>
      <td><Num v={line.Revenue} k="won" href={d({ Kind: "bill" })} text={rupees(line.Revenue)} /><Arrow now={line.Revenue} before={line.PrevRevenue} /></td>
      <td>{rupees(line.AvgBill)}</td>
      <td><Num v={line.Considering} k="new" href={d({ Outcome: "considering" })} /></td>
      <td><Num v={line.Followup} k="call" href={d({ Outcome: "followup" })} /></td>
      <td><Num v={line.Browsing} k="stock" href={d({ Outcome: "browsing" })} /></td>
    </tr>
  );
}

const STORE_HEADS = ["Showroom", "Footfall", "Door count", "Walk-ins", "Captured", "Bills", "Conversion", "Revenue", "Avg bill", "Considering", "Follow-up", "Browsing"];

function TrendChart({ rows, to }) {
  const p = useTheme().tokens;
  const data = trendData(rows, to);
  if (!data.some((d) => d.Footfall || d["Walk-ins"] || d.Bills)) return <Box sx={{ p: 2, color: p.text.tertiary, fontSize: fs(13) }}>No walk-ins in these 14 days.</Box>;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -8 }}>
        <CartesianGrid stroke={p.border.subtle} vertical={false} />
        <XAxis dataKey="day" interval={0} tick={{ fontSize: 11, fill: p.text.secondary }} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: p.text.secondary }} />
        <Tooltip />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="Footfall" stroke={keyInk(p, "stock")} strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="Walk-ins" stroke={reportKey.new.text} strokeWidth={2} dot={false} isAnimationActive={false} />
        <Line type="monotone" dataKey="Bills" stroke={reportKey.won.text} strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

function HourGrid({ hours, stores, filters }) {
  const p = useTheme().tokens;
  const span = hourSpan(hours);
  if (!span.length) return <Box sx={{ p: 2, color: p.text.tertiary, fontSize: fs(13) }}>No walk-ins in this range.</Box>;
  const at = new Map(hours.map((h) => [`${h.BranchId}:${h.Hour}`, Number(h.WalkIns ?? 0)]));
  const max = Math.max(...hours.map((h) => Number(h.WalkIns ?? 0)));
  const rows = stores.filter((s) => span.some((h) => at.get(`${s.BranchId}:${h}`)));
  const fill = [null, reportKey.new.bg, reportKey.new.underline, reportKey.new.text];
  return (
    <Box sx={{ overflowX: "auto" }}>
      <Box component="table" sx={{ ...tableSx(p), "& td": { textAlign: "center", p: fs(4), borderBottom: `1px solid ${p.border.subtle}` } }} data-testid="footfall-hours">
        <thead><tr><th>Showroom</th>{span.map((h) => <th key={h} style={{ textAlign: "center" }}>{`${h}:00`}</th>)}</tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.BranchId}>
              <td style={{ textAlign: "left" }}>{s.BranchName}</td>
              {span.map((h) => {
                const v = at.get(`${s.BranchId}:${h}`) ?? 0;
                const step = heatStep(v, max);
                return (
                  <td key={h} data-step={step} style={{ background: fill[step] ?? undefined }}>
                    {v ? (
                      <Link to={drillHref(filters, { BranchId: s.BranchId, Hour: h })} data-testid={`hour-${s.BranchId}-${h}`}
                        style={{ color: step === 3 ? p.primary.contrastText : reportKey.new.text, fontWeight: 600 }}>{v}</Link>
                    ) : <span style={{ color: reportKey.zero }}>·</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}

function PeopleTable({ people, filters }) {
  const p = useTheme().tokens;
  if (!people.length) return <Box sx={{ p: 2, color: p.text.tertiary, fontSize: fs(13) }}>Nobody logged a walk-in in this range.</Box>;
  return (
    <Box sx={{ overflowX: "auto" }}>
      <Box component="table" sx={tableSx(p)} data-testid="footfall-people">
        <thead><tr>{["Salesperson", "Showroom", "Walk-ins", "Bills", "Conversion", "Revenue", "Avg bill", "Considering", "Follow-up", "Browsing", "Incentive"].map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {people.map((r) => {
            const d = (extra) => drillHref(filters, { PersonId: r.PersonId, ...extra });
            return (
              <tr key={r.PersonId} data-testid={`person-${r.PersonId}`}>
                <td style={{ fontWeight: 600 }}>{r.PersonName}</td>
                <td style={{ textAlign: "left", color: p.text.secondary }}>{r.HomeBranchName ?? "—"}</td>
                <td><Num v={r.WalkIns} k="new" href={d({})} /></td>
                <td><Num v={r.Bills} k="won" href={d({ Kind: "bill" })} /></td>
                <td>{pctText(r.ConversionPct)}</td>
                <td><Num v={r.Revenue} k="won" href={d({ Kind: "bill" })} text={rupees(r.Revenue)} /></td>
                <td>{rupees(r.AvgBill)}</td>
                <td><Num v={r.Considering} k="new" href={d({ Outcome: "considering" })} /></td>
                <td><Num v={r.Followup} k="call" href={d({ Outcome: "followup" })} /></td>
                <td><Num v={r.Browsing} k="stock" href={d({ Outcome: "browsing" })} /></td>
                <td>{rupees(r.Incentive)}</td>
              </tr>
            );
          })}
        </tbody>
      </Box>
    </Box>
  );
}

function Section({ title, subtitle, children, testId }) {
  const p = useTheme().tokens;
  return (
    <Card padding="none" sx={{ overflow: "hidden" }} data-testid={testId}>
      <Box sx={{ px: fs(14), pt: fs(12), pb: fs(6) }}>
        <Box sx={{ fontWeight: 600, fontSize: fs(14) }}>{title}</Box>
        {subtitle && <Box sx={{ fontSize: fs(12), color: p.text.tertiary }}>{subtitle}</Box>}
      </Box>
      {children}
    </Card>
  );
}

export function FootfallFilters({ filters, onChange }) {
  const { data: branchData } = useApiQuery({ queryKey: ["branches"], endpoint: SALES_ENDPOINTS.users.fetchBranches, showErrorMessage: false });
  const all = branchData?.branches ?? [];
  const stores = all.filter((b) => b.Kind === "store");
  const regionIds = new Set(stores.map((s) => Number(s.ParentId)).filter(Boolean));
  const regions = all.filter((b) => regionIds.has(Number(b.Id))).map((b) => ({ value: Number(b.Id), label: b.BranchName }));
  const storeOpts = stores.filter((s) => !filters.ParentId || Number(s.ParentId) === filters.ParentId).map((b) => ({ value: Number(b.Id), label: b.BranchName }));
  const pick = (opts, v) => (v == null ? null : opts.find((o) => o.value === v) ?? (opts.length ? { value: v, label: `Unknown (#${v})` } : null));
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: fs(8), flexWrap: "wrap" }}>
      <DateRangeField value={filters} onChange={(v) => onChange(v)} means="Visits on" />
      <Box sx={{ width: fs(170) }}>
        <Combobox size="sm" placeholder="All regions" options={regions} value={pick(regions, filters.ParentId)}
          onChange={(o) => onChange({ ParentId: o?.value ?? null, BranchId: null })} data-testid="filter-region" />
      </Box>
      <Box sx={{ width: fs(170) }}>
        <Combobox size="sm" placeholder="All showrooms" options={storeOpts} value={pick(storeOpts, filters.BranchId)}
          onChange={(o) => onChange({ BranchId: o?.value ?? null })} data-testid="filter-store" />
      </Box>
    </Box>
  );
}

export default function FootfallReport() {
  const p = useTheme().tokens;
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams), [searchParams]);
  const update = (patch) => setSearchParams(writeFilters({ ...filters, ...patch }), { replace: true });
  const body = toBody(filters);
  const { data, isLoading, error } = useApiQuery({
    queryKey: ["footfall", body], endpoint: SHOP_REPORT_ENDPOINTS.footfall, params: body,
    enabled: !filters.error, retry: false, showErrorMessage: false, staleTime: 0,
  });
  const stores = data?.stores ?? [];
  const regions = byRegion(stores);
  const totals = data?.totals ?? {};

  let content;
  if (filters.error) content = <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>{filters.error}</Box>;
  else if (error) content = <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14), p: fs(20) }}>{error.response?.data?.message || error.message || "Failed to load this report."}</Box>;
  else if (isLoading) content = <Box sx={{ p: 2 }}><Skeleton variant="rounded" height={160} /></Box>;
  else if (!stores.length) content = <EmptyState icon={<CalendarX />} title="No showrooms in your reach" description="Footfall is counted at offices of type Showroom (Offices page)." />;
  else {
    content = (
      <>
        <Section title="Showrooms" subtitle={`▲▼ against ${totals.PrevFromDate ? `${dayjs(totals.PrevFromDate).format("D MMM")}${totals.PrevToDate && totals.PrevToDate !== totals.PrevFromDate ? ` – ${dayjs(totals.PrevToDate).format("D MMM")}` : ""}` : "the same days a week before"}. Captured = walk-ins logged ÷ door count; — when no door count was entered.`} testId="footfall-stores">
          <Box sx={{ overflowX: "auto" }}>
            <Box component="table" sx={tableSx(p)}>
              <thead><tr>{STORE_HEADS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>
                {regions.map((g) => [
                  ...g.lines.map((s) => <StoreRow key={s.BranchId} line={s} filters={filters} keys={{ BranchId: s.BranchId }} label={s.BranchName} testId={`store-${s.BranchId}`} />),
                  regions.length > 1 || g.lines.length > 1
                    ? <StoreRow key={`r${g.ParentId}`} line={g.total} filters={filters} keys={g.ParentId ? { ParentId: g.ParentId, BranchId: null } : {}} label={`${g.ParentName} total`} strong testId={`region-${g.ParentId}`} />
                    : null,
                ])}
                {regions.length > 1 && <StoreRow line={totals} filters={filters} keys={{}} label="All showrooms" strong testId="footfall-total" />}
              </tbody>
            </Box>
          </Box>
        </Section>
        <Section title="Last 14 days" subtitle={`Ending ${dayjs(filters.to).format("D MMM YYYY")}`} testId="footfall-trend">
          <TrendChart rows={data?.trend ?? []} to={filters.to} />
        </Section>
        <Section title="Busy hours" subtitle="Walk-ins per showroom by the hour they came in. Darker = busier." testId="footfall-hours-card">
          <HourGrid hours={data?.hours ?? []} stores={stores} filters={filters} />
        </Section>
        <Section title="Salespeople" subtitle="Conversion here = bills ÷ walk-ins they served." testId="footfall-people-card">
          <PeopleTable people={data?.people ?? []} filters={filters} />
        </Section>
      </>
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader title="Footfall" subtitle="Walk-ins, bills and conversion per showroom, rolled up by region." actions={<HelpGuide guide={HELP_GUIDES.footfall} />} />
      <Helmet><title>PRD Infotech | Footfall</title></Helmet>
      <FootfallFilters filters={filters} onChange={update} />
      {content}
    </Box>
  );
}
