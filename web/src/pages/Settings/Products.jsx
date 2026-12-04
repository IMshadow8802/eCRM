// src/pages/Settings/Products.jsx
//
// The product master. `fetchProducts` defaults to active-only, which is right
// for the pickers that consume it and wrong here: the one screen that can
// reactivate a product must be able to see the deactivated ones, so the table
// asks for `IsActive: null` (all).
// Shop floor (162/163): MRP, incentive, brand and total stock per model; the
// price list arrives by sheet (ProductImportModal, lazy — it carries the sheet
// reader); Price changes lists what each import moved. No export (owner ruling).
import { lazy, Suspense, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { MaterialReactTable } from "material-react-table";
import { History, Pencil, Plus, Tag, Trash2, Upload } from "lucide-react";
import { useSnackbar } from "notistack";

import PageHeader from "../../components/ui/PageHeader";
import { Button, Chip, IconButton, Tooltip } from "../../components/ui";
import ConfirmationDialog from "../../components/ConfirmationDialog";
import {
  FormModal,
  FormContainer,
  FormRow,
  FormInput,
  FormNumberInput,
  FormSelect,
  FormCheckbox,
  FormTextarea,
  FormButtons,
} from "../../components/Design/FormComponents";
import useServerTable from "../../hooks/useServerTable";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useLookups } from "../../hooks/useLookups";
import { useConfirmation } from "../../hooks";
import { SALES_ENDPOINTS } from "../../api/salesQueries";
import { formatCurrency } from "../../utils/format";
import { useAccess } from "../../hooks/useAccess";
import useAuthStore from "../../stores/useAuthStore";
import { canAccessPath } from "../../utils/routeAccess";

const ProductImportModal = lazy(() => import("./ProductImportModal"));

const EMPTY = {
  Name: "",
  Code: "",
  CategoryId: "",
  UnitPrice: "",
  MarginPct: "",
  IsActive: true,
  HSNCode: "",
  TaxPct: "",
  Unit: "",
  Description: "",
  MRP: "",
  Incentive: "",
  BrandId: "",
};

const toForm = (p) => ({
  Name: p.Name ?? "",
  Code: p.Code ?? "",
  CategoryId: p.CategoryId ? String(p.CategoryId) : "",
  UnitPrice: p.UnitPrice == null ? "" : String(p.UnitPrice),
  MarginPct: p.MarginPct == null ? "" : String(p.MarginPct),
  IsActive: Boolean(p.IsActive),
  HSNCode: p.HSNCode ?? "",
  TaxPct: p.TaxPct == null ? "" : String(p.TaxPct),
  Unit: p.Unit ?? "",
  Description: p.Description ?? "",
  MRP: p.MRP == null ? "" : String(p.MRP),
  Incentive: p.Incentive == null ? "" : String(p.Incentive),
  BrandId: p.BrandId ? String(p.BrandId) : "",
});
const num = (v) => (v === "" ? null : Number(v));

// A refusal from the SP carries a message worth showing; a transport failure
// arrives as an axios error whose message ("Network Error") does not.
const errorText = (error, fallback) =>
  error.isAxiosError ? error.response?.data?.message || fallback : error.message;

const SHOP_FLOOR_COLUMNS = ["BrandName", "MRP", "Incentive", "TotalStock"];

export default function Products() {
  const { enqueueSnackbar } = useSnackbar();
  const confirmation = useConfirmation();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [importing, setImporting] = useState(false);
  const navigate = useNavigate();
  const settingsCan = useAccess("settings");
  // Brand, MRP, incentive, stock, price changes and the import are the shop floor (162–167): one web build serves every
  // company, so they show only where the shop floor is switched on (the Walk-ins menu row) — other backends lack them.
  const shopFloor = canAccessPath(useAuthStore((s) => s.menuRights), "/sales/walk-ins");
  const canImport = shopFloor && settingsCan.add && settingsCan.edit; // the import adds models and rewrites prices

  const { lookups: categories } = useLookups("product_category", { showErrorMessage: false });
  const categoryOptions = categories.map((c) => ({ value: String(c.Id), label: c.Value }));
  const { lookups: brands } = useLookups("brand", { showErrorMessage: false });
  const brandOptions = brands.map((b) => ({ value: String(b.Id), label: b.Value }));

  const columns = useMemo(
    () => [
      // Widths keep every column in view at 1440 px without a sideways scroll, each header
      // (uppercase + sort arrows, 13 px root since the +8% text) uncut: 2026-12-04 Category,
      // Incentive, Stock and Margin % read "CATEGO…" at the old widths.
      { accessorKey: "Name", header: "Name", size: 145 },
      { accessorKey: "Code", header: "Model no.", size: 105, Cell: ({ cell }) => cell.getValue() || "—" },
      { accessorKey: "BrandName", header: "Brand", size: 85, Cell: ({ cell }) => cell.getValue() || "—" },
      { accessorKey: "CategoryName", header: "Category", size: 108, Cell: ({ cell }) => cell.getValue() || "—" },
      {
        accessorKey: "UnitPrice",
        header: "Unit price",
        size: 113,
        Cell: ({ cell }) => formatCurrency(cell.getValue(), { empty: "—" }),
      },
      { accessorKey: "MRP", header: "MRP", size: 75, Cell: ({ cell }) => formatCurrency(cell.getValue(), { empty: "—" }) },
      { accessorKey: "Incentive", header: "Incentive", size: 108, Cell: ({ cell }) => formatCurrency(cell.getValue(), { empty: "—" }) },
      { accessorKey: "TotalStock", header: "Stock", size: 82, Cell: ({ cell }) => Number(cell.getValue() ?? 0).toLocaleString("en-IN") },
      {
        accessorKey: "MarginPct",
        header: "Margin %",
        size: 102,
        Cell: ({ cell }) => (cell.getValue() == null ? "—" : `${cell.getValue()}%`),
      },
      {
        accessorKey: "TaxPct",
        header: "GST %",
        size: 78,
        Cell: ({ cell }) => (cell.getValue() == null ? "—" : `${cell.getValue()}%`),
      },
      {
        accessorKey: "IsActive",
        header: "Status",
        size: 84,
        Cell: ({ cell }) => (
          <Chip
            label={cell.getValue() ? "Active" : "Inactive"}
            tone={cell.getValue() ? "success" : "default"}
            size="sm"
          />
        ),
      },
    ].filter((c) => shopFloor || !SHOP_FLOOR_COLUMNS.includes(c.accessorKey)),
    [shopFloor]
  );

  const { table, refetch } = useServerTable({
    columns,
    queryKey: "products",
    endpoint: SALES_ENDPOINTS.products.fetchProducts,
    dataKey: "products",
    extraParams: { IsActive: null },
    getRowId: (row) => row.Id,
    enableRowActions: true,
    displayColumnDefOptions: { "mrt-row-actions": { size: 80, grow: false, header: "Actions" } },
    renderRowActions: ({ row }) => (
      <Box sx={{ display: "flex", gap: 0.5 }}>
        <Tooltip title="Edit">
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Edit product"
            onClick={() => {
              setEditing(row.original);
              setForm(toForm(row.original));
              setErrors({});
              setOpen(true);
            }}
          >
            <Pencil size={16} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Delete">
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Delete product"
            onClick={() =>
              confirmation.confirmDelete({
                title: "Delete Product",
                message: `Delete "${row.original.Name}"? Leads keep their reference; it just leaves the pick-list.`,
                confirmText: "Delete Product",
                onConfirm: () => deleteMutation.mutateAsync({ Id: row.original.Id }),
              })
            }
          >
            <Trash2 size={16} />
          </IconButton>
        </Tooltip>
      </Box>
    ),
  });

  const saveMutation = useApiMutation({
    endpoint: SALES_ENDPOINTS.products.saveProduct,
    successMessage: `Product ${editing ? "updated" : "created"}`,
    invalidateQueries: [["products"]],
    showErrorMessage: false,
    onSuccess: () => {
      setOpen(false);
      setEditing(null);
      refetch?.();
    },
    onError: (e) => enqueueSnackbar(errorText(e, "Failed to save product"), { variant: "error" }),
  });

  const deleteMutation = useApiMutation({
    endpoint: SALES_ENDPOINTS.products.deleteProduct,
    successMessage: "Product deleted",
    invalidateQueries: [["products"]],
    showErrorMessage: false,
    onError: (e) => enqueueSnackbar(errorText(e, "Failed to delete product"), { variant: "error" }),
  });

  const set = (k) => (e) => {
    setForm((f) => ({
      ...f,
      [k]: e?.target?.type === "checkbox" ? e.target.checked : e.target.value,
    }));
    if (errors[k]) setErrors((x) => ({ ...x, [k]: "" }));
  };

  const validate = () => {
    const next = {};
    if (!form.Name.trim()) next.Name = "Name is required";
    const m = form.MarginPct === "" ? null : Number(form.MarginPct);
    if (m != null && (Number.isNaN(m) || m < 0 || m > 100))
      next.MarginPct = "Margin must be between 0 and 100";
    if (form.UnitPrice !== "" && Number(form.UnitPrice) < 0)
      next.UnitPrice = "Price cannot be negative";
    if (form.MRP !== "" && Number(form.MRP) < 0) next.MRP = "MRP cannot be negative";
    if (form.Incentive !== "" && Number(form.Incentive) < 0) next.Incentive = "Incentive cannot be negative";
    if (form.TaxPct !== "" && (Number(form.TaxPct) < 0 || Number(form.TaxPct) > 100))
      next.TaxPct = "GST % must be between 0 and 100";
    if (form.HSNCode.trim().length > 10)
      next.HSNCode = "HSN / SAC can be at most 10 characters";
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const submit = () => {
    if (!validate()) return;
    saveMutation.mutate({
      Id: editing?.Id ?? 0,
      Name: form.Name.trim(),
      Code: form.Code.trim() || null,
      CategoryId: form.CategoryId ? Number(form.CategoryId) : null,
      UnitPrice: form.UnitPrice === "" ? null : Number(form.UnitPrice),
      MarginPct: form.MarginPct === "" ? null : Number(form.MarginPct),
      IsActive: Boolean(form.IsActive),
      HSNCode: form.HSNCode.trim() || null,
      TaxPct: form.TaxPct === "" ? null : Number(form.TaxPct),
      Unit: form.Unit.trim() || null,
      Description: form.Description.trim() || null,
      // Always sent: the SP stores a NULL here as NULL (162).
      MRP: num(form.MRP),
      Incentive: num(form.Incentive),
      BrandId: form.BrandId ? Number(form.BrandId) : null,
    });
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
      <PageHeader
        title="Products"
        subtitle="What you sell, at what price, and the margin reports count as profit."
        actions={
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {shopFloor && (<>
          <Tooltip title="The brands a model can belong to">
            <Button onClick={() => navigate("/settings/lookups?kind=brand")} variant="ghost" size="sm" leftIcon={<Tag size={14} />} data-testid="brands-btn">
              Brands
            </Button>
          </Tooltip>
          <Tooltip title="Prices that dropped, rose or were new in each upload">
            <Button onClick={() => navigate("/settings/products/price-changes")} variant="ghost" size="sm" leftIcon={<History size={14} />} data-testid="price-changes-btn">
              Price changes
            </Button>
          </Tooltip>
          </>)}
          {canImport && (
            <Tooltip title="Upload the price list and stock sheet (.xlsx or .csv)">
              <Button variant="outlined" size="sm" leftIcon={<Upload size={14} />} onClick={() => setImporting(true)} data-testid="import-btn">
                Import price list
              </Button>
            </Tooltip>
          )}
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus size={14} />}
            onClick={() => {
              setEditing(null);
              setForm(EMPTY);
              setErrors({});
              setOpen(true);
            }}
            data-testid="new-product-btn"
          >
            New Product
          </Button>
          </Box>
        }
      />
      {importing && (
        <Suspense fallback={null}>
          <ProductImportModal open onClose={() => { setImporting(false); refetch?.(); }} />
        </Suspense>
      )}
      <Helmet>
        <title>PRD Infotech | Products</title>
      </Helmet>
      <MaterialReactTable table={table} />

      <FormModal
        open={open}
        title={`${editing ? "Edit" : "Create"} Product`}
        maxWidth="max-w-2xl"
        onClose={() => setOpen(false)}
      >
        <div className="p-6">
          <FormContainer spacing="space-y-4">
            <FormRow columns={2}>
              <FormInput
                label="Name"
                value={form.Name}
                onChange={set("Name")}
                error={errors.Name}
                required
              />
              <FormInput
                label="Code"
                value={form.Code}
                onChange={set("Code")}
                placeholder="Model number / SKU"
              />
            </FormRow>
            <FormRow columns={2}>
              <FormSelect
                label="Category"
                value={form.CategoryId}
                onChange={set("CategoryId")}
                options={categoryOptions}
                placeholder="Select a category"
              />
              <FormSelect
                label="Brand"
                value={form.BrandId}
                onChange={set("BrandId")}
                options={brandOptions}
                placeholder="Select a brand"
              />
            </FormRow>
            <FormRow columns={2}>
              <FormNumberInput
                label="MRP"
                value={form.MRP}
                onChange={set("MRP")}
                error={errors.MRP}
              />
              <FormNumberInput
                label="Incentive per unit"
                value={form.Incentive}
                onChange={set("Incentive")}
                error={errors.Incentive}
                placeholder="Paid to the salesperson per unit sold"
              />
            </FormRow>
            <FormRow columns={2}>
              <FormNumberInput
                label="Unit price"
                value={form.UnitPrice}
                onChange={set("UnitPrice")}
                error={errors.UnitPrice}
              />
              <FormNumberInput
                label="Margin %"
                value={form.MarginPct}
                onChange={set("MarginPct")}
                error={errors.MarginPct}
                placeholder="Profit % reports use"
              />
            </FormRow>
            <FormRow columns={2}>
              <FormInput
                label="HSN / SAC"
                value={form.HSNCode}
                onChange={set("HSNCode")}
                error={errors.HSNCode}
              />
              <FormNumberInput
                label="GST %"
                value={form.TaxPct}
                onChange={set("TaxPct")}
                error={errors.TaxPct}
              />
            </FormRow>
            <FormRow columns={1}>
              <FormInput
                label="Unit"
                value={form.Unit}
                onChange={set("Unit")}
                placeholder="Nos, Set, Kg…"
              />
            </FormRow>
            <FormRow columns={1}>
              <FormTextarea
                label="Description"
                value={form.Description}
                onChange={set("Description")}
                helperText="Printed on quotations under the product name"
              />
            </FormRow>
            <FormRow columns={1}>
              <FormCheckbox label="Active" checked={form.IsActive} onChange={set("IsActive")} />
            </FormRow>
          </FormContainer>
        </div>
        <FormButtons
          onCancel={() => setOpen(false)}
          onSubmit={submit}
          submitText={`${editing ? "Update" : "Create"} Product`}
          isLoading={saveMutation.isPending}
        />
      </FormModal>

      <ConfirmationDialog
        open={confirmation.isOpen}
        onClose={confirmation.hideConfirmation}
        onConfirm={confirmation.handleConfirm}
        title={confirmation.confirmationState.title}
        message={confirmation.confirmationState.message}
        confirmText={confirmation.confirmationState.confirmText}
        cancelText={confirmation.confirmationState.cancelText}
        type={confirmation.confirmationState.type}
        icon={confirmation.confirmationState.icon}
        isLoading={confirmation.isLoading}
        maxWidth={confirmation.confirmationState.maxWidth}
      />
    </Box>
  );
}
