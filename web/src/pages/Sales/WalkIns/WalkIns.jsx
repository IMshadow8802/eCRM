// src/pages/Sales/WalkIns/WalkIns.jsx — /sales/walk-ins (164).
// Today's walk-ins by default; filter by showroom, day, outcome and salesperson.
// Rows come from sp_FetchWalkIns through fn_VisibleWalkIns (the leads reach,
// no module of its own). Actions first: edit while CanEdit, open the lead it made.
// 176: "+1 browser" logs a browsing walk-in with no details in one click (the
// customer who will not give a number); it counts like any walk-in.
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { MaterialReactTable } from "material-react-table";
import { useNavigate } from "react-router-dom";
import { DoorOpen, ExternalLink, Pencil, Plus, UserPlus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import dayjs from "dayjs";

import { Button, Combobox, DateField, IconButton, PageHeader, Tooltip } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import useServerTable from "../../../hooks/useServerTable";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { useAccess } from "../../../hooks/useAccess";
import { useLookups } from "../../../hooks/useLookups";
import { useAssignableUsers } from "../../../hooks/useAssignableUsers";
import { SALES_ENDPOINTS } from "../../../api/salesQueries";
import { OUTCOMES, WALKIN_ENDPOINTS, refreshWalkIns, walkInWho } from "../../../api/shopQueries";
import { call } from "../../../api/callingQueries";
import useAuthStore from "../../../stores/useAuthStore";
import { formatDateTime, formatRupees } from "../../../utils/format";
import WalkInModal, { newClientKey, storesOf, useMyStores } from "./WalkInModal";
import DoorCountModal from "./DoorCountModal";
import OutcomeChip from "./OutcomeChip";

const fs = (px) => `calc(${px}rem / 15)`;
const filterBox = (child) => <Box sx={{ width: fs(170) }}>{child}</Box>;

export default function WalkIns() {
  const p = useTheme().tokens;
  const navigate = useNavigate();
  const leads = useAccess("leads");
  const [day, setDay] = useState(dayjs().format("YYYY-MM-DD"));
  const [store, setStore] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [servedBy, setServedBy] = useState(null);
  const [editing, setEditing] = useState(undefined); // undefined closed · null new · row edit
  const [doorOpen, setDoorOpen] = useState(false);
  const [counting, setCounting] = useState(false);
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const home = useAuthStore((s) => s.user?.BranchId ?? s.BranchId);

  const { data: branchData } = useApiQuery({ queryKey: ["branches"], endpoint: SALES_ENDPOINTS.users.fetchBranches, showErrorMessage: false });
  const stores = useMemo(() => storesOf(branchData?.branches), [branchData]);
  const myStores = useMyStores(branchData?.branches);
  // +1 browser's showroom: the one filtered to, else home, else the only one. None = no button.
  const browserStore = store ?? myStores.find((s) => s.value === Number(home))?.value ?? (myStores.length === 1 ? myStores[0].value : null);
  const countBrowser = async () => {
    setCounting(true);
    const r = await call(WALKIN_ENDPOINTS.save, { Id: 0, BranchId: browserStore, Outcome: "browsing", ClientKey: newClientKey() });
    setCounting(false);
    if (!r.ok) return enqueueSnackbar(r.message, { variant: "error" });
    enqueueSnackbar(`Browser counted at ${myStores.find((s) => s.value === browserStore)?.label ?? "the showroom"}`, { variant: "success" });
    return refreshWalkIns(qc);
  };
  const { lookups: categories } = useLookups("product_category", { showErrorMessage: false });
  const catName = useMemo(() => new Map(categories.map((c) => [Number(c.Id), c.Value])), [categories]);
  const { users } = useAssignableUsers({ module: "leads" });
  const people = users.map((u) => ({ value: u.Id, label: u.FullName }));
  const outcomeOptions = OUTCOMES.map((o) => ({ value: o.value, label: o.label }));

  const columns = useMemo(() => [
    { accessorKey: "VisitAt", header: "When", enableSorting: false, size: 75, Cell: ({ cell }) => {
      const v = cell.getValue();
      return day ? dayjs(v).format("HH:mm") : formatDateTime(v);
    } },
    { accessorKey: "Name", header: "Customer", enableSorting: false, size: 160, Cell: ({ row: { original: w } }) => (
      <Box><Box sx={{ fontWeight: 600 }}>{walkInWho(w).name}</Box><Box sx={{ fontSize: fs(12), color: p.text.tertiary }}>{walkInWho(w).sub}</Box></Box>
    ) },
    { accessorKey: "BranchName", header: "Showroom", enableSorting: false, size: 150 },
    { id: "looking", header: "Looking for", enableSorting: false, size: 220, Cell: ({ row: { original: w } }) => {
      let cats = [];
      try { cats = JSON.parse(w.CategoryIdsJson ?? "[]").map((id) => catName.get(Number(id))).filter(Boolean); } catch { /* bad JSON shows nothing */ }
      const bits = [cats.join(", "), w.ProductCode, w.BrandName, w.Budget != null && `budget ${formatRupees(w.Budget)}`].filter(Boolean);
      return bits.length ? bits.join(" · ") : "—";
    } },
    { accessorKey: "Outcome", header: "Outcome", enableSorting: false, size: 130, Cell: ({ cell }) => <OutcomeChip value={cell.getValue()} /> },
    { accessorKey: "BillAmount", header: "Bill", enableSorting: false, size: 130, Cell: ({ row: { original: w } }) => (w.BillAmount == null ? "—"
      : `${formatRupees(w.BillAmount)}${w.BillNo ? ` · ${w.BillNo}` : ""}`) },
    { accessorKey: "ServedByName", header: "Served by", enableSorting: false, size: 125 },
  ], [p, catName, day]);

  const { table } = useServerTable({
    columns, queryKey: "walk-ins", endpoint: WALKIN_ENDPOINTS.fetch, dataKey: "walkIns",
    extraParams: { Day: day || null, BranchId: store, Outcome: outcome, ServedBy: servedBy },
    getRowId: (r) => String(r.Id),
    enableRowActions: true,
    displayColumnDefOptions: { "mrt-row-actions": { size: 80, grow: false, header: "Actions" } },
    renderRowActions: ({ row: { original: w } }) => (
      <Box sx={{ display: "flex", gap: 0.5 }}>
        {w.CanEdit ? (
          <Tooltip title="Edit or void this walk-in">
            <IconButton size="sm" variant="ghost" tone="info" aria-label="Edit walk-in" data-testid={`edit-walkin-${w.Id}`} onClick={() => setEditing(w)}><Pencil size={16} /></IconButton>
          </Tooltip>
        ) : null}
        {w.LeadId ? (
          <Tooltip title="Open the lead this walk-in made">
            <IconButton size="sm" variant="ghost" tone="primary" aria-label="Open lead" data-testid={`lead-walkin-${w.Id}`} onClick={() => navigate(`/sales/leads/${w.LeadId}`)}><ExternalLink size={16} /></IconButton>
          </Tooltip>
        ) : null}
      </Box>
    ),
    renderTopToolbarCustomActions: () => (
      <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
        {filterBox(<DateField size="sm" label="Day" value={day} maxDate={dayjs()} onChange={(v) => setDay(v || null)} data-testid="walkins-day" />)}
        {filterBox(<Combobox size="sm" label="Showroom" placeholder="All showrooms" options={stores} value={stores.find((s) => s.value === store) ?? null} onChange={(o) => setStore(o?.value ?? null)} data-testid="walkins-store" />)}
        {filterBox(<Combobox size="sm" label="Outcome" placeholder="Every outcome" options={outcomeOptions} value={outcomeOptions.find((o) => o.value === outcome) ?? null} onChange={(o) => setOutcome(o?.value ?? null)} data-testid="walkins-outcome" />)}
        {filterBox(<Combobox size="sm" label="Served by" placeholder="Everyone" options={people} value={people.find((o) => o.value === servedBy) ?? null} onChange={(o) => setServedBy(o?.value ?? null)} data-testid="walkins-servedby" />)}
      </Box>
    ),
  });

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
      <PageHeader
        title="Walk-ins"
        subtitle="Every customer who walked into a showroom: bought, thinking, booked a follow-up or just browsing."
        actions={
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            {leads.edit && leads.wide && (
              <Tooltip title="Enter the day's door count for a showroom">
                <Button size="sm" variant="outlined" leftIcon={<DoorOpen size={14} />} onClick={() => setDoorOpen(true)} data-testid="door-count-btn">Door count</Button>
              </Tooltip>
            )}
            {leads.add && browserStore && (
              <Tooltip title="Count someone just browsing who would not give a number: one click, no form">
                <Button size="sm" variant="outlined" leftIcon={<UserPlus size={14} />} onClick={countBrowser} loading={counting} data-testid="plus-browser-btn">+1 browser</Button>
              </Tooltip>
            )}
            {leads.add && (
              <Tooltip title="Log a customer who walked in">
                <Button size="sm" leftIcon={<Plus size={14} />} onClick={() => setEditing(null)} data-testid="log-walkin-btn">Log walk-in</Button>
              </Tooltip>
            )}
            <HelpGuide guide={HELP_GUIDES.walkIns} />
          </Box>
        }
      />
      <Helmet><title>PRD Infotech | Walk-ins</title></Helmet>
      <MaterialReactTable table={table} />
      {editing !== undefined && <WalkInModal open walkIn={editing} onClose={() => setEditing(undefined)} />}
      {doorOpen && <DoorCountModal open stores={myStores} defaultStore={store ?? (myStores.length === 1 ? myStores[0].value : null)} onClose={() => setDoorOpen(false)} />}
    </Box>
  );
}
