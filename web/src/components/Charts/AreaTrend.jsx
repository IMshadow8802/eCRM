import { useTheme } from "@mui/material/styles";
import useUiScale from "../../hooks/useUiScale";
import { Box, Typography } from "@mui/material";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import ChartEmpty from "./ChartEmpty";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

/**
 * Hero area chart with inline KPI summary. Two series (Leads, Converted)
 * with gradient fills + floating totals and week-over-week delta chips.
 */
const DeltaChip = ({ delta, tone }) => {
  const theme = useTheme();
  const p = theme.tokens;
  const up = delta >= 0;
  const tonePalette = p[tone] ?? p.primary;
  return (
    <Box
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.25,
        px: 0.75,
        py: 0.25,
        borderRadius: 999,
        backgroundColor: up ? p.success.subtle : p.error.subtle,
        color: up ? p.success.main : p.error.main,
        fontSize: "0.7rem",
        fontWeight: 600,
      }}
    >
      {up ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
      {Math.abs(delta).toFixed(0)}%
    </Box>
  );
};

/** First day → last day change in percent; null when the first day is 0 (no base to grow from). */
export function deltaPct(rows, key) {
  if (rows.length < 2) return 0;
  const first = Number(rows[0][key] ?? 0);
  const last = Number(rows[rows.length - 1][key] ?? 0);
  return first ? ((last - first) / first) * 100 : null;
}

const LegendDot = ({ color, label, value }) => (
  <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
    <Box sx={{ width: "calc(10rem / 15)", height: "calc(10rem / 15)", borderRadius: 999, backgroundColor: color }} />
    <Typography sx={{ fontSize: "0.7333rem", color: "text.secondary" }}>
      {label}
    </Typography>
    <Typography sx={{ fontSize: "0.8rem", fontWeight: 700 }}>{value}</Typography>
  </Box>
);

export default function AreaTrend({ data, height = 240 }) {
  const theme = useTheme();
  const k = useUiScale();
  const p = theme.tokens;
  const hasData = Array.isArray(data) && data.length > 0;
  if (!hasData) return <ChartEmpty height={height * k} />;
  const rows = data;

  const totalLeads = rows.reduce((s, r) => s + (r.leads ?? 0), 0);
  const totalConv = rows.reduce((s, r) => s + (r.converted ?? 0), 0);
  const deltaLeads = deltaPct(rows, "leads");
  const deltaConv = deltaPct(rows, "converted");

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%", gap: 1 }}>
      {/* Inline KPI strip */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 1.5,
        }}
      >
        <Box sx={{ display: "flex", gap: 3, alignItems: "center" }}>
          <Box>
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
              <Typography
                sx={{ fontSize: "1.6rem", fontWeight: 700, color: "text.primary", lineHeight: 1 }}
              >
                {totalLeads}
              </Typography>
              {deltaLeads != null && <DeltaChip delta={deltaLeads} tone="primary" />}
            </Box>
            <Typography sx={{ fontSize: "0.7333rem", color: "text.tertiary" }}>
              Leads
            </Typography>
          </Box>
          <Box>
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
              <Typography
                sx={{ fontSize: "1.6rem", fontWeight: 700, color: "text.primary", lineHeight: 1 }}
              >
                {totalConv}
              </Typography>
              {deltaConv != null && <DeltaChip delta={deltaConv} tone="accent" />}
            </Box>
            <Typography sx={{ fontSize: "0.7333rem", color: "text.tertiary" }}>
              Converted
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: "flex", gap: 2, alignItems: "center" }}>
          <LegendDot color={p.primary.main} label="Leads" value={totalLeads} />
          <LegendDot color={p.accent.main} label="Converted" value={totalConv} />
        </Box>
      </Box>

      {/* Chart */}
      <Box sx={{ height: height * k }}>
        <ResponsiveContainer width="100%" height={height * k}>
          <AreaChart data={rows} margin={{ top: 8 * k, right: 8 * k, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="leadsGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={p.primary.main} stopOpacity={0.55} />
                <stop offset="100%" stopColor={p.primary.main} stopOpacity={0} />
              </linearGradient>
              <linearGradient id="convGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={p.accent.main} stopOpacity={0.45} />
                <stop offset="100%" stopColor={p.accent.main} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid
              stroke={p.border.subtle}
              strokeDasharray="4 4"
              vertical={false}
            />
            <XAxis
              dataKey="name"
              tick={{ fill: p.text.tertiary, fontSize: 11 * k }}
              stroke={p.border.default}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              tick={{ fill: p.text.tertiary, fontSize: 11 * k }}
              stroke={p.border.default}
              tickLine={false}
              axisLine={false}
              width={32 * k}
            />
            <Tooltip
              contentStyle={{
                background: p.surface.card,
                border: `1px solid ${p.border.default}`,
                borderRadius: 8,
                fontSize: 12,
                color: p.text.primary,
              }}
              labelStyle={{ color: p.text.secondary, marginBottom: "calc(4rem / 15)" }}
              cursor={{ stroke: p.border.strong }}
            />
            <Area
              type="monotone"
              dataKey="leads"
              name="Leads"
              stroke={p.primary.main}
              strokeWidth={2.5}
              fill="url(#leadsGradient)"
              dot={{ r: 3 * k, fill: p.primary.main, strokeWidth: 0 }}
              activeDot={{ r: 5 * k, fill: p.primary.main, stroke: p.surface.card, strokeWidth: 2 }}
            />
            <Area
              type="monotone"
              dataKey="converted"
              name="Converted"
              stroke={p.accent.main}
              strokeWidth={2.5}
              fill="url(#convGradient)"
              dot={{ r: 3 * k, fill: p.accent.main, strokeWidth: 0 }}
              activeDot={{ r: 5 * k, fill: p.accent.main, stroke: p.surface.card, strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </Box>
    </Box>
  );
}
