// src/pages/Stores/StoreDetail.jsx — one store's detail (175): facts, three
// stat tiles, the team. /api/stores/detail answers 404 for a store out of
// reach. Footfall opens the footfall report on this store; Edit store opens the
// office form (admins: the Offices page is on their menu).
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useNavigate } from "react-router-dom";
import { BarChart3, ExternalLink, Pencil } from "lucide-react";

import { Button, Chip, Modal, Skeleton } from "../../components/ui";
import { useApiQuery } from "../../hooks/useApiQuery";
import useAuthStore from "../../stores/useAuthStore";
import { canAccessPath } from "../../utils/routeAccess";
import { STORE_ENDPOINTS, ownershipLabel } from "../../api/shopQueries";
import { formatRupees } from "../../utils/format";
import { keyInk, reportKey } from "../../styles/tokens";
import { mapsUrl, pinText } from "./storeUtils";

const fs = (px) => `calc(${px}rem / 15)`;
const n0 = (v) => Number(v ?? 0).toLocaleString("en-IN");
const pct = (v) => (v == null ? "—" : `${Number(v).toFixed(1)}%`);

function Fact({ label, children }) {
  const p = useTheme().tokens;
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box sx={{ fontSize: fs(11), color: p.text.tertiary }}>{label}</Box>
      <Box sx={{ fontSize: fs(13), fontWeight: 500, overflowWrap: "anywhere" }}>{children}</Box>
    </Box>
  );
}

function Tile({ label, value, keyName, raw, sub, testId }) {
  const p = useTheme().tokens;
  return (
    <Box data-testid={testId} sx={{ border: `1px solid ${p.border.default}`, borderRadius: (t) => `${t.radii.md}px`, p: 1.5, minWidth: 0 }}>
      <Box sx={{ fontSize: fs(12), color: p.text.secondary }}>{label}</Box>
      <Box sx={{ fontSize: fs(20), fontWeight: 700, color: Number(raw) ? keyInk(p, keyName) : reportKey.zero }}>{value}</Box>
      <Box sx={{ fontSize: fs(12), color: p.text.tertiary }}>{sub}</Box>
    </Box>
  );
}

export default function StoreDetail({ store, onClose }) {
  const p = useTheme().tokens;
  const navigate = useNavigate();
  const menuRights = useAuthStore((s) => s.menuRights);
  const id = store?.BranchId;
  const { data, isLoading, isError, error } = useApiQuery({
    queryKey: ["store-detail", id], endpoint: STORE_ENDPOINTS.detail, params: { BranchId: id },
    enabled: !!id, staleTime: 60 * 1000, showErrorMessage: false, retry: false,
  });
  const s = data?.store ?? store;
  const team = data?.team ?? [];
  const canFootfall = canAccessPath(menuRights, "/reports/sales/footfall");
  const canEdit = canAccessPath(menuRights, "/offices");
  const map = s && mapsUrl(s.Latitude, s.Longitude);
  const go = (to) => { onClose(); navigate(to); };

  return (
    <Modal open={!!store} onClose={onClose} size="lg">
      <Modal.Header title={s?.BranchName ?? ""} subtitle={s ? [s.ParentName, s.Pincode].filter(Boolean).join(" · ") : ""} onClose={onClose} />
      {s && (
        <Modal.Body>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }} data-testid="store-detail">
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4, 1fr)" }, gap: 2 }}>
              <Fact label="Region">{s.ParentName || "—"}</Fact>
              <Fact label="PIN">{s.Pincode || "—"}</Fact>
              <Fact label="Type"><Chip size="sm" tone={s.Ownership === "franchise" ? "violet" : "default"} label={ownershipLabel(s.Ownership)} /></Fact>
              <Fact label="Manager">{s.Managers || "Not set"}</Fact>
            </Box>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "2fr 1fr" }, gap: 2 }}>
              <Fact label="Address">{s.Address || "—"}</Fact>
              <Fact label="Map pin">
                {map ? (
                  <Box component="span" sx={{ display: "inline-flex", flexDirection: "column" }}>
                    <span>{pinText(s.Latitude, s.Longitude)}</span>
                    <a href={map} target="_blank" rel="noopener noreferrer" data-testid="store-map"
                      style={{ color: p.primary.main, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4 }}>
                      Open in Google Maps <ExternalLink size={13} />
                    </a>
                  </Box>
                ) : "Not set"}
              </Fact>
            </Box>
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" }, gap: 1.5 }}>
              <Tile testId="tile-today" label="Footfall today" value={n0(s.Footfall)} raw={s.Footfall} keyName="stock"
                sub={s.DoorCount == null ? "No door count today" : `Captured ${pct(s.CapturedPct)}`} />
              <Tile testId="tile-week" label="Footfall, 7 days" value={n0(s.Footfall7)} raw={s.Footfall7} keyName="stock"
                sub={`Conversion ${pct(s.ConversionPct7)}`} />
              <Tile testId="tile-revenue" label="Revenue, 7 days" value={formatRupees(s.Revenue7 ?? 0)} raw={s.Revenue7} keyName="won"
                sub={s.AvgBill7 == null ? "No bills" : `Avg bill ${formatRupees(s.AvgBill7)}`} />
            </Box>
            <Box>
              <Box sx={{ fontWeight: 600, fontSize: fs(14), mb: 1 }}>
                Team <span style={{ color: p.text.tertiary, fontWeight: 500 }}>{s.StaffCount != null ? `· ${n0(s.StaffCount)}` : ""}</span>
              </Box>
              {isLoading && <Skeleton variant="rounded" height={64} />}
              {isError && (
                <Box role="alert" sx={{ fontSize: fs(13), color: p.error.main }}>
                  {error?.response?.data?.message || "The team could not be loaded"}
                </Box>
              )}
              {!isLoading && !isError && !team.length && <Box sx={{ fontSize: fs(13), color: p.text.tertiary }}>Nobody is based at this store.</Box>}
              {!!team.length && (
                <Box component="ul" data-testid="store-team" sx={{ listStyle: "none", m: 0, p: 0, border: `1px solid ${p.border.default}`, borderRadius: (t) => `${t.radii.md}px` }}>
                  {team.map((m) => (
                    <Box component="li" key={m.UserId} sx={{ display: "flex", alignItems: "center", gap: 1, px: 1.5, py: 1, borderBottom: `1px solid ${p.border.subtle}`, "&:last-of-type": { borderBottom: "none" } }}>
                      <Box sx={{ flex: 1, fontSize: fs(13), fontWeight: 500 }}>{m.FullName}</Box>
                      {m.IsManager && <Chip size="sm" tone="primary" label="Manager" />}
                      <Box sx={{ fontSize: fs(12), color: p.text.secondary }}>{m.Role || "No role"}</Box>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          </Box>
        </Modal.Body>
      )}
      <Modal.Footer>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
        {canFootfall && (
          <Button variant="outlined" size="sm" leftIcon={<BarChart3 size={15} />} onClick={() => go(`/reports/sales/footfall?BranchId=${id}`)} data-testid="store-footfall">
            Footfall
          </Button>
        )}
        {canEdit && (
          <Button size="sm" leftIcon={<Pencil size={15} />} onClick={() => go(`/offices?edit=${id}`)} data-testid="store-edit">
            Edit store
          </Button>
        )}
      </Modal.Footer>
    </Modal>
  );
}
