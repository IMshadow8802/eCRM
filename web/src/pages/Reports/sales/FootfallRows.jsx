// src/pages/Reports/sales/FootfallRows.jsx — /reports/sales/footfall/rows (164).
// The walk-ins behind one Footfall number (sp_RptFootfallRows). The report's
// filters stay in the address with the number's own keys (PersonId, Hour, Day,
// Kind, Outcome); `total` equals the report's cell. Capped at 2,000 rows (said
// so when it bites). No export (owner ruling 4).
import { useMemo } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { MaterialReactTable } from "material-react-table";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ExternalLink } from "lucide-react";

import { IconButton, PageHeader, Tooltip } from "../../../components/ui";
import HelpGuide from "../../../components/HelpGuide";
import { HELP_GUIDES } from "../../../data/helpGuides";
import useAppTable from "../../../components/table/useAppTable";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { SHOP_REPORT_ENDPOINTS, outcomeOf } from "../../../api/shopQueries";
import { formatCurrency, formatDateTime } from "../../../utils/format";
import OutcomeChip from "../../Sales/WalkIns/OutcomeChip";
import { FootfallFilters } from "./FootfallReport";
import { PATH, readDrill, readFilters, toBody, writeFilters } from "./footfall";

const fs = (px) => `calc(${px}rem / 15)`;
const DRILL_KEYS = ["PersonId", "Hour", "Kind", "Outcome", "Day"];

/** "12 bills · ₹4,51,000" / "30 walk-ins" / "8 considering", plus "at 14:00". */
export function drillTitle(drill, total, amountTotal) {
  const n = Number(total ?? 0).toLocaleString("en-IN");
  const what = drill.Kind === "bill"
    ? `${n} ${Number(total) === 1 ? "bill" : "bills"} · ${formatCurrency(amountTotal ?? 0).replace(/\.00$/, "")}`
    : drill.Outcome ? `${n} ${outcomeOf(drill.Outcome).label.toLowerCase()}` : `${n} ${Number(total) === 1 ? "walk-in" : "walk-ins"}`;
  return `${what}${drill.Hour != null ? ` · ${drill.Hour}:00–${drill.Hour + 1}:00` : ""}`;
}

export default function FootfallRows() {
  const p = useTheme().tokens;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams), [searchParams]);
  const drill = useMemo(() => readDrill(searchParams), [searchParams]);
  const body = { ...toBody(filters), ...drill };
  const { data, isLoading, error } = useApiQuery({
    queryKey: ["footfall-rows", body], endpoint: SHOP_REPORT_ENDPOINTS.footfallRows, params: body,
    enabled: !filters.error, retry: false, showErrorMessage: false, staleTime: 0,
  });
  const rows = data?.rows ?? [];

  // A filter change keeps the drill half of the address.
  const update = (patch) => {
    const next = new URLSearchParams(writeFilters({ ...filters, ...patch }));
    for (const k of DRILL_KEYS) if (searchParams.get(k) != null) next.set(k, searchParams.get(k));
    setSearchParams(next, { replace: true });
  };
  const qs = new URLSearchParams(writeFilters(filters)).toString();
  const back = `${PATH}${qs ? `?${qs}` : ""}`;
  const person = drill.PersonId ? rows[0]?.ServedByName : null;

  const columns = useMemo(() => [
    { accessorKey: "VisitAt", header: "When", Cell: ({ cell }) => formatDateTime(cell.getValue()) },
    { accessorKey: "Name", header: "Customer", Cell: ({ row: { original: w } }) => (
      <Box><Box sx={{ fontWeight: 600 }}>{w.Name}</Box><Box sx={{ fontSize: fs(12), color: p.text.tertiary }}>{`${w.Mobile} · ${w.Pincode}`}</Box></Box>
    ) },
    { accessorKey: "BranchName", header: "Showroom" },
    { accessorKey: "Outcome", header: "Outcome", Cell: ({ cell }) => <OutcomeChip value={cell.getValue()} /> },
    { accessorKey: "ProductCode", header: "Model", Cell: ({ row: { original: w } }) => [w.ProductCode, w.BrandName].filter(Boolean).join(" · ") || "—" },
    { accessorKey: "BillAmount", header: "Bill", Cell: ({ row: { original: w } }) => (w.BillAmount == null ? "—"
      : `${formatCurrency(w.BillAmount)}${w.BillNo ? ` · ${w.BillNo}` : ""}${w.SoldProductCode ? ` · ${w.SoldProductCode}` : ""}`) },
    { accessorKey: "ServedByName", header: "Served by" },
    { accessorKey: "Note", header: "Note", Cell: ({ cell }) => cell.getValue() || "—" },
  ], [p]);

  const table = useAppTable({
    columns, data: rows, getRowId: (r) => String(r.Id),
    enableRowActions: true,
    displayColumnDefOptions: { "mrt-row-actions": { size: 70, grow: false, header: "Actions" } },
    renderRowActions: ({ row: { original: w } }) => (w.LeadId ? (
      <Tooltip title="Open the lead this walk-in made">
        <IconButton size="sm" variant="ghost" tone="primary" aria-label="Open lead" data-testid={`rows-lead-${w.Id}`} onClick={() => navigate(`/sales/leads/${w.LeadId}`)}><ExternalLink size={16} /></IconButton>
      </Tooltip>
    ) : null),
    state: { isLoading, showSkeletons: isLoading },
  });

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader title={data ? drillTitle(drill, data.total, data.amountTotal) : "Walk-ins"} subtitle={person ?? undefined}
        breadcrumb={[{ label: "Footfall", to: back }]} actions={<HelpGuide guide={HELP_GUIDES.footfallRows} />} />
      <Helmet><title>PRD Infotech | Footfall</title></Helmet>
      <FootfallFilters filters={filters} onChange={update} />
      {filters.error && <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14) }}>{filters.error}</Box>}
      {error && <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14) }}>{error.response?.data?.message || error.message}</Box>}
      {data?.truncated && <Box data-testid="rows-truncated" sx={{ fontSize: fs(13), color: p.text.secondary }}>{`Showing the newest ${rows.length.toLocaleString("en-IN")}. Narrow the dates or pick a showroom to see the rest.`}</Box>}
      <MaterialReactTable table={table} />
    </Box>
  );
}
