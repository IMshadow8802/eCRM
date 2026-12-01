// src/components/StoresToday.jsx — the dashboard's "Stores today" row (164).
// Today in the showrooms the viewer can reach, against the same weekday last
// week (sp_WalkInToday via /api/walkins/today; sp_Dashboard is not touched).
// The Dashboard renders it only when the viewer can open /sales/walk-ins.
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Link } from "react-router-dom";

import Card from "./ui/Card";
import Skeleton from "./ui/Skeleton";
import { useApiQuery } from "../hooks/useApiQuery";
import useAuthStore from "../stores/useAuthStore";
import { canAccessPath } from "../utils/routeAccess";
import { WALKIN_ENDPOINTS } from "../api/shopQueries";
import { keyInk, reportKey } from "../styles/tokens";
import { formatRupees } from "../utils/format";

const fs = (px) => `calc(${px}rem / 15)`;
const n0 = (v) => Number(v ?? 0).toLocaleString("en-IN");
const rupees = (v) => formatRupees(v ?? 0);
const pct = (v) => (v == null ? "—" : `${Number(v).toFixed(1)}%`);

const TILES = [
  { k: "Footfall", label: "Footfall", key: "stock", fmt: n0 },
  { k: "WalkIns", label: "Walk-ins", key: "new", fmt: n0, to: "/sales/walk-ins" },
  { k: "CapturedPct", label: "Captured", key: "stock", fmt: pct, isPct: true },
  { k: "Bills", label: "Bills", key: "won", fmt: n0 },
  { k: "Revenue", label: "Revenue", key: "won", fmt: rupees },
  { k: "ConversionPct", label: "Conversion", key: "won", fmt: pct, isPct: true },
];

/** "▲ 12%" / "▼ 3 pts" against last week, or null with nothing to compare. */
export function versus(now, before, isPct) {
  if (now == null || before == null) return null;
  const a = Number(now), b = Number(before);
  if (a === b) return { up: null, text: "same as last week" };
  if (isPct) return { up: a > b, text: `${Math.abs(a - b).toFixed(1)} pts vs last week` };
  if (!b) return { up: null, text: "none last week" };   // nothing to compare with: neutral, no arrow
  return { up: a > b, text: `${Math.abs(Math.round(((a - b) / b) * 100))}% vs last week` };
}

export default function StoresToday() {
  const p = useTheme().tokens;
  const menuRights = useAuthStore((s) => s.menuRights);
  const { data, isLoading } = useApiQuery({ queryKey: ["walkins-today"], endpoint: WALKIN_ENDPOINTS.today, params: {}, showErrorMessage: false, retry: false, staleTime: 60 * 1000 });
  const t = data?.totals;
  const report = canAccessPath(menuRights, "/reports/sales/footfall");

  return (
    <Box sx={{ mb: 1.5 }} data-testid="stores-today">
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, mb: 1 }}>
        <Box sx={{ fontWeight: 600, fontSize: fs(14) }}>Stores today</Box>
        <Box sx={{ fontSize: fs(12), color: p.text.tertiary, flex: 1 }}>
          {t ? `${n0(t.Stores)} ${Number(t.Stores) === 1 ? "showroom" : "showrooms"} · against the same day last week` : "Your showrooms, against the same day last week"}
        </Box>
        {report && <Link to="/reports/sales/footfall" style={{ fontSize: fs(13), color: p.primary.main, fontWeight: 600 }}>Footfall report</Link>}
      </Box>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(6, 1fr)" }, gap: 1.5 }}>
        {TILES.map((tile) => {
          if (isLoading) return <Skeleton key={tile.k} variant="rounded" height={76} />;
          const v = t?.[tile.k];
          const vs = versus(v, t?.[`Prev${tile.k}`], tile.isPct);
          const value = <span style={{ fontSize: fs(22), fontWeight: 700, color: Number(v) ? keyInk(p, tile.key) : reportKey.zero }}>{tile.fmt(v)}</span>;
          return (
            <Card key={tile.k} padding="md" data-testid={`today-${tile.k}`}>
              <Box sx={{ fontSize: fs(12), color: p.text.secondary }}>{tile.label}</Box>
              {tile.to && Number(v) ? <Link to={tile.to} style={{ textDecoration: "none" }}>{value}</Link> : value}
              {vs && (
                <Box sx={{ fontSize: fs(11), fontWeight: 600, color: vs.up == null ? p.text.tertiary : vs.up ? reportKey.better : reportKey.worse }}>
                  {vs.up == null ? "" : vs.up ? "▲ " : "▼ "}{vs.text}
                </Box>
              )}
            </Card>
          );
        })}
      </Box>
    </Box>
  );
}
