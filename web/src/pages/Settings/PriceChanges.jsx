// src/pages/Settings/PriceChanges.jsx — /settings/products/price-changes (163).
// The price log (tblProductPriceLog): every price, MRP or incentive a sheet or
// the product form changed, newest first. Drops / increases / new (a model that
// upload or save created; 167). A first MRP / incentive on an existing model is
// "Set" and shows under All only. Read-only, no
// export (owner ruling 4). A sub-path of /settings/products, so whoever opens
// Products opens this (canAccessPath grants sub-paths).
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { MaterialReactTable } from "material-react-table";

import { Chip, Combobox, PageHeader, Tabs } from "../../components/ui";
import HelpGuide from "../../components/HelpGuide";
import { HELP_GUIDES } from "../../data/helpGuides";
import useServerTable from "../../hooks/useServerTable";
import { PRODUCT_ENDPOINTS } from "../../api/shopQueries";
import { formatCurrency, formatDateTime } from "../../utils/format";

const KINDS = [
  { value: "all", label: "All" },
  { value: "drop", label: "Drops" },
  { value: "increase", label: "Increases" },
  { value: "new", label: "New" },
];
const FIELDS = [
  { value: "price", label: "Price" },
  { value: "mrp", label: "MRP" },
  { value: "incentive", label: "Incentive" },
];
const KIND_CHIP = { drop: ["Dropped", "info"], increase: ["Rose", "warning"], new: ["New", "success"], set: ["Set", "default"] };   // 167: set = a first value on a model that already existed
const money = (v) => formatCurrency(v, { empty: "—" });

export default function PriceChanges() {
  const p = useTheme().tokens;
  const [kind, setKind] = useState("all");
  const [field, setField] = useState(null);

  const columns = useMemo(() => [
    { accessorKey: "Code", header: "Model", enableSorting: false, size: 210, Cell: ({ row: { original: c } }) => (
      <Box><Box sx={{ fontWeight: 700 }}>{c.Code}</Box>{c.Name && c.Name !== c.Code && <Box sx={{ fontSize: "calc(12rem / 15)", color: p.text.secondary }}>{c.Name}</Box>}</Box>
    ) },
    { accessorKey: "BrandName", header: "Brand", enableSorting: false, size: 100, Cell: ({ cell }) => cell.getValue() || "—" },
    { accessorKey: "Field", header: "What", enableSorting: false, size: 90, Cell: ({ cell }) => FIELDS.find((f) => f.value === cell.getValue())?.label ?? cell.getValue() },
    { accessorKey: "Kind", header: "Type", enableSorting: false, size: 90, Cell: ({ cell }) => {
      const [label, tone] = KIND_CHIP[cell.getValue()] ?? [cell.getValue(), "default"];
      return <Chip size="sm" tone={tone} label={label} />;
    } },
    { accessorKey: "OldValue", header: "Was", enableSorting: false, size: 115, Cell: ({ cell }) => money(cell.getValue()) },
    { accessorKey: "NewValue", header: "Now", enableSorting: false, size: 115, Cell: ({ cell }) => money(cell.getValue()) },
    { accessorKey: "Change", header: "Change", enableSorting: false, size: 175, Cell: ({ row: { original: c } }) => (c.Change == null ? "—"
      : `${Number(c.Change) > 0 ? "+" : ""}${money(c.Change)}${c.ChangePct != null ? ` (${Number(c.ChangePct) > 0 ? "+" : ""}${Number(c.ChangePct).toFixed(1)}%)` : ""}`) },
    { accessorKey: "ChangedAt", header: "When", enableSorting: false, size: 230, Cell: ({ row: { original: c } }) => (
      <span>{formatDateTime(c.ChangedAt)}<span style={{ color: p.text.tertiary }}>{c.ImportId ? " · sheet" : " · by hand"}{c.ChangedByName ? ` · ${c.ChangedByName}` : ""}</span></span>
    ) },
  ], [p]);

  const { table } = useServerTable({
    columns, queryKey: "price-changes", endpoint: PRODUCT_ENDPOINTS.priceChanges, dataKey: "changes",
    extraParams: { Kind: kind === "all" ? null : kind, Field: field },
    getRowId: (r) => String(r.Id),
    renderTopToolbarCustomActions: () => (
      <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
        <Tabs size="sm" value={kind} onChange={setKind} items={KINDS} data-testid="price-kind-tabs" />
        <Box sx={{ width: "calc(150rem / 15)" }}>
          <Combobox size="sm" placeholder="Price, MRP, incentive" options={FIELDS} value={FIELDS.find((f) => f.value === field) ?? null}
            onChange={(o) => setField(o?.value ?? null)} data-testid="price-field" />
        </Box>
      </Box>
    ),
  });

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
      <PageHeader
        title="Price changes"
        subtitle="Every price, MRP and incentive that moved, from each upload or a hand edit. Newest first."
        breadcrumb={[{ label: "Products", to: "/settings/products" }]}
        actions={<HelpGuide guide={HELP_GUIDES.priceChanges} />}
      />
      <Helmet><title>PRD Infotech | Price changes</title></Helmet>
      <MaterialReactTable table={table} />
    </Box>
  );
}
