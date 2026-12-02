// src/pages/Support/Customers.jsx
import { useEffect, useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { MaterialReactTable } from "material-react-table";
import { useSearchParams } from "react-router-dom";
import { Eye, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";

import { Button, Chip, IconButton, Switch, Tooltip } from "../../components/ui";
import PageHeader from "../../components/ui/PageHeader";
import useServerTable from "../../hooks/useServerTable";
import { useAccess, useIsAdmin } from "../../hooks/useAccess";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useConfirmation } from "../../hooks/useConfirmation";
import ConfirmationDialog from "../../components/ConfirmationDialog";
import { SUPPORT_ENDPOINTS } from "../../api/supportQueries";
import { formatDate } from "../../utils/format";
import CustomerFormModal from "./CustomerFormModal";
import CustomerDetailModal from "./CustomerDetailModal";
import { PhoneMarkDot } from "../../components/PhoneMarkBanner";

const idParam = (v) => (v && /^\d+$/.test(v) ? Number(v) : null);

/**
 * Everyone who has raised a complaint (spec 2 §4). Company-wide on purpose:
 * de-duplicating three spellings of one mobile needs the whole list. The
 * table's own search box drives sp_FetchCustomers @SearchTerm (name, contact,
 * mobile, email, city).
 */
const Customers = () => {
  // TicketDetail's "N previous complaints" link lands here with the id in the
  // URL. Read once on mount; from then on the page owns its state.
  const [searchParams] = useSearchParams();
  const [detailId, setDetailId] = useState(() => idParam(searchParams.get("customerId")));
  const [createOpen, setCreateOpen] = useState(false);
  const [editCustomer, setEditCustomer] = useState(null);

  // Filled from the fetched rows below; the column list is built before them.
  const [multiOffice, setMultiOffice] = useState(false);
  // Counts are visible complaints only (server); without complaints View they are not drawn.
  const seesComplaints = useAccess("complaints").view;
  // Recycle bin (170): a deleted customer is IsActive 0. Delete, restore and
  // delete forever are admin acts (requireAdmin on all three routes).
  const isAdmin = useIsAdmin();
  const [showDeleted, setShowDeleted] = useState(false);
  const confirmation = useConfirmation();
  const remove = useApiMutation({ endpoint: SUPPORT_ENDPOINTS.customers.deleteCustomer, successMessage: "Customer moved to the recycle bin", invalidateQueries: [["customers"]] });
  const restore = useApiMutation({ endpoint: SUPPORT_ENDPOINTS.customers.restoreCustomer, successMessage: "Customer restored", invalidateQueries: [["customers"]] });
  const purge = useApiMutation({ endpoint: SUPPORT_ENDPOINTS.customers.purgeCustomer, successMessage: "Customer deleted forever", invalidateQueries: [["customers"]] });
  const askDelete = (c) => confirmation.showConfirmation({
    title: "Delete customer", type: "warning", confirmText: "Delete",
    message: `${c.Name} moves to the recycle bin ("Show deleted"). An admin can restore it from there.`,
    onConfirm: () => remove.mutateAsync({ Id: c.Id }),
  });
  const askPurge = (c) => confirmation.showConfirmation({
    title: "Delete forever", type: "danger", confirmText: "Delete forever",
    message: `${c.Name} will be removed for good. This cannot be undone.`,
    onConfirm: () => purge.mutateAsync({ Id: c.Id }),
  });

  const columns = useMemo(() => [
    { accessorKey: "Name", header: "Name", enableSorting: true },
    { accessorKey: "ContactPerson", header: "Contact", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" },
    { accessorKey: "Mobile", header: "Mobile", enableSorting: false, Cell: ({ cell, row }) => (row?.original?.PhoneMark
      ? <>{cell.getValue() || "—"}<PhoneMarkDot mark={row.original.PhoneMark} /></> : cell.getValue() || "—") },
    ...(multiOffice ? [{ accessorKey: "BranchName", header: "Office", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" }] : []),
    { accessorKey: "City", header: "City", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" },
    ...(seesComplaints ? [
    { accessorKey: "OpenTickets", header: "Open", enableSorting: false, size: 80,
      Cell: ({ cell }) => <Chip label={String(cell.getValue() ?? 0)} size="sm" tone={cell.getValue() > 0 ? "warning" : "default"} data-testid="open-count-chip" /> },
    { accessorKey: "TotalTickets", header: "Total", enableSorting: false, size: 80, Cell: ({ cell }) => cell.getValue() ?? 0 },
    { accessorKey: "LastTicketAt", header: "Last complaint", enableSorting: true, Cell: ({ cell }) => formatDate(cell.getValue(), { empty: "—" }) },
    ] : []),
    // The bin says when (UpdatedAt is stamped by the delete); who is in the audit log.
    ...(showDeleted ? [
      { accessorKey: "UpdatedAt", header: "Deleted on", enableSorting: false, Cell: ({ cell }) => formatDate(cell.getValue(), { empty: "—" }) },
      // 173: EditByName — on a deleted customer, the person who deleted it.
      { accessorKey: "EditByName", header: "Deleted by", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" },
    ] : []),
  ], [multiOffice, seesComplaints, showDeleted]);

  const { table, data } = useServerTable({
    columns, queryKey: "customers", endpoint: SUPPORT_ENDPOINTS.customers.fetchCustomers, dataKey: "customers",
    initialPageSize: 25, getRowId: (row) => row.Id,
    extraParams: { IsActive: showDeleted ? 0 : 1 },
    enableRowActions: true,
    displayColumnDefOptions: { "mrt-row-actions": { grow: false, header: "Actions" } },
    muiTableBodyRowProps: ({ row }) => (showDeleted ? { hover: true }
      : { hover: true, sx: { cursor: "pointer" }, onClick: () => setDetailId(row.original.Id) }),
    renderTopToolbarCustomActions: () => (isAdmin
      ? <Switch size="sm" label="Show deleted" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} data-testid="show-deleted-customers" />
      : null),
    renderRowActions: ({ row }) => (showDeleted ? (
      <Box sx={{ display: "flex", gap: 0.5 }}>
        <Tooltip title="Restore to the customer list"><IconButton size="sm" variant="ghost" tone="success" aria-label="Restore customer" data-testid={`restore-customer-${row.original.Id}`} onClick={() => restore.mutate({ Id: row.original.Id })}><RotateCcw size={16} /></IconButton></Tooltip>
        <Tooltip title="Delete forever"><IconButton size="sm" variant="ghost" tone="error" aria-label="Delete customer forever" data-testid={`purge-customer-${row.original.Id}`} onClick={() => askPurge(row.original)}><Trash2 size={16} /></IconButton></Tooltip>
      </Box>
    ) : (
      <Box sx={{ display: "flex", gap: 0.5 }} onClick={(e) => e.stopPropagation()}>
        <Tooltip title="View customer & complaints"><IconButton size="sm" variant="ghost" tone="primary" aria-label="View customer" data-testid={`view-customer-${row.original.Id}`} onClick={() => setDetailId(row.original.Id)}><Eye size={16} /></IconButton></Tooltip>
        <Tooltip title="Edit details"><IconButton size="sm" variant="ghost" tone="info" aria-label="Edit customer" data-testid={`edit-customer-${row.original.Id}`} onClick={() => setEditCustomer(row.original)}><Pencil size={16} /></IconButton></Tooltip>
        {isAdmin && <Tooltip title="Move to the recycle bin"><IconButton size="sm" variant="ghost" tone="error" aria-label="Delete customer" data-testid={`delete-customer-${row.original.Id}`} onClick={() => askDelete(row.original)}><Trash2 size={16} /></IconButton></Tooltip>}
      </Box>
    )),
  });

  const officeCount = new Set((data ?? []).map((r) => r.BranchId)).size;
  useEffect(() => setMultiOffice(officeCount > 1), [officeCount]);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
      <PageHeader
        title="Customers"
        subtitle="Everyone who has raised a complaint, and how many are still open."
        actions={
          <Button variant="primary" size="sm" leftIcon={<Plus size={14} />} onClick={() => setCreateOpen(true)} data-testid="new-customer-btn">
            New Customer
          </Button>
        }
      />
      <Helmet><title>PRD Infotech | Customers</title></Helmet>

      <MaterialReactTable table={table} />

      {/* Saving invalidates ["customers"] (the table) and ["customer-detail"] (the modal). */}
      <CustomerFormModal
        open={createOpen || Boolean(editCustomer)}
        customer={editCustomer}
        onClose={() => { setCreateOpen(false); setEditCustomer(null); }}
      />
      <ConfirmationDialog
        open={confirmation.isOpen} onClose={confirmation.hideConfirmation} onConfirm={confirmation.handleConfirm}
        title={confirmation.confirmationState.title} message={confirmation.confirmationState.message}
        confirmText={confirmation.confirmationState.confirmText} cancelText={confirmation.confirmationState.cancelText}
        type={confirmation.confirmationState.type} isLoading={confirmation.isLoading}
      />
      <CustomerDetailModal
        customerId={detailId}
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        onEdit={(c) => { setDetailId(null); setEditCustomer(c); }}
      />
    </Box>
  );
};

export default Customers;
