// src/components/FloorAlertBanner.jsx — the app-shell banner for "Need help"
// (171): alerts that reached me and nobody took yet, and the ones I took.
// Only where the floor-help menu exists (one build serves every company).
// Freshness: realtime (RECORDS, module "floor") with a 60 s poll behind it.
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useNavigate } from "react-router-dom";
import { Hand } from "lucide-react";

import useAuthStore from "../stores/useAuthStore";
import { canAccessPath } from "../utils/routeAccess";
import { useApiQuery } from "../hooks/useApiQuery";
import { FLOOR_ENDPOINTS, FLOOR_QUERY_KEY, FLOOR_ROUTE, bannerAlerts, reasonLabel } from "../api/floorQueries";
import FloorActions from "../pages/Sales/FloorHelp/FloorActions";

const fs = (px) => `calc(${px}rem / 15)`;

export default function FloorAlertBanner() {
  const p = useTheme().tokens;
  const navigate = useNavigate();
  const menuRights = useAuthStore((s) => s.menuRights);
  const userId = useAuthStore((s) => s.UserId);
  const on = canAccessPath(menuRights, FLOOR_ROUTE);
  const { data } = useApiQuery({
    queryKey: FLOOR_QUERY_KEY, endpoint: FLOOR_ENDPOINTS.fetch, enabled: on, staleTime: 0,
    showErrorMessage: false, refetchInterval: 60000,
  });
  const mine = on ? bannerAlerts(data?.alerts, userId) : [];
  if (!mine.length) return null;

  return (
    <Box role="alert" data-testid="floor-banner" sx={{ backgroundColor: p.error.subtle, borderBottom: `1px solid ${p.error.border}`, px: { xs: 1.5, md: 2.5 }, py: 0.75 }}>
      {mine.map((a) => (
        <Box key={a.Id} sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.25 }} data-testid={`floor-banner-${a.Id}`}>
          <Hand size={16} color={p.error.main} />
          <Box component="button" type="button" onClick={() => navigate(FLOOR_ROUTE)}
            sx={{ all: "unset", cursor: "pointer", flex: 1, minWidth: 0, fontSize: fs(13), color: p.text.primary }}>
            <b>{a.AckAt ? "You are helping" : "Help needed"}</b>
            {` · ${a.BranchName ?? ""} · ${a.RaisedByName ?? ""} · ${reasonLabel(a.Reason)}`}
            {a.Note ? ` · ${a.Note}` : ""}
            {` · ${a.AgeMin} min`}
          </Box>
          <FloorActions alert={a} labelled />
        </Box>
      ))}
    </Box>
  );
}
