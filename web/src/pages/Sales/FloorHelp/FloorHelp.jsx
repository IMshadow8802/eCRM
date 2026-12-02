// src/pages/Sales/FloorHelp/FloorHelp.jsx — /sales/floor-help (171). Today's
// board: open alerts (any day) + today's resolved ones the caller may see
// (sp_FetchFloorAlerts), a strip of today's four figures (sp_RptFloorAlerts),
// and "Need help". Kept fresh by realtime (RECORDS, module "floor").
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { MaterialReactTable } from "material-react-table";
import { Hand } from "lucide-react";
import dayjs from "dayjs";

import { Button, Card, Chip, PageHeader, Tooltip } from "../../../components/ui";
import useAppTable from "../../../components/table/useAppTable";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { useAccess } from "../../../hooks/useAccess";
import { FLOOR_ENDPOINTS, FLOOR_QUERY_KEY, levelLabel, reasonLabel } from "../../../api/floorQueries";
import RaiseHelpModal from "./RaiseHelpModal";
import FloorActions from "./FloorActions";

const fs = (px) => `calc(${px}rem / 15)`;
const time = (v) => (v ? dayjs(v).format("HH:mm") : "—");

function status(a) {
  if (a.ResolvedAt) return { label: "Resolved", tone: "success" };
  if (a.AckAt) return { label: `${a.AckByName ?? "Someone"} on it`, tone: "info" };
  return { label: `Waiting · ${levelLabel(a.Level)}`, tone: a.Level > 1 ? "error" : "warning" };
}

export function FloorStrip({ totals }) {
  const p = useTheme().tokens;
  const cells = [
    ["Asked today", totals?.Alerts ?? 0],
    ["Avg. minutes to answer", totals?.AvgAckMin ?? "—"],
    ["Went up the chain", totals?.Escalated ?? 0],
    ["Still open", totals?.StillOpen ?? 0],
  ];
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" }, gap: 1.5, mb: 2 }} data-testid="floor-strip">
      {cells.map(([label, value]) => (
        <Card key={label} sx={{ p: 1.5 }}>
          <Box sx={{ fontSize: fs(12), color: p.text.secondary }}>{label}</Box>
          <Box sx={{ fontSize: fs(22), fontWeight: 700 }}>{value}</Box>
        </Card>
      ))}
    </Box>
  );
}

export default function FloorHelp() {
  const p = useTheme().tokens;
  const leads = useAccess("leads");
  const [raising, setRaising] = useState(false);
  const { data, isLoading } = useApiQuery({ queryKey: FLOOR_QUERY_KEY, endpoint: FLOOR_ENDPOINTS.fetch, staleTime: 0 });
  const { data: report } = useApiQuery({ queryKey: [...FLOOR_QUERY_KEY, "today"], endpoint: FLOOR_ENDPOINTS.report, staleTime: 0, showErrorMessage: false });
  const rows = useMemo(() => data?.alerts ?? [], [data]);

  const columns = useMemo(() => [
    { accessorKey: "RaisedAt", header: "Asked", size: 70, Cell: ({ row: { original: a } }) => (
      <Box><Box sx={{ fontWeight: 600 }}>{time(a.RaisedAt)}</Box><Box sx={{ fontSize: fs(12), color: p.text.tertiary }}>{a.ResolvedAt ? "" : `${a.AgeMin} min`}</Box></Box>
    ) },
    { accessorKey: "BranchName", header: "Showroom", size: 140 },
    { accessorKey: "RaisedByName", header: "Who", size: 130 },
    { accessorKey: "Reason", header: "Needs", size: 220, Cell: ({ row: { original: a } }) => (
      <Box><Box sx={{ fontWeight: 600 }}>{reasonLabel(a.Reason)}</Box>
        <Box sx={{ fontSize: fs(12), color: p.text.tertiary }}>{[a.Note, a.WalkInName && `customer ${a.WalkInName}`].filter(Boolean).join(" · ")}</Box></Box>
    ) },
    { id: "status", header: "Status", size: 170, Cell: ({ row: { original: a } }) => {
      const s = status(a);
      return <Chip size="sm" tone={s.tone} label={s.label} />;
    } },
    { accessorKey: "ResolveNote", header: "Outcome", size: 180, Cell: ({ row: { original: a } }) => (a.ResolvedAt
      ? `${time(a.ResolvedAt)} ${a.ResolvedByName ?? ""}${a.ResolveNote ? ` · ${a.ResolveNote}` : ""}` : "—") },
  ], [p]);

  const table = useAppTable({
    columns, data: rows, getRowId: (r) => String(r.Id), state: { isLoading },
    enableRowActions: true,
    displayColumnDefOptions: { "mrt-row-actions": { size: 80, grow: false, header: "Actions" } },
    renderRowActions: ({ row }) => <FloorActions alert={row.original} />,
  });

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
      <PageHeader
        title="Floor help"
        subtitle="Salespeople asking for a manager on the floor. Unanswered calls go one level up, then to the admins."
        actions={leads.add && data?.canRaise !== false && (
          <Tooltip title="Ask your manager to come to the floor">
            <Button size="sm" leftIcon={<Hand size={14} />} onClick={() => setRaising(true)} data-testid="need-help-btn">Need help</Button>
          </Tooltip>
        )}
      />
      <Helmet><title>PRD Infotech | Floor help</title></Helmet>
      <FloorStrip totals={report?.totals} />
      <MaterialReactTable table={table} />
      {raising && <RaiseHelpModal open onClose={() => setRaising(false)} />}
    </Box>
  );
}
