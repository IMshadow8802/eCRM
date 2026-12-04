import React from "react";
import { Helmet } from "react-helmet-async";
import { Box, Typography, Skeleton } from "@mui/material";
import { useNavigate } from "react-router-dom";
import {
  PeopleOutlined,
  PersonAddAltOutlined,
  EventNoteOutlined,
  WarningAmberOutlined,
} from "@mui/icons-material";

import PageHeader from "./ui/PageHeader";
import Card from "./ui/Card";
import EmptyState from "./ui/EmptyState";
import Button from "./ui/Button";
import StatisticsCard from "./StatCard";
import AreaTrend from "./Charts/AreaTrend";
import Donut from "./Charts/Donut";
import Funnel from "./Charts/Funnel";
import RadialGoal from "./Charts/RadialGoal";
import RadialLoad from "./Charts/RadialLoad";
import ActivityBar from "./Charts/ActivityBar";
import SparkBar from "./Charts/SparkBar";
import SparkLine from "./Charts/SparkLine";
import Gauge from "./Charts/Gauge";
import { useApiQuery } from "../hooks/useApiQuery";
import { PLATFORM_ENDPOINTS } from "../api/platformQueries";
import { formatCurrency } from "../utils/format";
import { useAccess } from "../hooks/useAccess";
import useAuthStore from "../stores/useAuthStore";
import { canAccessPath } from "../utils/routeAccess";
import StoresToday from "./StoresToday";

// Where someone without the leads module does their work. Shown only when
// their menu rights grant the page.
const ELSEWHERE = [
  { path: "/support/tickets", label: "Open Complaints" },
  { path: "/today", label: "Open Today" },
];

const KPI_CONFIG = {
  TotalLeads:      { color: "blue",  icon: PeopleOutlined,        title: "Total Leads" },
  TodayNewLeads:   { color: "green", icon: PersonAddAltOutlined, title: "Today's New Leads" },
  TodayFollowups:  { color: "amber", icon: EventNoteOutlined,    title: "Today's Follow-ups" },
  MissedFollowups: { color: "red",   icon: WarningAmberOutlined, title: "Missed Follow-ups" },
};

/**
 * Bento tile. Sizes driven by CSS grid col/row spans on a 12-col track.
 * `spanCol` / `spanRow` are numbers; they collapse to 12-col on xs so mobile
 * stacks cleanly.
 */
const Tile = ({ children, title, subtitle, spanCol = 4, spanRow = 1 }) => (
  // Grid placement on the outside, surface on the inside. The placement needs
  // responsive values, and ui/Card writes its sx into an inline style where a
  // {xs, md} object would mean nothing — so the two jobs stay in two elements.
  //
  // The surface itself is NOT hand-rolled here any more. It used to be a Box
  // with its own radius, border and hover, which is how this page ended up with
  // two different cards stacked on top of each other.
  <Box
    sx={{
      gridColumn: { xs: "span 12", sm: `span ${Math.min(spanCol, 6)}`, md: `span ${spanCol}` },
      gridRow: { xs: "auto", sm: `span ${spanRow}`, md: `span ${spanRow}` },
      // Floor so height:100% charts resolve on xs and on first mount — recharts
      // needs a definite parent height.
      minHeight: spanRow * 150,
      display: "flex",
    }}
  >
    <Card
      interactive
      padding="md"
      sx={{
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        overflow: "hidden",
      }}
    >
      {(title || subtitle) && (
        <Box>
          {title && (
            <Typography
              sx={{
                fontSize: "0.8667rem",
                fontWeight: 600,
                color: "text.primary",
              }}
            >
              {title}
            </Typography>
          )}
          {subtitle && (
            <Typography
              sx={{ fontSize: "0.7333rem", color: "text.tertiary", mt: 0.25 }}
            >
              {subtitle}
            </Typography>
          )}
        </Box>
      )}
      <Box sx={{ flex: 1, minHeight: 0 }}>{children}</Box>
    </Card>
  </Box>
);

// Every number on the dashboard is about leads. A user whose role cannot see
// leads (e.g. support staff, who land here) gets this instead of a page of
// zeros and empty charts.
const NotForYou = () => {
  const navigate = useNavigate();
  const menuRights = useAuthStore((s) => s.menuRights);
  const links = ELSEWHERE.filter((l) => canAccessPath(menuRights, l.path));
  return (
    <EmptyState
      title="Nothing to show here"
      description="Your dashboard shows sales numbers. Your work is in Complaints and Today."
      size="lg"
      data-testid="dashboard-not-for-you"
      action={
        links.length ? (
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", justifyContent: "center" }}>
            {links.map((l, i) => (
              <Button
                key={l.path}
                variant={i === 0 ? "primary" : "tonal"}
                onClick={() => navigate(l.path)}
              >
                {l.label}
              </Button>
            ))}
          </Box>
        ) : null
      }
    />
  );
};

const Dashboard = () => {
  const canSeeLeads = useAccess("leads").view;
  // Shop floor: "Stores today" only where the Walk-ins page is on the menu (owner ruling, 2026-12-01).
  const shopFloor = useAuthStore((s) => canAccessPath(s.menuRights, "/sales/walk-ins"));
  const { data: dashboardData, isLoading } = useApiQuery({
    queryKey: ["dashboard"],
    endpoint: PLATFORM_ENDPOINTS.reports.getDashboard,
    params: {},
    enabled: canSeeLeads,
  });

  const dashboardStats = dashboardData?.dashboard || [];
  const statBy = (type) =>
    Number(dashboardStats.find((s) => s.Type === type)?.Number) || 0;

  // A series only counts as "real" when it has rows AND at least one non-zero
  // value; otherwise undefined, and the chart says "No data yet". Charts never
  // draw a demo series: a client once read those as their own numbers.
  const series = (rows, keys) =>
    Array.isArray(rows) && rows.some((r) => keys.some((k) => Number(r[k]) > 0))
      ? rows
      : undefined;

  const leadsTrend = series(
    (dashboardData?.leadsTrend || []).map((r) => ({
      name: r.Name,
      leads: Number(r.Leads) || 0,
      converted: Number(r.Converted) || 0,
    })),
    ["leads", "converted"],
  );
  const leadsBySource = series(
    (dashboardData?.leadsBySource || []).map((r) => ({
      name: r.Name,
      value: Number(r.Value) || 0,
    })),
    ["value"],
  );
  const funnel = series(
    (dashboardData?.funnel || []).map((r) => ({
      name: r.Name,
      value: Number(r.Value) || 0,
    })),
    ["value"],
  );
  // RadialLoad renders 0-100 rings — normalize open-lead counts to % of the
  // busiest user so real counts (which can exceed 100) don't clip.
  const teamLoadRaw = dashboardData?.teamLoad || [];
  const maxLoad = Math.max(0, ...teamLoadRaw.map((r) => Number(r.Value) || 0));
  const teamLoad = series(
    teamLoadRaw.map((r) => ({
      name: r.Name,
      value: maxLoad ? Math.round(((Number(r.Value) || 0) / maxLoad) * 100) : 0,
    })),
    ["value"],
  );
  const quarterlyActivity = series(
    (dashboardData?.quarterlyActivity || []).map((r) => ({
      name: r.Name,
      leads: Number(r.Leads) || 0,
      calls: Number(r.Calls) || 0,
      tickets: Number(r.Tickets) || 0,
    })),
    ["leads", "calls", "tickets"],
  );

  // Yesterday's new leads = second-to-last row of the 7-day trend (date asc).
  const trendRows = dashboardData?.leadsTrend || [];
  const yesterdayLeads = Number(trendRows[trendRows.length - 2]?.Leads) || 0;

  return (
    <Box>
      <Helmet>
        <title>PRD Infotech | Dashboard</title>
      </Helmet>
      <PageHeader
        title="DASHBOARD"
        subtitle="Overview of leads, follow-ups, and team activity"
      />

      {!canSeeLeads ? (
        <NotForYou />
      ) : (
      <>

      {shopFloor && <StoresToday />}

      {/* KPI row */}
      <Box
        sx={{
          display: "grid",
          // Two-up on a phone: StatCard now clamps its value and breaks a long
          // money string, which is what made the narrow tile workable.
          gridTemplateColumns: { xs: "repeat(2, 1fr)", md: "repeat(4, 1fr)" },
          gap: 1.5,
          mb: 1.5,
        }}
      >
        {isLoading
          ? Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} variant="rounded" height={76} />
            ))
          : dashboardStats.map((stat) => {
              const config = KPI_CONFIG[stat.Type];
              if (!config) return null;
              const Icon = config.icon;
              return (
                <StatisticsCard
                  key={stat.Type}
                  color={config.color}
                  title={config.title}
                  value={stat.Number?.toLocaleString() || "0"}
                  icon={<Icon fontSize="small" />}
                />
              );
            })}
      </Box>

      {/* Bento grid — 12-col on md+, stacks on xs. */}
      <Box
        sx={{
          display: "grid",
          // MUI's md is 900, so 768-899 — where the sidebar has already
          // collapsed to a rail — fell through to the phone layout: nine
          // full-width tiles and ~2000px of scroll on a screen with room for
          // six columns.
          gridTemplateColumns: { xs: "1fr", sm: "repeat(6, 1fr)", md: "repeat(12, 1fr)" },
          gridAutoRows: { xs: "auto", sm: "calc(150rem / 15)", md: "calc(150rem / 15)" },
          gap: 1.5,
        }}
      >
        {/* Hero — weekly trend area (recharts). */}
        <Tile
          spanCol={8}
          spanRow={2}
          title="Leads this week"
          subtitle={`New leads vs conversions — last 7 days · Won this month: ${statBy("WonMonth")} · ${formatCurrency(statBy("WonValueMonth"))}`}
        >
          <AreaTrend data={leadsTrend} height={160} />
        </Tile>

        {/* Radial goal — single-number hero. */}
        <Tile spanCol={4} spanRow={2}>
          <RadialGoal
            value={statBy("TodayNewLeads")}
            previousValue={yesterdayLeads}
            label="Today's new leads"
            secondary={[{ label: "Yesterday", value: String(yesterdayLeads) }]}
            height={170}
          />
        </Tile>

        {/* Traffic sources — donut. */}
        <Tile spanCol={4} spanRow={2} title="Traffic sources">
          <Donut data={leadsBySource} height={240} />
        </Tile>

        {/* Conversion funnel. */}
        <Tile spanCol={4} spanRow={2} title="Conversion funnel">
          <Funnel data={funnel} height={240} />
        </Tile>

        {/* Weekly load — radial bars. */}
        <Tile spanCol={4} spanRow={2} title="Team load">
          <RadialLoad data={teamLoad} height={240} />
        </Tile>

        {/* Sparkline — follow-ups (line+area with delta). */}
        <Tile spanCol={4} spanRow={1}>
          <SparkLine
            label="Follow-ups this week"
            value={statBy("TodayFollowups")}
            tone="primary"
          />
        </Tile>

        {/* Gauge — missed follow-ups (half-circle alert gauge). */}
        <Tile spanCol={4} spanRow={1}>
          <Gauge
            label="Missed follow-ups"
            value={statBy("MissedFollowups")}
          />
        </Tile>

        {/* Sparkline bar — new leads today (vertical bars). */}
        <Tile spanCol={4} spanRow={1}>
          <SparkBar
            label="New leads today"
            value={statBy("TodayNewLeads")}
            tone="success"
          />
        </Tile>

        {/* Activity bar — quarterly grouped. */}
        <Tile spanCol={12} spanRow={2} title="Quarterly activity">
          <ActivityBar data={quarterlyActivity} height={260} />
        </Tile>
      </Box>
      </>
      )}
    </Box>
  );
};

export default Dashboard;
