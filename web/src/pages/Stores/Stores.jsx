// src/pages/Stores/Stores.jsx — /stores (175).
// Every showroom the viewer can reach (sp_FetchStores: fn_WalkInOffices, the
// leads grant), as cards: region · PIN, address, ownership, today's footfall,
// open complaints, the manager and a 7-day footfall line. A card opens the
// store's detail. The figures are fn_FootfallDays / fn_VisibleTickets, never
// recounted here. No attendance (owner's ruling).
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Line, LineChart } from "recharts";

import { Card, Chip, EmptyState, PageHeader, SearchInput, Skeleton, Tabs } from "../../components/ui";
import { useApiQuery } from "../../hooks/useApiQuery";
import { STORE_ENDPOINTS, ownershipLabel } from "../../api/shopQueries";
import { keyInk, reportKey } from "../../styles/tokens";
import { ALL, filterStores, regionTabs } from "./storeUtils";
import StoreDetail from "./StoreDetail";

const fs = (px) => `calc(${px}rem / 15)`;
const n0 = (v) => Number(v ?? 0).toLocaleString("en-IN");

function Figure({ label, value, keyName, testId }) {
  const p = useTheme().tokens;
  return (
    <Box data-testid={testId}>
      <Box sx={{ fontSize: fs(11), color: p.text.secondary, whiteSpace: "nowrap" }}>{label}</Box>
      <Box sx={{ fontSize: fs(20), fontWeight: 700, lineHeight: 1.2, color: Number(value) ? keyInk(p, keyName) : reportKey.zero }}>{n0(value)}</Box>
    </Box>
  );
}

export function StoreCard({ store: s, onOpen }) {
  const p = useTheme().tokens;
  const franchise = s.Ownership === "franchise";
  return (
    <Card padding="md" onClick={() => onOpen(s)} data-testid={`store-${s.BranchId}`} sx={{ cursor: "pointer", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ fontWeight: 600, fontSize: fs(15), overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.BranchName}>{s.BranchName}</Box>
          <Box sx={{ fontSize: fs(12), color: p.text.secondary }}>{[s.ParentName, s.Pincode].filter(Boolean).join(" · ") || "—"}</Box>
        </Box>
        <Chip size="sm" tone={franchise ? "violet" : "default"} label={ownershipLabel(s.Ownership)} data-testid={`store-${s.BranchId}-ownership`} />
      </Box>
      <Box sx={{ fontSize: fs(12), color: p.text.tertiary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={s.Address ?? ""}>
        {s.Address || "No address"}
      </Box>
      <Box sx={{ display: "flex", alignItems: "flex-end", gap: 2 }}>
        <Figure label="Footfall today" value={s.Footfall} keyName="stock" testId={`store-${s.BranchId}-footfall`} />
        <Figure label="Complaints open" value={s.OpenComplaints} keyName="late" testId={`store-${s.BranchId}-complaints`} />
        <Box sx={{ flex: 1 }} />
        <Box aria-label="Footfall, last 7 days" title="Footfall, last 7 days">
          <LineChart width={96} height={34} data={s.days ?? []} margin={{ top: 4, right: 2, bottom: 2, left: 2 }}>
            <Line type="monotone" dataKey="Footfall" stroke={p.primary.main} strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </Box>
      </Box>
      <Box sx={{ fontSize: fs(12), color: p.text.secondary, borderTop: `1px solid ${p.border.subtle}`, pt: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        <span style={{ color: p.text.tertiary }}>Mgr </span>{s.Managers || "Not set"}
      </Box>
    </Card>
  );
}

export default function Stores() {
  const [q, setQ] = useState("");
  const [region, setRegion] = useState(ALL);
  const [open, setOpen] = useState(null);
  const { data, isLoading, isError } = useApiQuery({
    queryKey: ["stores"], endpoint: STORE_ENDPOINTS.fetch, params: {}, staleTime: 60 * 1000, showErrorMessage: false,
  });
  const stores = useMemo(() => data?.stores ?? [], [data]);
  const tabs = useMemo(() => regionTabs(stores), [stores]);
  const shown = useMemo(() => filterStores(stores, { q, region }), [stores, q, region]);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
      <Helmet><title>PRD Infotech | Stores</title></Helmet>
      <PageHeader
        title="Stores"
        titleSuffix={isLoading ? null : <Chip size="sm" label={n0(stores.length)} data-testid="stores-count" />}
        subtitle="Your showrooms today: footfall, open complaints and the last 7 days."
      />
      <Box sx={{ display: "flex", alignItems: "center", gap: 2, mt: 1, flexWrap: "wrap" }}>
        <Box sx={{ flex: 1, minWidth: fs(260) }}>
          {tabs.length > 2 && <Tabs size="sm" value={region} onChange={setRegion} items={tabs} data-testid="stores-region" />}
        </Box>
        <Box sx={{ width: fs(300) }}>
          <SearchInput size="sm" value={q} onChange={setQ} placeholder="Search name, address or PIN" data-testid="stores-search" />
        </Box>
      </Box>

      <Box sx={{ mt: 2, display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", lg: "repeat(3, minmax(0, 1fr))" }, gap: 2 }}>
        {isLoading && [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} variant="rounded" height={170} />)}
        {!isLoading && shown.map((s) => <StoreCard key={s.BranchId} store={s} onOpen={setOpen} />)}
      </Box>
      {!isLoading && !shown.length && (
        isError
          ? <EmptyState title="Stores could not be loaded" description="Check your connection and reload the page." />
          : stores.length
            ? <EmptyState title="No store matches" description="Try another name, address or PIN, or pick All." />
            : <EmptyState title="No stores yet" description="Showrooms you can reach appear here." />
      )}
      <StoreDetail store={open} onClose={() => setOpen(null)} />
    </Box>
  );
}
