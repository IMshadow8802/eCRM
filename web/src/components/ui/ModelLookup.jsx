// src/components/ui/ModelLookup.jsx
//
// "Type a model number": an async combobox over POST /api/products/lookup
// (sp_LookupModel). Each option is the whole answer a salesperson needs on the
// floor: price · MRP · incentive · stock here · the nearest offices holding it,
// with the time of the stock sheet it came from ("as of"). Stock is a snapshot
// of the last upload, never live, so the time is shown beside every number.
//
// `value` is a model row (ProductId, Code, Name, …) or null; `onChange` gets the
// same. A row from elsewhere (a walk-in's ProductId/ProductCode/ProductName)
// only needs ProductId, Code and Name to show.
// 176: the per-unit commission is the salesperson's, on a screen the customer
// can see: it is never in the price line, only behind "Show commission".
import { useEffect, useState } from "react";
import { useTheme } from "@mui/material/styles";
import { Footprints, Search } from "lucide-react";

import Combobox from "./Combobox";
import Popover from "./Popover";
import Button from "./Button";
import { useApiQuery } from "../../hooks/useApiQuery";
import { PRODUCT_ENDPOINTS } from "../../api/shopQueries";
import { formatCurrency, formatDateTime } from "../../utils/format";

const fs = (px) => `calc(${px}rem / 15)`;
const money = (v) => formatCurrency(v, { empty: "—" }).replace(/\.00$/, "");
export const modelLabel = (m) => (m ? [m.Code, m.Name].filter(Boolean).join(" — ") : "");

/**
 * Price · MRP (the incentive apart: `commission`, shown only on request), then stock here and elsewhere, then "as of". The list
 * is called "Nearest" only when some office has a distance; without coordinates
 * the order is by region, not distance, so it says "Other showrooms with stock".
 */
export function modelLines(m) {
  const price = [`${money(m.Price)}`, m.MRP != null && `MRP ${money(m.MRP)}`].filter(Boolean).join(" · ");
  const commission = m.Incentive != null && Number(m.Incentive) > 0 ? `Commission ${money(m.Incentive)} per unit` : null;
  const near = (m.nearest ?? []).map((n) => `${n.BranchName} ${n.Qty}${n.DistanceKm != null ? ` (${Number(n.DistanceKm).toFixed(1)} km)` : ""}`);
  const stock = [`Here ${Number(m.HomeQty ?? 0)}`, near.length ? `${(m.nearest ?? []).some((n) => n.DistanceKm != null) ? "Nearest" : "Other showrooms with stock"}: ${near.join(" · ")}` : Number(m.TotalStock ?? 0) === 0 ? "None in stock anywhere" : null]
    .filter(Boolean).join(" · ");
  const asOf = m.StockAsOf ? `Stock as of ${formatDateTime(m.StockAsOf)}` : "No stock sheet uploaded yet";
  return { price, stock, asOf, commission };
}

/** "Show commission" → the figure, until the next model. Hidden by default: the customer can see the screen. */
function Commission({ text, testId }) {
  const p = useTheme().tokens;
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [text]);
  if (!text) return null;
  return shown
    ? <span data-testid={`${testId}-commission`} style={{ color: p.text.primary }}>{text}</span>
    : (
      <button type="button" onClick={() => setShown(true)} data-testid={`${testId}-show-commission`}
        style={{ alignSelf: "flex-start", background: "none", border: 0, padding: 0, font: "inherit", fontSize: fs(12), color: p.primary.main, cursor: "pointer", textDecoration: "underline" }}>
        Show commission
      </button>
    );
}

/** The facts of one model, as a small block (under a field, or in the top bar's popover). */
export function ModelFacts({ model, "data-testid": testId = "model-facts" }) {
  const p = useTheme().tokens;
  if (!model?.ProductId || model.Price === undefined) return null;
  const { price, stock, asOf, commission } = modelLines(model);
  return (
    <div data-testid={testId} style={{ display: "flex", flexDirection: "column", gap: fs(2), fontSize: fs(13), color: p.text.secondary }}>
      <span style={{ color: p.text.primary, fontWeight: 600 }}>{price}</span>
      <Commission text={commission} testId={testId} />
      <span>{stock}</span>
      <span style={{ fontSize: fs(12), color: p.text.tertiary }}>{asOf}</span>
    </div>
  );
}

/** Debounced lookup. Two characters before the first request. */
export function useModelLookup(text, { top = 8, delay = 250 } = {}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), delay);
    return () => clearTimeout(t);
  }, [text, delay]);
  const query = useApiQuery({
    queryKey: ["model-lookup", q, top],
    endpoint: PRODUCT_ENDPOINTS.lookup,
    params: { Q: q, Top: top },
    enabled: q.length >= 2,
    showErrorMessage: false,
    retry: false,
    staleTime: 60 * 1000,
  });
  return { models: q.length >= 2 ? query.data?.models ?? [] : [], loading: query.isFetching, q };
}

export default function ModelLookup({
  value = null,
  onChange,
  label,
  placeholder = "Type a model number",
  size = "md",
  showFacts = true,
  "data-testid": testId = "model-lookup",
  ...rest
}) {
  const p = useTheme().tokens;
  const [text, setText] = useState("");
  const { models, loading, q } = useModelLookup(text);
  const options = models.map((m) => ({ ...m, value: m.ProductId, label: modelLabel(m) }));
  const current = value?.ProductId ? { ...value, value: value.ProductId, label: modelLabel(value) } : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: fs(6), width: "100%" }}>
      <Combobox
        label={label}
        placeholder={placeholder}
        size={size}
        value={current}
        options={current && !options.some((o) => o.value === current.value) ? [current, ...options] : options}
        loading={loading}
        filterOptions={(x) => x}
        onInputChange={(_, v, reason) => { if (reason !== "reset") setText(v); }}
        onChange={(o) => onChange?.(o ? (({ value: _v, label: _l, ...m }) => m)(o) : null)}
        noOptionsText={q.length >= 2 ? "No model matches" : "Type at least 2 characters"}
        renderOption={(props, o) => {
          const { key, ...li } = props;
          const { price, stock, asOf } = modelLines(o);
          return (
            <li key={key} {...li} data-testid={`model-option-${o.ProductId}`}>
              <div style={{ display: "flex", flexDirection: "column", gap: fs(2), padding: `${fs(2)} 0` }}>
                <span style={{ fontWeight: 600, color: p.text.primary }}>
                  {o.Code}
                  {o.Name && o.Name !== o.Code && <span style={{ fontWeight: 500, color: p.text.secondary }}>{` — ${o.Name}`}</span>}
                </span>
                {o.Price !== undefined && <span style={{ fontSize: fs(12), color: p.text.secondary }}>{price}</span>}
                {o.Price !== undefined && <span style={{ fontSize: fs(12), color: p.text.secondary }}>{stock}</span>}
                {o.Price !== undefined && <span style={{ fontSize: fs(11), color: p.text.tertiary }}>{asOf}</span>}
              </div>
            </li>
          );
        }}
        data-testid={testId}
        {...rest}
      />
      {showFacts && <ModelFacts model={value} data-testid={`${testId}-facts`} />}
    </div>
  );
}

/**
 * The top bar's "Price & stock": pick a model, read its facts in a popover.
 * `onLogWalkIn(model)` (176) adds "Log walk-in with this model" there.
 */
export function QuickModelLookup({ onLogWalkIn = null }) {
  const [anchor, setAnchor] = useState(null);
  const [picked, setPicked] = useState(null);
  return (
    <div ref={setAnchor} style={{ width: fs(260) }} data-testid="quick-model-lookup">
      <ModelLookup
        size="sm"
        showFacts={false}
        value={null}
        placeholder="Price & stock: model no."
        aria-label="Price and stock lookup"
        popupIcon={<Search size={14} />}
        onChange={(m) => setPicked(m)}
        data-testid="quick-model"
      />
      <Popover open={Boolean(picked && anchor)} anchorEl={anchor} onClose={() => setPicked(null)} data-testid="quick-model-popover">
        {picked && (
          <div style={{ padding: fs(12), maxWidth: fs(360), display: "flex", flexDirection: "column", gap: fs(6) }}>
            <strong style={{ fontSize: fs(14) }}>{modelLabel(picked)}</strong>
            <ModelFacts model={picked} data-testid="quick-model-facts" />
            {onLogWalkIn && (
              <Button size="sm" leftIcon={<Footprints size={14} />} onClick={() => { const m = picked; setPicked(null); onLogWalkIn(m); }} data-testid="quick-model-log-walkin">
                Log walk-in with this model
              </Button>
            )}
          </div>
        )}
      </Popover>
    </div>
  );
}
