// src/components/PinHint.jsx — "Nearest showroom" under a PIN field (169).
// A suggestion only: with `onUse` it offers one tap to pick that office, it never
// sets anything itself. Shown only where the shop floor is on (the Walk-ins
// route is reachable), so other companies on the same build see nothing.
// The answer is sp_RoutePin's: showrooms sharing the PIN (or its leading
// digits) first, then the nearest to that showroom by straight-line km.
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { MapPin } from "lucide-react";

import { Button } from "./ui";
import { useApiQuery } from "../hooks/useApiQuery";
import useAuthStore from "../stores/useAuthStore";
import { canAccessPath } from "../utils/routeAccess";
import { PIN_RE, ROUTING_ENDPOINTS } from "../api/shopQueries";

const fs = (px) => `calc(${px}rem / 15)`;

/** Why the first store was picked, in plain words. */
export function matchText(store, pin) {
  const n = Number(store?.MatchLen ?? 0);
  if (n >= 6) return "same PIN";
  if (n >= 3) return `PIN area ${String(pin).slice(0, n)}${"x".repeat(6 - n)}`;
  return null;
}

export default function PinHint({ pincode, onUse, currentId = null, testId = "pin-hint", useLabel = () => "Use" }) {
  const p = useTheme().tokens;
  const shopFloor = canAccessPath(useAuthStore((s) => s.menuRights), "/sales/walk-ins");
  const pin = String(pincode ?? "").trim();
  const ready = shopFloor && PIN_RE.test(pin);
  const { data } = useApiQuery({
    queryKey: ["routing-nearest", pin], endpoint: ROUTING_ENDPOINTS.nearest, params: { Pincode: pin },
    enabled: ready, showErrorMessage: false, retry: false,
  });
  if (!ready) return null;
  const stores = data?.stores ?? [];
  if (!stores.length) return null;
  const [top, ...rest] = stores;
  const why = matchText(top, pin);
  const same = currentId != null && Number(currentId) === Number(top.BranchId);

  return (
    <Box data-testid={testId} sx={{ display: "flex", alignItems: "flex-start", gap: fs(6), fontSize: fs(12), color: p.text.secondary, mt: fs(4) }}>
      {/* No wrap: a long line once pushed the text under the pin, leaving the icon alone on its own row. */}
      <MapPin size={14} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        Nearest showroom: <strong style={{ color: p.text.primary }}>{top.BranchName}</strong>{why ? ` (${why})` : ""}
        {rest.length > 0 && (
          <span>
            {" · also "}
            {rest.map((s, i) => (
              <span key={s.BranchId}>
                {i > 0 ? ", " : ""}
                {onUse ? (
                  <Button variant="text" size="sm" onClick={() => onUse(s)} data-testid={`${testId}-use-${s.BranchId}`}>{s.BranchName}</Button>
                ) : s.BranchName}
                {s.DistanceKm != null && Number(s.DistanceKm) > 0 ? ` (≈ ${Number(s.DistanceKm).toFixed(1)} km from it)` : ""}
              </span>
            ))}
          </span>
        )}
      </span>
      {onUse && !same && (
        <Button variant="tonal" size="sm" sx={{ flexShrink: 0 }} onClick={() => onUse(top)} data-testid={`${testId}-use`}>{useLabel(top)}</Button>
      )}
    </Box>
  );
}
