// src/pages/Sales/WalkIns/WalkInModal.jsx — log (or fix) one walk-in (164).
// The quick form: mobile, name, PIN, showroom, the categories looked at, the
// model and brand, budget, then one of four outcomes. Bill fields only on
// Purchased; a follow-up date only on Follow-up booked. sp_SaveWalkIn is the
// only writer: it makes the lead (considering / followup) or the customer and
// bill (purchased) in the same transaction.
// 176: "What happened" comes right after the number and only that outcome's
// fields show; browsing asks for nothing more (name and PIN optional, hidden).
// The PIN shows the showroom's own until typed over; a model ticks its category.
// `model` (the top bar's Price & stock) opens the form with that model picked.
// Returning customer: once the mobile is ten digits, /walkins/returning names
// their last visit and open lead here; linking that lead stops a second lead.
// Purchased on a linked lead converts it first (convertLead), then saves.
// 177 "Bought" (fromLeadId): a follow-up that became a sale opens this form as
// Purchased on that lead — its mobile, name, PIN, model and showroom filled —
// so the same save records the bill, the customer, the commission and the Bills count.
// Server sentences show in the form, never only a snackbar.
import { useEffect, useMemo, useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { Ban, Check, Footprints, Link2, UserRound } from "lucide-react";

import { Button, Checkbox, Chip, Combobox, MobileInput, Modal, TextArea, TextInput } from "../../../components/ui";
import FormGrid, { FormGridSpan } from "../../../components/ui/FormGrid";
import ModelLookup from "../../../components/ui/ModelLookup";
import DueInputs from "../DueInputs";
import { useApiQuery } from "../../../hooks/useApiQuery";
import { useLookups } from "../../../hooks/useLookups";
import { useAssignableUsers } from "../../../hooks/useAssignableUsers";
import useAuthStore from "../../../stores/useAuthStore";
import { SALES_ENDPOINTS } from "../../../api/salesQueries";
import { QUOTATION_ENDPOINTS } from "../../../api/quotationQueries";
import { call } from "../../../api/callingQueries";
import { OUTCOMES, PIN_RE, PRODUCT_ENDPOINTS, WALKIN_ENDPOINTS, outcomeOf, refreshWalkIns, walkInWho } from "../../../api/shopQueries";
import { reportKey } from "../../../styles/tokens";
import { formatDateTime } from "../../../utils/format";

const fs = (px) => `calc(${px}rem / 15)`;
const ids = (json) => { try { const v = JSON.parse(json ?? "[]"); return Array.isArray(v) ? v.map(Number) : []; } catch { return []; } };
const numOrNull = (v) => (v === "" || v == null ? null : Number(v));

/** The showrooms the form may log at: active offices of Kind 'store' (the server re-checks write reach). */
export const storesOf = (branches = []) => branches
  .filter((b) => b.Kind === "store" && b.IsActive !== false && b.IsActive !== 0)
  .map((b) => ({ value: Number(b.Id), label: b.BranchName, ParentId: b.ParentId, Pincode: b.Pincode ?? null }));

/**
 * The showrooms the caller works with: sp_WalkInToday's per-showroom rows (fn_WalkInOffices,
 * the same offices sp_SaveWalkIn / sp_SaveFootfall check). A courtesy so a salesperson is not
 * offered 29 showrooms the server refuses; an empty or unloaded list hides nothing.
 */
export function useMyStores(branches) {
  const { data } = useApiQuery({ queryKey: ["walkins-today"], endpoint: WALKIN_ENDPOINTS.today, params: {}, showErrorMessage: false, retry: false, staleTime: 60 * 1000 });
  return useMemo(() => {
    const all = storesOf(branches);
    const mine = new Set((data?.stores ?? []).map((s) => Number(s.BranchId)));
    return mine.size ? all.filter((s) => mine.has(s.value)) : all;
  }, [branches, data]);
}

// A model's category, ticked with it (on top of any already ticked).
const withCategory = (catIds, m) => (m?.CategoryId && !catIds.includes(Number(m.CategoryId)) ? [...catIds, Number(m.CategoryId)] : catIds);

function initial(walkIn, homeStore, model) {
  const w = walkIn ?? {};
  if (!walkIn && model?.ProductId) {
    return { ...initial(null, homeStore), product: model, BrandId: model.BrandId ?? null, CategoryIds: withCategory([], model) };
  }
  return {
    BranchId: w.BranchId ?? homeStore ?? null,
    Mobile: w.Mobile ?? "",
    Name: w.Name ?? "",
    Pincode: w.Pincode ?? null,   // null = not typed: the showroom's PIN shows (176)
    CategoryIds: ids(w.CategoryIdsJson),
    product: w.ProductId ? { ProductId: w.ProductId, Code: w.ProductCode, Name: w.ProductName } : null,
    BrandId: w.BrandId ?? null,
    Budget: w.Budget == null ? "" : String(w.Budget),
    Outcome: w.Outcome ?? null,
    BillAmount: w.BillAmount == null ? "" : String(w.BillAmount),
    BillNo: w.BillNo ?? "",
    sold: w.SoldProductId ? { ProductId: w.SoldProductId, Code: w.SoldProductCode, Name: w.SoldProductName } : null,
    FollowDate: null,
    FollowTime: null,
    ServedBy: w.ServedBy ?? null,
    Note: w.Note ?? "",
    WaOptIn: Boolean(w.WaOptIn),
    LeadId: w.LeadId ?? null,
  };
}

function OutcomeChoices({ value, onChange, disabled }) {
  const p = useTheme().tokens;
  return (
    <Box role="radiogroup" aria-label="What happened" sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", md: "repeat(4, 1fr)" }, gap: 1 }}>
      {OUTCOMES.map((o) => {
        const on = value === o.value;
        const k = reportKey[o.key];
        return (
          <Box key={o.value} component="button" type="button" role="radio" aria-checked={on} disabled={disabled}
            onClick={() => onChange(o.value)} data-testid={`outcome-${o.value}`}
            sx={{
              textAlign: "left", p: `${fs(12)} ${fs(14)}`, borderRadius: fs(10), cursor: disabled ? "not-allowed" : "pointer",
              border: `${on ? 2 : 1}px solid ${on ? k.text : p.border.default}`, background: on ? k.bg : p.surface.card,
              color: on ? k.text : p.text.primary, font: "inherit",
            }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, fontWeight: 700, fontSize: fs(15) }}>
              {on && <Check size={15} />}{o.label}
            </Box>
            <Box sx={{ fontSize: fs(12), color: on ? k.text : p.text.secondary, mt: 0.25 }}>{o.hint}</Box>
          </Box>
        );
      })}
    </Box>
  );
}

function ReturningStrip({ r, linked, onLink, canLink }) {
  const p = useTheme().tokens;
  if (!r) return null;
  const last = r.Visits > 0
    ? `${r.Visits} earlier ${Number(r.Visits) === 1 ? "visit" : "visits"} · last ${formatDateTime(r.LastVisitAt)} at ${r.LastVisitBranchName ?? "—"}${r.LastOutcome ? ` (${outcomeOf(r.LastOutcome)?.label ?? r.LastOutcome})` : ""}${r.LastServedByName ? ` with ${r.LastServedByName}` : ""}`
    : null;
  return (
    <Box data-testid="returning-strip" sx={{ border: `1px solid ${p.info.border}`, background: p.info.subtle, borderRadius: fs(8), p: `${fs(10)} ${fs(12)}`, fontSize: fs(13), display: "flex", flexDirection: "column", gap: 0.5 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 700 }}><UserRound size={15} />Returning customer</Box>
      {last && <span>{last}</span>}
      {r.CustomerName && <span>{`Customer: ${r.CustomerName}`}</span>}
      {r.OpenLeadId && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <span>{`Open lead: ${r.OpenLeadName ?? ""}${r.OpenLeadStatus ? ` · ${r.OpenLeadStatus}` : ""}${r.OpenLeadOwnerName ? ` · with ${r.OpenLeadOwnerName}` : ""}`}</span>
          {canLink && (
            <Button size="sm" variant={linked ? "tonal" : "outlined"} leftIcon={linked ? <Check size={14} /> : <Link2 size={14} />} onClick={onLink} data-testid="link-lead">
              {linked ? "Linked to this lead" : "Link to this lead"}
            </Button>
          )}
        </Box>
      )}
      {!r.OpenLeadId && Number(r.OpenLeadHidden) === 1 && <span>Someone else at this showroom has an open lead for this number.</span>}
      {r.PhoneMark && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Chip size="sm" variant={r.PhoneMark === "dnc" ? "solid" : "tonal"} tone={r.PhoneMark === "dnc" ? "error" : "warning"} label={r.PhoneMark === "dnc" ? "Do not call" : "Call with caution"} />
          {r.PhoneMarkNote && <span>{r.PhoneMarkNote}</span>}
        </Box>
      )}
    </Box>
  );
}

// crypto.randomUUID needs a secure context; getRandomValues works on plain http too.
export const newClientKey = () => globalThis.crypto?.randomUUID?.()
  ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

/** 177: the walk-in fields a lead fills (Bought). The showroom only when it is one of the caller's stores. */
export function fromLead(lead, stores) {
  return {
    Mobile: lead.MobileNo ?? "",
    Name: lead.Name ?? "",
    Pincode: PIN_RE.test(lead.Pincode ?? "") ? lead.Pincode : null,   // 176: else the showroom's
    product: lead.ProductId ? { ProductId: lead.ProductId, Name: lead.ProductName } : null,
    Outcome: "purchased",
    LeadId: lead.Id,
    ...(stores.some((s) => s.value === Number(lead.BranchId)) ? { BranchId: Number(lead.BranchId) } : {}),
  };
}

export default function WalkInModal({ open, onClose, walkIn = null, fromLeadId = null, model = null }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const me = useAuthStore((s) => s.user?.UserId ?? s.UserId);
  const home = useAuthStore((s) => s.user?.BranchId ?? s.BranchId);
  const editing = Boolean(walkIn?.Id);

  const { data: branchData } = useApiQuery({ queryKey: ["branches"], endpoint: SALES_ENDPOINTS.users.fetchBranches, showErrorMessage: false });
  const allStores = useMemo(() => storesOf(branchData?.branches), [branchData]);
  const myStores = useMyStores(branchData?.branches);
  const stores = editing ? allStores : myStores;   // an edit shows its own showroom, fixed
  const homeStore = stores.find((s) => s.value === Number(home))?.value ?? (stores.length === 1 ? stores[0].value : null);
  const { lookups: categories } = useLookups("product_category", { showErrorMessage: false });
  const { lookups: brands } = useLookups("brand", { showErrorMessage: false });
  const brandOptions = brands.map((b) => ({ value: b.Id, label: b.Value }));
  const { users } = useAssignableUsers({ module: "leads" });

  const [f, setF] = useState(() => initial(walkIn, homeStore, model));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState(false);
  // 167 F2: one key per opened form, kept across retries, so a save whose answer was lost and is
  // tapped again returns the first walk-in instead of logging a second. Each open mounts a new form.
  const [clientKey] = useState(newClientKey);
  // The returning lead already converted by an earlier try of this form: a retry must not convert it again.
  const [converted, setConverted] = useState(null);
  const set = (k) => (v) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };

  // The branches arrive after the first render: fill the home showroom once they do.
  useEffect(() => { if (!f.BranchId && homeStore) setF((x) => ({ ...x, BranchId: homeStore })); }, [homeStore, f.BranchId]);

  // 177 Bought: the lead fills the form once it arrives; its number and link are then fixed.
  const { data: leadData } = useApiQuery({
    queryKey: ["lead-detail", Number(fromLeadId)], endpoint: SALES_ENDPOINTS.leads.fetchLeadDetail,
    params: { LeadId: fromLeadId }, enabled: Boolean(fromLeadId) && !editing, showErrorMessage: false,
  });
  const lead = fromLeadId ? leadData?.lead ?? null : null;
  const [filledFrom, setFilledFrom] = useState(null);
  if (lead && filledFrom !== lead.Id && (stores.length || branchData)) {
    setFilledFrom(lead.Id);
    setF((x) => ({ ...x, ...fromLead(lead, stores) }));
  }
  // The lead carries only the model's id and name: the price list fills in code, price, brand and
  // category, and the category is ticked (final pass: TV stayed unticked). Mirrors the phone.
  const { data: leadModels } = useApiQuery({
    queryKey: ["model-lookup", lead?.ProductName ?? "", 8], endpoint: PRODUCT_ENDPOINTS.lookup,
    params: { Q: lead?.ProductName, Top: 8 }, enabled: Boolean(lead?.ProductId && lead?.ProductName), showErrorMessage: false, retry: false,
  });
  const leadHit = lead ? leadModels?.models?.find((m) => Number(m.ProductId) === Number(lead.ProductId)) : null;
  if (leadHit && f.product && f.product !== leadHit && f.product.ProductId === leadHit.ProductId && f.product.Code == null)
    setF((x) => ({ ...x, product: leadHit, BrandId: leadHit.BrandId ?? x.BrandId, CategoryIds: withCategory(x.CategoryIds, leadHit) }));
  const pinned = Boolean(fromLeadId);

  const lookupReturning = !editing && !pinned && f.Mobile.length === 10 && Boolean(f.BranchId);
  const { data: retData } = useApiQuery({
    queryKey: ["walkin-returning", f.Mobile, f.BranchId], endpoint: WALKIN_ENDPOINTS.returning,
    params: { Mobile: f.Mobile, BranchId: f.BranchId }, enabled: lookupReturning, showErrorMessage: false, retry: false, staleTime: 0,
  });
  // The server answers a row for every number; only real history makes it a returning customer (same rule as the phone).
  const row = lookupReturning ? retData?.returning ?? null : null;
  const returning = row && (Number(row.Visits) > 0 || row.OpenLeadId || Number(row.OpenLeadHidden) === 1 || row.CustomerId || row.PhoneMark) ? row : null;
  // A returning customer's name and PIN fill an empty Name / PIN code once (LastName/LastPincode: 167).
  useEffect(() => {
    if (!returning) return;
    const known = returning.CustomerName ?? returning.OpenLeadName ?? returning.LastName;
    const pin = returning.LastPincode;
    setF((x) => ({ ...x, Name: x.Name || known || "", Pincode: x.Pincode || pin || x.Pincode }));
  }, [returning]);
  // A different number or showroom drops a link made for the old one.
  useEffect(() => { if (!editing && !pinned) setF((x) => (x.LeadId ? { ...x, LeadId: null } : x)); }, [f.Mobile, f.BranchId, editing, pinned]);

  const locked = editing && (Boolean(walkIn.LeadId) || walkIn.Outcome === "purchased");
  // A follow-up date makes the lead; an edit that turns browsing into a follow-up needs one too.
  const needsFollow = f.Outcome === "followup" && (!editing || walkIn.Outcome !== "followup");
  const staff = users.filter((u) => Number(u.BranchId) === Number(f.BranchId) && u.Id !== me);
  const staffOptions = [{ value: null, label: "Me" }, ...staff.map((u) => ({ value: u.Id, label: u.FullName }))];
  if (f.ServedBy && f.ServedBy !== me && !staffOptions.some((o) => o.value === f.ServedBy)) {
    staffOptions.push({ value: f.ServedBy, label: walkIn?.ServedByName ?? `#${f.ServedBy}` });
  }
  const toggleCategory = (id) => set("CategoryIds")(f.CategoryIds.includes(id) ? f.CategoryIds.filter((x) => x !== id) : [...f.CategoryIds, id]);
  const pickModel = (m) => setF((x) => ({ ...x, product: m, BrandId: m?.BrandId ?? x.BrandId, CategoryIds: withCategory(x.CategoryIds, m) }));
  // The PIN field shows the showroom's own until typed over (176); browsing sends only a typed one.
  const storePin = (allStores.find((s) => s.value === Number(f.BranchId))?.Pincode ?? "").trim();
  const pin = f.Pincode ?? storePin;
  const browsing = f.Outcome === "browsing";
  // An anonymous browser ("+1 browser") stays anonymous on an edit.
  const numberOptional = browsing && editing && !walkIn.Mobile;

  const validate = () => {
    const e = {};
    if (!f.BranchId) e.BranchId = "Pick a showroom";
    if (f.Mobile.length !== 10 && !(numberOptional && !f.Mobile)) e.Mobile = "Enter a 10-digit mobile number";
    // 176: browsing needs only the number; a PIN typed anyway must still be right.
    if (!browsing && !f.Name.trim()) e.Name = "Name is required";
    if (browsing ? f.Pincode && !PIN_RE.test(f.Pincode) : !PIN_RE.test(pin)) e.Pincode = "PIN code must be 6 digits";
    if (f.Budget !== "" && !(Number(f.Budget) >= 0)) e.Budget = "Budget cannot be negative";
    if (!f.Outcome) e.Outcome = "Pick what happened";
    if (f.Outcome === "purchased" && !(Number(f.BillAmount) > 0)) e.BillAmount = "Enter the bill amount";
    if (needsFollow && !f.FollowDate) e.FollowDate = "Pick when to follow up";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const save = async () => {
    if (!validate()) return;
    setBusy(true); setError("");
    const purchased = f.Outcome === "purchased";
    const linkLead = f.Outcome !== "browsing" ? f.LeadId : null;
    // Purchased on a returning customer's open lead: the lead is won first, then the walk-in points at it.
    if (!editing && purchased && linkLead && converted !== linkLead) {
      const c = await call(QUOTATION_ENDPOINTS.convertLead, { LeadId: linkLead, WonValue: Number(f.BillAmount), Remarks: "Bought at the showroom", QuotationId: null });
      if (!c.ok) { setBusy(false); return setError(c.message); }
      setConverted(linkLead);
    }
    const body = {
      Id: walkIn?.Id ?? 0,
      BranchId: f.BranchId,
      Mobile: f.Mobile || null,
      Name: f.Name.trim() || null,
      Pincode: browsing ? f.Pincode || null : pin,
      CategoryIds: f.CategoryIds,
      ProductId: f.product?.ProductId ?? null,
      BrandId: f.BrandId,
      Budget: numOrNull(f.Budget),
      Outcome: f.Outcome,
      SoldProductId: purchased ? f.sold?.ProductId ?? f.product?.ProductId ?? null : null,
      BillAmount: purchased ? Number(f.BillAmount) : null,
      BillNo: purchased ? f.BillNo.trim() || null : null,
      ServedBy: f.ServedBy,
      Note: f.Note.trim() || null,
      WaOptIn: f.WaOptIn,
      FollowUpAt: f.Outcome === "followup" && f.FollowDate ? `${f.FollowDate}T${f.FollowTime ?? "00:00"}` : null,
      LeadId: editing ? null : linkLead,
      ClientKey: editing ? null : clientKey,
    };
    const r = await call(WALKIN_ENDPOINTS.save, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    enqueueSnackbar(r.message || "Walk-in saved", { variant: "success" });
    refreshWalkIns(qc);
    if (linkLead) ["lead-detail", "leads", "followups"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    onClose?.();
  };

  const voidIt = async () => {
    setBusy(true); setError("");
    const r = await call(WALKIN_ENDPOINTS.save, { Id: walkIn.Id, Void: true });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    enqueueSnackbar(r.message || "Walk-in voided", { variant: "success" });
    refreshWalkIns(qc);
    onClose?.();
  };

  const label = (t) => <Box sx={{ fontSize: fs(13), fontWeight: 500, color: p.text.secondary, mb: 0.75 }}>{t}</Box>;

  return (
    <Modal open={open} onClose={() => !busy && onClose?.()} size="lg" dismissOnBackdrop={false} data-testid="walkin-modal">
      <Modal.Header title={editing ? "Edit walk-in" : pinned ? "Bought — log the sale" : "Log walk-in"}
        subtitle={editing ? `${walkInWho(walkIn).name} · ${formatDateTime(walkIn.VisitAt)}` : pinned ? "The bill, the customer and the commission are recorded, and the lead is won" : "Every customer who walks in, bought or not"}
        icon={<Footprints size={18} />} onClose={() => !busy && onClose?.()} />
      <Modal.Body>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <FormGrid>
            <MobileInput label="Mobile" required={!numberOptional} value={f.Mobile} onChange={set("Mobile")} error={errors.Mobile} disabled={pinned} data-testid="walkin-mobile" />
            <Combobox label="Showroom" required options={stores} value={stores.find((s) => s.value === f.BranchId) ?? null}
              onChange={(o) => set("BranchId")(o?.value ?? null)} error={errors.BranchId} disabled={editing} data-testid="walkin-store" />
            {pinned && (
              <FormGridSpan>
                <Box data-testid="bought-lead" sx={{ border: `1px solid ${p.info.border}`, background: p.info.subtle, borderRadius: fs(8), p: `${fs(10)} ${fs(12)}`, fontSize: fs(13), display: "flex", alignItems: "center", gap: 1 }}>
                  <Link2 size={15} />{lead ? `Lead: ${lead.Name}${lead.OwnerName ? ` · with ${lead.OwnerName}` : ""} — saving marks it won` : "Loading the lead…"}
                </Box>
              </FormGridSpan>
            )}
            {returning && (
              <FormGridSpan>
                <ReturningStrip r={returning} linked={Boolean(f.LeadId)} canLink={f.Outcome !== "browsing"}
                  onLink={() => set("LeadId")(f.LeadId ? null : returning.OpenLeadId)} />
              </FormGridSpan>
            )}
            <FormGridSpan>
              {label("What happened *")}
              <OutcomeChoices value={f.Outcome} onChange={set("Outcome")} disabled={locked} />
              {errors.Outcome && <Box role="alert" sx={{ color: p.error.main, fontSize: fs(12), mt: 0.5 }}>{errors.Outcome}</Box>}
              {locked && <Box sx={{ color: p.text.tertiary, fontSize: fs(12), mt: 0.5 }}>This walk-in already made a lead or a bill — void it and log it again to change what happened.</Box>}
            </FormGridSpan>
            {f.Outcome && !browsing && (
              <>
                <TextInput label="Name" required value={f.Name} onChange={(e) => set("Name")(e.target.value)} error={errors.Name} data-testid="walkin-name" />
                <TextInput label="PIN code" required inputMode="numeric" value={pin} error={errors.Pincode}
                  hint={f.Pincode == null && storePin ? "The showroom's PIN; type the customer's if different" : undefined}
                  onChange={(e) => set("Pincode")(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="walkin-pin" />
              </>
            )}
            {f.Outcome && (
              <FormGridSpan>
                {label("Looking for")}
                <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }} data-testid="walkin-categories">
                  {categories.map((c) => {
                    const on = f.CategoryIds.includes(c.Id);
                    return <Chip key={c.Id} label={c.Value} variant={on ? "solid" : "outlined"} tone={on ? "primary" : "default"} onClick={() => toggleCategory(c.Id)} data-testid={`cat-${c.Id}`} />;
                  })}
                  {!categories.length && <span style={{ fontSize: fs(13), color: p.text.tertiary }}>No product categories yet (Settings › Lookups).</span>}
                </Box>
              </FormGridSpan>
            )}
            {f.Outcome && !browsing && (
              <>
                <ModelLookup label="Model looked at" value={f.product} onChange={pickModel} data-testid="walkin-model" />
                <Combobox label="Brand" options={brandOptions} value={brandOptions.find((b) => b.value === f.BrandId) ?? null}
                  onChange={(o) => set("BrandId")(o?.value ?? null)} data-testid="walkin-brand" />
              </>
            )}
            {f.Outcome === "purchased" && (
              <>
                <TextInput label="Bill amount" required inputMode="decimal" leftAdornment="₹" value={f.BillAmount} error={errors.BillAmount}
                  onChange={(e) => set("BillAmount")(e.target.value)} data-testid="walkin-bill" />
                <TextInput label="Bill no." value={f.BillNo} onChange={(e) => set("BillNo")(e.target.value)} data-testid="walkin-billno" />
                <FormGridSpan>
                  <ModelLookup label="Model sold" placeholder="Same as the model looked at" value={f.sold} onChange={set("sold")} showFacts={false} data-testid="walkin-sold" />
                </FormGridSpan>
              </>
            )}
            {(f.Outcome === "considering" || f.Outcome === "followup") && (
              <TextInput label="Budget" inputMode="decimal" leftAdornment="₹" value={f.Budget} error={errors.Budget}
                onChange={(e) => set("Budget")(e.target.value)} data-testid="walkin-budget" />
            )}
            {needsFollow && (
              <>
                <DueInputs dateLabel="Follow up on" required date={f.FollowDate} time={f.FollowTime}
                  onDateChange={set("FollowDate")} onTimeChange={set("FollowTime")} dateTestId="walkin-followdate" timeTestId="walkin-followtime" />
                {errors.FollowDate && <FormGridSpan><Box role="alert" sx={{ color: p.error.main, fontSize: fs(12) }}>{errors.FollowDate}</Box></FormGridSpan>}
              </>
            )}
            {f.Outcome && (staff.length > 0 || (f.ServedBy && f.ServedBy !== me)) && (
              <Combobox label="Served by" options={staffOptions} disableClearable value={staffOptions.find((o) => o.value === f.ServedBy) ?? staffOptions[0]}
                onChange={(o) => set("ServedBy")(o?.value ?? null)} data-testid="walkin-servedby" />
            )}
            {f.Outcome && (
              <FormGridSpan>
                <TextArea label="Note" rows={2} value={f.Note} onChange={(e) => set("Note")(e.target.value)} data-testid="walkin-note" />
              </FormGridSpan>
            )}
            {f.Outcome && (
              <FormGridSpan>
                <Checkbox label="OK to message on WhatsApp" checked={f.WaOptIn} onChange={(e) => set("WaOptIn")(e.target.checked)} data-testid="walkin-wa" />
              </FormGridSpan>
            )}
          </FormGrid>
          {error && (
            <Box role="alert" data-testid="walkin-error" sx={{ background: p.error.subtle, border: `1px solid ${p.error.border}`, borderRadius: fs(8), p: `${fs(10)} ${fs(12)}`, fontSize: fs(13) }}>
              {error}
            </Box>
          )}
        </Box>
      </Modal.Body>
      <Modal.Footer>
        {editing && walkIn.CanEdit !== false && !confirmVoid && (
          <Button variant="ghost" leftIcon={<Ban size={14} />} onClick={() => setConfirmVoid(true)} disabled={busy} data-testid="walkin-void">Void</Button>
        )}
        {confirmVoid && (
          <>
            <span style={{ fontSize: fs(13), color: p.text.secondary }}>Void this walk-in? Its lead and customer stay.</span>
            <Button variant="destructive" onClick={voidIt} loading={busy} data-testid="walkin-void-confirm">Void it</Button>
          </>
        )}
        <Box sx={{ flex: 1 }} />
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={save} loading={busy} data-testid="walkin-save">{editing ? "Save" : "Log walk-in"}</Button>
      </Modal.Footer>
    </Modal>
  );
}
