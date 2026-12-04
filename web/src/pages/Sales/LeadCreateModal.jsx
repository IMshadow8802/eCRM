import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { enqueueSnackbar } from "notistack";
import { ChevronDown, ChevronUp, MapPin, Pencil, UserPlus, UserRound } from "lucide-react";
import { Link } from "react-router-dom";
import { useTheme } from "@mui/material/styles";
import dayjs from "dayjs";

import {
  Modal,
  Button,
  TextInput,
  TextArea,
  NumberInput,
  Combobox,
  MobileInput,
  AssigneePicker,
  Checkbox,
} from "../../components/ui";
import ModelLookup from "../../components/ui/ModelLookup";
import { SUPPORT_ENDPOINTS } from "../../api/supportQueries";
import { canAccessPath } from "../../utils/routeAccess";
import FormGrid from "../../components/ui/FormGrid";
import DynamicField from "../../components/DynamicField";
import Attachments from "../../components/Attachments";
import { useApiQuery } from "../../hooks/useApiQuery";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useLookups } from "../../hooks/useLookups";
import { SALES_ENDPOINTS } from "../../api/salesQueries";
import { apiClient } from "../../utils/axiosConfig";
import { PARTNER_ENDPOINTS } from "../../api/partnerQueries";
import DueInputs from "./DueInputs";
import { dueAt, floorDue, isPastDue } from "./followUpDue";
import { useAccess } from "../../hooks/useAccess";
import useAuthStore from "../../stores/useAuthStore";
import PinHint from "../../components/PinHint";
import { mobileSchema } from "../../utils/mobile";
import { useAssignableUsers } from "../../hooks/useAssignableUsers";

// Only the columns sp_SaveLead accepts. CompId/BranchId/UserId are injected
// server-side by leadController.save — never sent from here.
const schema = z.object({
  Name: z.string().trim().min(1, "Name is required"),
  Company: z.string().optional(),
  MobileNo: mobileSchema({ required: true }),
  AltMobile: mobileSchema({ label: "Alternate mobile" }),
  Email: z.union([z.string().email("Invalid email"), z.literal("")]).optional(),
  Address: z.string().optional(),
  City: z.string().optional(),
  State: z.string().optional(),
  Pincode: z.string().optional(),
  SourceId: z.number().nullable().optional(),
  ProductId: z.number().nullable().optional(),
  StatusId: z.number().nullable().optional(),
  OwnerId: z.number().nullable().optional(),
  EstValue: z.string().optional(),
  Remarks: z.string().optional(),
  FirstFollowupAt: z.string().optional(),
  FirstFollowupTime: z.string().optional(),
  PartnerId: z.number().nullable().optional(),
  // "none" = no commission; sent as null. Terms are a partners-view field.
  CommType: z.enum(["pct", "fixed", "none"]).optional(),
  CommValue: z.string().optional(),
}).superRefine((v, ctx) => {
  if (isPastDue(v.FirstFollowupAt, v.FirstFollowupTime))
    ctx.addIssue({ code: "custom", path: ["FirstFollowupTime"], message: "Pick a time from now on" });
  if (!v.PartnerId || !v.CommType || v.CommType === "none") return;
  const raw = (v.CommValue ?? "").trim();
  const n = Number(raw);
  if (raw === "" || Number.isNaN(n) || n < 0)
    ctx.addIssue({ code: "custom", path: ["CommValue"], message: "Enter the commission" });
  else if (v.CommType === "pct" && n > 100)
    ctx.addIssue({ code: "custom", path: ["CommValue"], message: "A percentage cannot be over 100" });
});

const COMM_TYPES = [
  { value: "pct", label: "Percent of deal value" },
  { value: "fixed", label: "Fixed amount" },
  { value: "none", label: "No commission" },
];

const today = () => dayjs().format("YYYY-MM-DD");

const EMPTY = {
  Name: "",
  Company: "",
  MobileNo: "",
  AltMobile: "",
  Email: "",
  Address: "",
  City: "",
  State: "",
  Pincode: "",
  SourceId: null,
  ProductId: null,
  StatusId: null,
  OwnerId: null,
  EstValue: "",
  Remarks: "",
  FirstFollowupAt: today(),
  FirstFollowupTime: "",
  PartnerId: null,
  CommType: "none",
  CommValue: "",
};

// Map a fetched lead row (sp_FetchLeads / sp_FetchLeadDetail shape) onto the
// form's value shape. Status/owner/first-follow-up are create-time only, so
// they stay blank here and are never sent on update.
const leadToForm = (lead) => ({
  Name: lead.Name ?? "",
  Company: lead.Company ?? "",
  MobileNo: lead.MobileNo ?? "",
  AltMobile: lead.AltMobile ?? "",
  Email: lead.Email ?? "",
  Address: lead.Address ?? "",
  City: lead.City ?? "",
  State: lead.State ?? "",
  Pincode: lead.Pincode ?? "",
  SourceId: lead.SourceId ?? null,
  ProductId: lead.ProductId ?? null,
  StatusId: null,
  OwnerId: null,
  EstValue: lead.EstValue == null ? "" : String(lead.EstValue),
  Remarks: lead.Remarks ?? "",
  FirstFollowupAt: "",
  FirstFollowupTime: "",
  PartnerId: lead.PartnerId ?? null,
  CommType: lead.CommType ?? "none",
  CommValue: lead.CommValue == null ? "" : String(lead.CommValue),
});

/**
 * 177: who this number already is, as the caller types it — the leads list and
 * the customers list (each reach-scoped by the server) searched on the number,
 * exact matches only. An open lead links to itself so a second record is not made.
 */
function useKnownNumber(mobile) {
  const opts = { showErrorMessage: false, retry: false, staleTime: 30 * 1000 };
  const { data: leadsData } = useApiQuery({ queryKey: ["known-number", "leads", mobile], endpoint: SALES_ENDPOINTS.leads.fetchLeads, params: { SearchTerm: mobile, PageSize: 5 }, ...opts });
  const { data: custData } = useApiQuery({ queryKey: ["known-number", "customers", mobile], endpoint: SUPPORT_ENDPOINTS.customers.fetchCustomers, params: { SearchTerm: mobile, PageSize: 5 }, ...opts });
  const same = (...nums) => nums.some((n) => String(n ?? "").replace(/\D/g, "").slice(-10) === mobile);
  return {
    leads: (leadsData?.leads ?? []).filter((l) => same(l.MobileNo, l.AltMobile)),
    customers: (custData?.customers ?? []).filter((c) => same(c.Mobile, c.AltMobile)),
  };
}

/** Mounted only for a full 10-digit number on the open phone-enquiry form, so nothing is fetched otherwise. */
function KnownNumber({ mobile, onOpen }) {
  const p = useTheme().tokens;
  const { leads, customers } = useKnownNumber(mobile);
  if (!leads.length && !customers.length) return null;
  return (
    <div data-testid="lead-known" style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: "calc(4rem / 15)", fontSize: "calc(13rem / 15)", padding: "calc(10rem / 15) calc(12rem / 15)", borderRadius: "calc(8rem / 15)", border: `1px solid ${p.info.border}`, background: p.info.subtle }}>
      <strong style={{ display: "flex", alignItems: "center", gap: "calc(6rem / 15)" }}><UserRound size={15} />This number is already known</strong>
      {leads.map((l) => (
        <span key={`l${l.Id}`}>
          {`Lead: ${l.Name}${l.StatusName ? ` · ${l.StatusName}` : ""}${l.OwnerName ? ` · with ${l.OwnerName}` : ""}${l.BranchName ? ` · ${l.BranchName}` : ""} — `}
          <Link to={`/sales/leads/${l.Id}`} onClick={onOpen} data-testid={`lead-known-open-${l.Id}`}>open it</Link>
        </span>
      ))}
      {customers.map((c) => <span key={`c${c.Id}`}>{`Customer: ${c.Name}${c.BranchName ? ` · ${c.BranchName}` : ""}`}</span>)}
    </div>
  );
}

/**
 * Creates or edits a lead via the config-engine sp_SaveLead (@Id=0 insert,
 * @Id>0 update). Pass a `lead` row to edit it. Core lead fields go through
 * RHF + Zod; per-company custom fields (Entity='lead') render via DynamicField
 * and ship in CustomJSON on create only — in edit mode CustomJSON is null so
 * the SP leaves stored custom values untouched (they're edited on LeadDetail).
 */
export default function LeadCreateModal({ open, onClose, onSaved, lead = null }) {
  const isEdit = Boolean(lead?.Id);
  const myId = useAuthStore((st) => st.user?.UserId ?? st.UserId);
  const {
    control,
    handleSubmit,
    setValue,
    getValues,
    reset,
    watch,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues: EMPTY });

  const partnerId = watch("PartnerId");
  const commType = watch("CommType");

  // 177: the phone-enquiry form — shop floor only (Walk-ins reachable), create only.
  // Source starts on Phone, the model search replaces the product list, the rare
  // fields wait under More, the call is logged on save, and the PIN hint can send
  // the lead to that showroom (one click; nothing is routed by itself).
  const shopFloor = canAccessPath(useAuthStore((st) => st.menuRights), "/sales/walk-ins");
  const quick = shopFloor && !isEdit;
  const [more, setMore] = useState(false);
  const [model, setModel] = useState(null);
  const [logCall, setLogCall] = useState(true);
  const [sendTo, setSendTo] = useState(null);
  // Same roster query as the Assign to picker (cached once). sp_SaveLead re-homes a lead to its
  // owner's office, so an owner from elsewhere would pull a sent lead back there: Send to clears
  // that owner (Undo puts them back) and Assign to lists only that showroom's people.
  const { users: roster } = useAssignableUsers({ module: "leads", enabled: Boolean(open) && quick });
  const send = (st) => {
    const ownerId = getValues("OwnerId");
    const owner = roster.find((u) => u.Id === ownerId);
    const away = owner && Number(owner.BranchId) !== Number(st.BranchId);
    setSendTo({ ...st, prevOwner: away ? ownerId : sendTo?.prevOwner });
    if (away) setValue("OwnerId", null);
  };
  const unsend = () => {
    if (sendTo?.prevOwner != null && !getValues("OwnerId")) setValue("OwnerId", sendTo.prevOwner);
    setSendTo(null);
  };
  const typedMobile = watch("MobileNo") ?? "";

  // Custom-field values keyed by FieldId — mirrors LeadDetail's local draft.
  const [custom, setCustom] = useState({});
  const canTerms = useAccess("partners").view;
  // The list row carries the partner but not its terms; the lead page carries
  // both. Terms we never saw are neither shown nor sent, so saving from the
  // list cannot wipe them. Picking another partner makes them known again.
  const [termsKnown, setTermsKnown] = useState(true);
  const attachmentsRef = useRef(null);

  const { lookups: sources } = useLookups("lead_source", {
    enabled: Boolean(open),
    showErrorMessage: false,
  });

  const { lookups: statuses } = useLookups("lead_status", {
    enabled: Boolean(open) && !isEdit,
    showErrorMessage: false,
  });

  const { data: partnersData } = useApiQuery({
    queryKey: ["partners", "picker"],
    endpoint: PARTNER_ENDPOINTS.fetchPartners,
    params: { Stats: false },
    enabled: Boolean(open),
    showErrorMessage: false,
  });
  const partners = partnersData?.partners ?? [];

  const { data: productsData } = useApiQuery({
    queryKey: ["products", "active"],
    endpoint: SALES_ENDPOINTS.products.fetchProducts,
    params: { PageSize: 200, IsActive: true },
    enabled: Boolean(open) && !quick,
    showErrorMessage: false,
  });
  const products = productsData?.products ?? [];

  const { data: defsData } = useApiQuery({
    queryKey: ["custom-field-defs", "lead"],
    endpoint: SALES_ENDPOINTS.config.fetchCustomFields,
    params: { Entity: "lead" },
    enabled: Boolean(open),
    showErrorMessage: false,
  });
  const fieldDefs = defsData?.customFields || [];

  const sourceOpts = useMemo(
    () => sources.map((s) => ({ value: s.Id, label: s.Value })),
    [sources]
  );
  const statusOpts = useMemo(
    () => statuses.map((s) => ({ value: s.Id, label: s.Value })),
    [statuses]
  );
  const partnerOpts = useMemo(() => {
    const opts = partners.map((p) => ({ value: p.Id, label: p.City ? `${p.Name} · ${p.City}` : p.Name }));
    // The picker lists active partners only; keep a deactivated one visible so it re-saves unchanged.
    if (lead?.PartnerId && partnersData && !opts.some((o) => o.value === lead.PartnerId))
      opts.push({ value: lead.PartnerId, label: `${lead.PartnerName ?? `Partner #${lead.PartnerId}`} (inactive)` });
    return opts;
  }, [partners, partnersData, lead?.PartnerId, lead?.PartnerName]);
  const productOpts = useMemo(
    () => products.map((p) => ({ value: p.Id, label: p.Name })),
    [products]
  );

  // Prefill from the lead being edited (or clear back to blank for create).
  useEffect(() => {
    if (!open) return;
    reset(lead?.Id ? leadToForm(lead) : EMPTY);
    setTermsKnown(!lead?.Id || lead.CommType !== undefined);
    setMore(false); setModel(null); setLogCall(true); setSendTo(null);
  }, [open, lead?.Id, reset]);

  // 177: a phone enquiry starts on the Phone source (Code 'phone', never a label).
  useEffect(() => {
    if (!open || !quick) return;
    const phone = sources.find((x) => x.Code === "phone");
    if (phone) setValue("SourceId", phone.Id);
  }, [open, quick, sources, setValue]);

  // New leads start in the first 'open' status unless the user picks another.
  useEffect(() => {
    if (!open || isEdit || statuses.length === 0) return;
    const first =
      [...statuses]
        .filter((s) => s.Code === "open")
        .sort((a, b) => a.SortOrder - b.SortOrder)[0] ?? statuses[0];
    setValue("StatusId", first.Id);
  }, [open, isEdit, statuses, setValue]);

  // Seed blank custom-field draft when defs load / modal opens. Key the effect
  // on a stable primitive (the def-id signature), NOT the defsData object —
  // its ref is unstable (fresh each fetch/render), which would otherwise
  // re-seed every render and spin an infinite render loop.
  const defsKey = fieldDefs.map((d) => d.Id).join(",");
  useEffect(() => {
    if (!open) return;
    const seeded = {};
    fieldDefs.forEach((def) => {
      seeded[def.Id] =
        def.Type === "checkbox" ? false : def.Type === "dropdown" ? null : "";
    });
    setCustom(seeded);
  }, [open, defsKey]);

  const saveMutation = useApiMutation({
    endpoint: SALES_ENDPOINTS.leads.saveLeads,
    // The server's sentence travels with the row, so a create can say who got
    // it ("Lead saved and assigned to Vivek") in the server's own words.
    mutationFn: async (body) => {
      const { data } = await apiClient.post(SALES_ENDPOINTS.leads.saveLeads, body);
      if (!data.success) throw new Error(data.message || "Operation failed");
      return { ...data.data, message: data.message };
    },
    successMessage: "Lead updated",
    showSuccessMessage: isEdit,
    invalidateQueries: [["leads"], ["sales-leads"], ["lead-detail"]],
  });

  // Choosing a partner offers their usual rule as the starting terms.
  const onPartnerPick = (opt, field) => {
    // Picking the partner the lead already has must not replace its agreed terms
    // with the partner's usual rule: put the lead's own terms back (when we know them).
    if (opt?.value && opt.value === lead?.PartnerId) {
      field.onChange(opt.value);
      if (lead.CommType !== undefined) {
        setValue("CommType", lead.CommType ?? "none");
        setValue("CommValue", lead.CommValue == null ? "" : String(lead.CommValue));
        setTermsKnown(true);
      } else setTermsKnown(false);   // list row: terms unknown, send none, server keeps them
      return;
    }
    field.onChange(opt?.value ?? null);
    setTermsKnown(true);
    const p = partners.find((x) => x.Id === opt?.value);
    setValue("CommType", p?.CommType ?? "none");
    setValue("CommValue", p?.CommValue == null ? "" : String(p.CommValue));
  };

  const handleClose = () => {
    reset(EMPTY);
    setCustom({});
    onClose?.();
  };

  const onSubmit = async (values) => {
    const customJson = fieldDefs.map((def) => ({
      fieldId: def.Id,
      type: def.Type,
      value: custom[def.Id],
    }));
    try {
      const saved = await saveMutation.mutateAsync({
        Id: lead?.Id ?? 0,
        Name: values.Name.trim(),
        Company: values.Company?.trim() || null,
        MobileNo: values.MobileNo.trim(),
        AltMobile: values.AltMobile?.trim() || null,
        Email: values.Email?.trim() || null,
        Address: values.Address?.trim() || null,
        City: values.City?.trim() || null,
        State: values.State?.trim() || null,
        Pincode: values.Pincode?.trim() || null,
        SourceId: values.SourceId ?? null,
        ProductId: values.ProductId ?? null,
        EstValue: values.EstValue === "" ? null : Number(values.EstValue),
        Remarks: values.Remarks?.trim() || null,
        // Assignment and status are create-time only; edits move them through
        // Reassign and the status dropdown, never through this form.
        ...(isEdit
          ? {}
          : {
              StatusId: values.StatusId ?? null,
              OwnerId: values.OwnerId ?? null,
              // A bare day on the floor would be due at midnight: it takes the floor's time (followUpDue.floorDue).
              FirstFollowupAt: values.FirstFollowupAt ? (quick ? floorDue : dueAt)(values.FirstFollowupAt, values.FirstFollowupTime) : null,
            }),
        // Always say who sent it (null clears). Terms only from a partners-view
        // user who can see them — the server ignores them from anyone else.
        PartnerId: values.PartnerId ?? null,
        ...(canTerms && termsKnown
          ? {
              CommType: values.PartnerId && values.CommType !== "none" ? values.CommType : null,
              CommValue: values.PartnerId && values.CommType !== "none" ? Number(values.CommValue) : null,
            }
          : {}),
        // Edit touches base fields only — null CustomJSON makes sp_SaveLead
        // skip the custom-value merge, so stored custom fields survive.
        CustomJSON: isEdit ? null : JSON.stringify(customJson),
        ...(quick ? { InboundCall: logCall, ...(sendTo ? { BranchId: sendTo.BranchId } : {}) } : {}),
      });
      if (!isEdit) enqueueSnackbar(saved?.message || "Lead saved", { variant: "success" });
      const newId = saved?.Id;
      if (!isEdit && newId && attachmentsRef.current?.stagedCount) {
        // Created onto someone else, the lead is theirs and the logger cannot
        // open it; the files still go up (139: the logger may upload for 15
        // minutes), so only a real failure is reported — with where to send them.
        const assignedAway = Boolean(values.OwnerId) && values.OwnerId !== myId;
        const { failed } = await attachmentsRef.current.uploadStaged(newId);
        if (failed)
          enqueueSnackbar(
            `${failed} file(s) failed to upload — ${assignedAway ? "send them to the person it is assigned to" : "add them from the record"}`,
            { variant: "warning" },
          );
      }
      reset(EMPTY);
      setCustom({});
      onSaved?.();
      onClose?.();
    } catch {
      // useApiMutation already surfaced an error toast.
    }
  };

  return (
    <Modal open={open} onClose={handleClose} size="xl" data-testid="lead-create-modal">
      <Modal.Header
        title={isEdit ? "Edit Lead" : "New Lead"}
        icon={isEdit ? <Pencil size={18} /> : <UserPlus size={18} />}
        onClose={handleClose}
      />
      <Modal.Body>
        <form
          id="lead-create-form"
          onSubmit={handleSubmit(onSubmit)}
          style={{ display: "flex", flexDirection: "column", gap: "calc(16rem / 15)" }}
        >
          <FormGrid>
            <Controller
              control={control}
              name="Name"
              render={({ field }) => (
                <TextInput
                  label="Name"
                  required
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.Name?.message}
                  data-testid="lead-name"
                />
              )}
            />
            <Controller
              control={control}
              name="MobileNo"
              render={({ field }) => (
                <MobileInput
                  label="Mobile"
                  required
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.MobileNo?.message}
                  data-testid="lead-mobile"
                />
              )}
            />
            {quick && open && /^\d{10}$/.test(typedMobile) && <KnownNumber mobile={typedMobile} onOpen={handleClose} />}
            {(!quick || more) && (
            <Controller
              control={control}
              name="AltMobile"
              render={({ field }) => (
                <MobileInput
                  label="Alternate mobile"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.AltMobile?.message}
                  data-testid="lead-alt-mobile"
                />
              )}
            />
            )}
            {(!quick || more) && (
            <Controller
              control={control}
              name="Email"
              render={({ field }) => (
                <TextInput
                  label="Email"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.Email?.message}
                  data-testid="lead-email"
                />
              )}
            />
            )}
            {(!quick || more) && (
            <Controller
              control={control}
              name="Company"
              render={({ field }) => (
                <TextInput
                  label="Company"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  data-testid="lead-company"
                />
              )}
            />
            )}
            {(!quick || more) && (
            <Controller
              control={control}
              name="Address"
              render={({ field }) => (
                <TextInput
                  label="Address"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  data-testid="lead-address"
                />
              )}
            />
            )}
            {(!quick || more) && (
            <Controller
              control={control}
              name="City"
              render={({ field }) => (
                <TextInput
                  label="City"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  data-testid="lead-city"
                />
              )}
            />
            )}
            {(!quick || more) && (
            <Controller
              control={control}
              name="State"
              render={({ field }) => (
                <TextInput
                  label="State"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  data-testid="lead-state"
                />
              )}
            />
            )}
            <Controller
              control={control}
              name="Pincode"
              render={({ field }) => (
                <div style={quick ? { gridColumn: "1 / -1" } : undefined}>
                  <TextInput
                    label="Pincode"
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    data-testid="lead-pincode"
                  />
                  {/* 169: a hint. 177: on a phone enquiry one click sends the lead to that showroom. */}
                  <PinHint pincode={field.value} testId="lead-pin-hint" onUse={quick ? send : undefined}
                    currentId={sendTo?.BranchId} useLabel={(st) => `Send to ${st.BranchName}`} />
                  {quick && sendTo && (
                    <div data-testid="lead-send-to" style={{ display: "flex", alignItems: "center", gap: "calc(6rem / 15)", fontSize: "calc(13rem / 15)", marginTop: "calc(4rem / 15)" }}>
                      <MapPin size={14} aria-hidden />
                      <span>Goes to <strong>{sendTo.BranchName}</strong>{watch("OwnerId") ? "" : " · unassigned there until its manager picks someone"}</span>
                      <Button variant="text" size="sm" onClick={unsend} data-testid="lead-send-to-undo">Undo</Button>
                    </div>
                  )}
                </div>
              )}
            />
            <Controller
              control={control}
              name="SourceId"
              render={({ field }) => (
                <Combobox
                  label="Source"
                  options={sourceOpts}
                  value={sourceOpts.find((o) => o.value === field.value) ?? null}
                  onChange={(opt) => field.onChange(opt?.value ?? null)}
                  placeholder="Pick a source"
                  data-testid="lead-source"
                />
              )}
            />
            {(!quick || more) && (
            <Controller
              control={control}
              name="PartnerId"
              render={({ field }) => (
                <Combobox
                  label="Partner"
                  options={partnerOpts}
                  value={partnerOpts.find((o) => o.value === field.value) ?? null}
                  onChange={(opt) => onPartnerPick(opt, field)}
                  placeholder="Sent by a partner?"
                  data-testid="lead-partner"
                />
              )}
            />
            )}
            {canTerms && partnerId && termsKnown && (!quick || more) && (
              <>
                <Controller
                  control={control}
                  name="CommType"
                  render={({ field }) => (
                    <Combobox
                      label="Commission"
                      options={COMM_TYPES}
                      value={COMM_TYPES.find((o) => o.value === field.value) ?? null}
                      onChange={(opt) => field.onChange(opt?.value ?? "none")}
                      data-testid="lead-comm-type"
                    />
                  )}
                />
                {commType !== "none" && (
                  <Controller
                    control={control}
                    name="CommValue"
                    render={({ field }) => (
                      <NumberInput
                        label={commType === "pct" ? "Commission %" : "Commission amount"}
                        value={field.value}
                        onChange={field.onChange}
                        error={errors.CommValue?.message}
                        min={0}
                        data-testid="lead-comm-value"
                      />
                    )}
                  />
                )}
              </>
            )}
            <Controller
              control={control}
              name="ProductId"
              render={({ field }) => quick ? (
                <ModelLookup label="Model" value={model} showFacts={false} data-testid="lead-model"
                  onChange={(m) => { setModel(m); field.onChange(m?.ProductId ?? null); }} />
              ) : (
                <Combobox
                  label="Product"
                  options={productOpts}
                  value={productOpts.find((o) => o.value === field.value) ?? null}
                  onChange={(opt) => field.onChange(opt?.value ?? null)}
                  placeholder="Interested in…"
                  data-testid="lead-product"
                />
              )}
            />
            <Controller
              control={control}
              name="EstValue"
              render={({ field }) => (
                <NumberInput
                  label="Estimated value"
                  value={field.value}
                  onChange={field.onChange}
                  data-testid="lead-est-value"
                />
              )}
            />
            {!isEdit && (
              <>
                <Controller
                  control={control}
                  name="StatusId"
                  render={({ field }) => (
                    <Combobox
                      label="Status"
                      options={statusOpts}
                      value={statusOpts.find((o) => o.value === field.value) ?? null}
                      onChange={(opt) => field.onChange(opt?.value ?? null)}
                      data-testid="lead-status"
                    />
                  )}
                />
                <Controller
                  control={control}
                  name="OwnerId"
                  render={({ field }) => (
                    <AssigneePicker
                      module="leads"
                      enabled={Boolean(open) && !isEdit}
                      label="Assign to"
                      allowUnassigned
                      branchId={sendTo?.BranchId ?? null}
                      value={field.value ?? null}
                      onChange={(id) => field.onChange(id)}
                      placeholder="Leave blank to assign later"
                      data-testid="lead-owner"
                    />
                  )}
                />
                <DueInputs
                  dateLabel="First follow-up"
                  date={watch("FirstFollowupAt")}
                  time={watch("FirstFollowupTime")}
                  onDateChange={(v) => setValue("FirstFollowupAt", v ?? "", { shouldValidate: true })}
                  onTimeChange={(v) => setValue("FirstFollowupTime", v, { shouldValidate: true })}
                  dateTestId="lead-followup-date"
                  timeTestId="lead-followup-time"
                />
              </>
            )}
          </FormGrid>

          {quick && (
            <div>
              <Button variant="text" size="sm" onClick={() => setMore((m) => !m)} data-testid="lead-more"
                leftIcon={more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}>
                {more ? "Fewer details" : "More details (alternate mobile, email, company, address, partner)"}
              </Button>
            </div>
          )}

          <Controller
            control={control}
            name="Remarks"
            render={({ field }) => (
              <TextArea
                label="Remarks"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                placeholder="Anything the next person should know"
                data-testid="lead-remarks"
              />
            )}
          />
          {quick && (
            <Checkbox label="Log this call (incoming) on the lead" checked={logCall} onChange={(e) => setLogCall(e.target.checked)} data-testid="lead-log-call" />
          )}

          {!isEdit && fieldDefs.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "calc(12rem / 15)" }}>
              <h3 style={{ margin: 0, fontSize: "calc(14rem / 15)", fontWeight: 700 }}>Custom fields</h3>
              <FormGrid>
                {fieldDefs.map((def) => (
                  <DynamicField
                    key={def.Id}
                    field={def}
                    value={custom[def.Id]}
                    onChange={(v) => setCustom((c) => ({ ...c, [def.Id]: v }))}
                  />
                ))}
              </FormGrid>
            </div>
          )}

          {/* Custom fields + attachments already live on the lead's detail
              page — the edit modal only handles the base fields. */}
          {!isEdit && (
            <div style={{ display: "flex", flexDirection: "column", gap: "calc(12rem / 15)" }}>
              <h3 style={{ margin: 0, fontSize: "calc(14rem / 15)", fontWeight: 700 }}>Attachments</h3>
              <Attachments ref={attachmentsRef} entity="lead" entityId={null} />
            </div>
          )}
        </form>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={handleClose} disabled={saveMutation.isPending}>
          Cancel
        </Button>
        <Button
          variant="primary"
          onClick={handleSubmit(onSubmit)}
          loading={saveMutation.isPending}
          data-testid="lead-create-submit"
        >
          {isEdit ? "Save Changes" : "Create Lead"}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
