import { useMemo, useState } from "react";
import { Box } from "@mui/material";
import { MaterialReactTable } from "material-react-table";
import { Link } from "react-router-dom";

import { Button, Chip, Combobox, DateField, Tabs } from "../../../components/ui";
import useAppTable from "../../../components/table/useAppTable";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { useApiMutation } from "../../../hooks/useApiMutation";
import { useAccess } from "../../../hooks/useAccess";
import { useUsers } from "../../../hooks/useTaskData";
import useAuthStore from "../../../stores/useAuthStore";
import { canAccessPath } from "../../../utils/routeAccess";
import { PARTNER_ENDPOINTS, COMMISSION_STATUS as STATUS, formatCommission } from "../../../api/partnerQueries";
import { formatCurrency, formatDate } from "../../../utils/format";
import MarkPaidModal from "./MarkPaidModal";

const TABS = [
  { value: "all", label: "All" },
  { value: "earned", label: "Earned" },
  { value: "due", label: "Ready to pay" },
  { value: "paid", label: "Paid" },
];

// 168: staff commission (a salesperson's commission per unit on a showroom sale)
// sits on the same engine. The Partners / Staff switch shows only where the
// "My commissions" route is reachable (the shop floor is on); `mine` is that
// route: the caller's own staff rows, read-only.
const PAYEES = [
  { value: "partner", label: "Partners" },
  { value: "staff", label: "Staff" },
];

const statusCol = (revertedText) => ({
  accessorKey: "Status", header: "Status",
  Cell: ({ row }) => {
    const s = STATUS[row.original.Status] ?? STATUS.cancelled;
    return (
      <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
        <Chip size="sm" tone={s.tone} label={s.label} />
        {row.original.Reverted && <Chip size="sm" tone="warning" label={revertedText} />}
      </Box>
    );
  },
});
const paidCol = {
  id: "paid", header: "Paid on",
  accessorFn: (r) => (r.PaidAt ? `${formatDate(r.PaidAt)}${r.PaidRef ? ` · ${r.PaidRef}` : ""}` : "—"),
};
const money = ({ cell }) => formatCurrency(cell.getValue(), { empty: "—" });

export default function Commissions({ mine = false }) {
  const { edit } = useAccess("partners");
  const canEdit = edit && !mine;
  const staffOn = canAccessPath(useAuthStore((s) => s.menuRights), "/sales/commissions");
  const [payeeKind, setPayeeKind] = useState("partner");
  const payee = mine ? "staff" : payeeKind;
  const staff = payee === "staff";
  const [tab, setTab] = useState("all");
  const [partner, setPartner] = useState(null);
  const [person, setPerson] = useState(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [selection, setSelection] = useState({});
  const [payOpen, setPayOpen] = useState(false);

  const params = {
    ...(tab !== "all" && { Status: tab }),
    ...(!staff && partner && { PartnerId: partner.value }),
    ...(staff && !mine && { PayeeKind: "staff", ...(person && { PayeeUserId: person.value }) }),
    ...(from && { FromDate: from }),
    ...(to && { ToDate: to }),
  };
  const { data, isLoading } = useApiQuery({
    queryKey: ["commissions", mine ? "mine" : payee, params],
    endpoint: mine ? PARTNER_ENDPOINTS.fetchMyCommissions : PARTNER_ENDPOINTS.fetchCommissions, params,
  });
  const { data: partnerData } = useApiQuery({
    queryKey: ["partners", { IncludeInactive: true }], endpoint: PARTNER_ENDPOINTS.fetchPartners,
    params: { IncludeInactive: true }, showErrorMessage: false, enabled: !staff,
  });
  const { data: userData } = useUsers({}, staff && !mine);
  const personOptions = (userData?.users ?? []).map((u) => ({ value: u.Id, label: u.FullName || u.Username }));
  const partnerOptions = (partnerData?.partners ?? []).map((p) => ({ value: p.Id, label: p.Name }));
  const rows = useMemo(() => data?.commissions ?? [], [data]);

  const markDue = useApiMutation({
    endpoint: PARTNER_ENDPOINTS.setCommissionStatus,
    successMessage: "Marked ready to pay",
    invalidateQueries: [["commissions"], ["partners"]],
  });

  const selected = rows.filter((r) => selection[r.Id]);
  const allIn = (status) => selected.length > 0 && selected.every((r) => r.Status === status);
  const total = selected.reduce((s, r) => s + Number(r.Amount || 0), 0);

  const staffColumns = useMemo(() => [
    ...(mine ? [] : [{ accessorKey: "PayeeName", header: "Salesperson", size: 150 }]),
    { id: "sold", header: "Sold on", size: 110, accessorFn: (r) => (r.VisitAt ? formatDate(r.VisitAt) : "—") },
    { accessorKey: "BranchName", header: "Showroom", size: 170 },
    { id: "model", header: "Model", size: 150, accessorFn: (r) => r.ProductCode || r.ProductName || "—" },
    { accessorKey: "BaseValue", header: "Bill", size: 120, Cell: money },
    { accessorKey: "CommValue", header: "Commission per unit", size: 150, Cell: money },
    { accessorKey: "Amount", header: "Amount", size: 100, Cell: money },
    statusCol("Sale no longer counts"),
    paidCol,
  ], [mine]);

  const partnerColumns = useMemo(() => [
    { accessorKey: "PartnerName", header: "Partner" },
    {
      accessorKey: "LeadName", header: "Lead",
      Cell: ({ row }) => <Link to={`/sales/leads/${row.original.LeadId}`}>{row.original.LeadName}</Link>,
    },
    { accessorKey: "BaseValue", header: "Won value", Cell: ({ cell }) => formatCurrency(cell.getValue(), { empty: "—" }) },
    { id: "terms", header: "Terms", accessorFn: (r) => formatCommission(r.CommType, r.CommValue) },
    { accessorKey: "Amount", header: "Amount", Cell: ({ cell }) => formatCurrency(cell.getValue(), { empty: "—" }) },
    {
      accessorKey: "Status", header: "Status",
      Cell: ({ row }) => {
        const s = STATUS[row.original.Status] ?? STATUS.cancelled;
        return (
          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
            <Chip size="sm" tone={s.tone} label={s.label} />
            {row.original.Reverted && <Chip size="sm" tone="warning" label="Lead no longer converted" />}
          </Box>
        );
      },
    },
    {
      id: "paid", header: "Paid on",
      accessorFn: (r) => (r.PaidAt ? `${formatDate(r.PaidAt)}${r.PaidRef ? ` · ${r.PaidRef}` : ""}` : "—"),
    },
  ], []);
  const columns = staff ? staffColumns : partnerColumns;

  return (
    <Box>
      {staffOn && !mine && (
        <Box sx={{ mb: 1 }}>
          <Tabs size="sm" value={payeeKind} onChange={(v) => { setPayeeKind(v); setSelection({}); }} items={PAYEES} data-testid="commission-payee" />
        </Box>
      )}
      <Tabs value={tab} onChange={(v) => { setTab(v); setSelection({}); }} items={TABS} data-testid="commission-tabs" />
      <Box sx={{ display: "flex", gap: 1, my: 1.5, flexWrap: "wrap", alignItems: "flex-end" }}>
        {!staff && (
          <Box sx={{ flex: "1 1 calc(200rem / 15)", maxWidth: "calc(260rem / 15)" }}>
            <Combobox size="sm" label="Partner" placeholder="All partners" options={partnerOptions} value={partner}
              onChange={setPartner} data-testid="commission-partner" />
          </Box>
        )}
        {staff && !mine && (
          <Box sx={{ flex: "1 1 calc(200rem / 15)", maxWidth: "calc(260rem / 15)" }}>
            <Combobox size="sm" label="Salesperson" placeholder="All salespeople" options={personOptions} value={person}
              onChange={setPerson} data-testid="commission-person" />
          </Box>
        )}
        <Box sx={{ flex: "0 1 calc(170rem / 15)" }}><DateField size="sm" label="From" value={from} onChange={(v) => setFrom(v || "")} /></Box>
        <Box sx={{ flex: "0 1 calc(170rem / 15)" }}><DateField size="sm" label="To" value={to} onChange={(v) => setTo(v || "")} /></Box>
        {canEdit && (
          <Box sx={{ display: "flex", gap: 1, ml: "auto" }}>
            <Button size="sm" variant="tonal" disabled={!allIn("earned")} loading={markDue.isPending}
              onClick={() => markDue.mutate({ Ids: selected.map((r) => r.Id), ToStatus: "due" }, { onSuccess: () => setSelection({}) })}
              data-testid="bulk-due-btn">Ready to pay ({selected.length})</Button>
            <Button size="sm" variant="primary" disabled={!allIn("due")} onClick={() => setPayOpen(true)} data-testid="bulk-paid-btn">Mark paid ({selected.length})</Button>
          </Box>
        )}
      </Box>
      {mine && !isLoading && (
        <Box data-testid="mine-total" sx={{ mb: 1, fontSize: "calc(14rem / 15)", fontWeight: 600 }}>
          Total: {formatCurrency(rows.filter((r) => r.Status !== "cancelled" && !r.Reverted).reduce((s, r) => s + Number(r.Amount || 0), 0))}
        </Box>
      )}
      {/* Keyed by payee: MRT keeps its column order across a column change, which put
          Bill / Amount / Status (shared ids) before Salesperson on the Staff switch. */}
      <CommissionTable key={payee} columns={columns} rows={rows} isLoading={isLoading} canEdit={canEdit}
        selection={selection} setSelection={setSelection} />
      {selected.length > 0 && (
        <Box data-testid="selected-total" sx={{ mt: 1, fontSize: "calc(14rem / 15)", fontWeight: 600 }}>Selected: {formatCurrency(total)}</Box>
      )}
      <MarkPaidModal open={payOpen} onClose={() => setPayOpen(false)} ids={selected.map((r) => r.Id)} total={total}
        onDone={() => setSelection({})} />
    </Box>
  );
}

function CommissionTable({ columns, rows, isLoading, canEdit, selection, setSelection }) {
  const table = useAppTable({
    columns, data: rows, getRowId: (r) => String(r.Id),
    state: { rowSelection: selection, isLoading },
    enableRowSelection: canEdit,
    onRowSelectionChange: (u) => setSelection((prev) => (typeof u === "function" ? u(prev) : u)),
    enableColumnFilters: false,
  });
  return <MaterialReactTable table={table} />;
}
