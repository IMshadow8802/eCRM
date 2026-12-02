import { useEffect, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StackScreenProps } from "@react-navigation/stack";
import { Check, Lock, Repeat } from "lucide-react-native";

import { fetchLookups } from "../../api/configQueries";
import { apiErrorMessage } from "../../api/errors";
import { convertLead, fetchLeadDetail } from "../../api/leadQueries";
import { lookupModel } from "../../api/productQueries";
import { fetchAssignableUsers, fetchBranches } from "../../api/userQueries";
import { fetchReturning, fetchWalkInToday, saveWalkIn } from "../../api/walkInQueries";
import { MY_COMMISSIONS } from "../commission/commissionHelpers";
import { newClientKey } from "../../utils/clientKey";
import type { RootStackParamList } from "../../navigation/RootNavigator";
import useAuthStore from "../../stores/useAuthStore";
import { metrics, spacing } from "../../theme";
import type { ModelHit, WalkInOutcome } from "../../types/api";
import {
  Band, BandSheet, Button, Checkbox, ChoiceList, Chip, Dialog, EMPTY_WHEN, EmptyState, FieldLabel, FieldRow, HeaderButton,
  InfoNote, Input, MobileInput, Screen, Select, Text, WhenField, whenDue, useToast, type WhenValue,
} from "../../ui";
import { useAccess } from "../auth/useAccess";
import { ModelField } from "../catalog/ModelField";
import { asOptions } from "../support/ticketHelpers";
import { dueTitle } from "../sales/leadHelpers";
import { amount, OUTCOMES, outcomeOf, quickWhen, WALKIN_TODAY_QUERY } from "./walkInHelpers";

type Props = StackScreenProps<RootStackParamList, "WalkInForm">;

const lookup = (Kind: string) => ({ queryKey: ["lookups", Kind], queryFn: () => fetchLookups({ Kind }) });

/**
 * 176: "What happened" comes right after the number and only that outcome's
 * fields follow, with Save at the bottom too. Browsing needs only the number
 * (no name, no PIN; the one-tap "+1 browser" on Home covers no number). The
 * PIN shows the showroom's own until typed over; a model ticks its category;
 * Price & stock opens this form with `route.params.model` picked.
 * 177 Bought: `route.params.leadId` (a lead's status sheet or follow-up) opens it as
 * Purchased on that lead — its number, name, PIN, model and showroom filled — so the
 * save converts the lead (as for a returning customer) and records bill and commission.
 *
 * Log a walk-in (plan §3): the shop-floor screen. Every rule (store, mobile,
 * PIN, bill, follow-up day, who may be credited) is the server's; its sentence
 * is shown as it comes. Purchased against a returning customer's open lead
 * converts that lead first, then logs the walk-in on it (sql-contract §4.4).
 */
export default function WalkInFormScreen({ navigation, route }: Props) {
  const allowed = useAccess("leads").add;
  if (!allowed) {
    return (
      <Frame onClose={navigation.goBack}>
        <EmptyState module="leads" icon={Lock} title="You can't log walk-ins" message="Your role does not allow it. Ask an admin if you need it." />
      </Frame>
    );
  }
  return <WalkInForm navigation={navigation} initialModel={route.params?.model ?? null} boughtLeadId={route.params?.leadId ?? null} />;
}

/** A model's category, ticked with it. */
const withCategory = (cats: number[], m: ModelHit | null) => (m?.CategoryId && !cats.includes(m.CategoryId) ? [...cats, m.CategoryId] : cats);

function WalkInForm({ navigation, initialModel, boughtLeadId = null }: { navigation: Props["navigation"]; initialModel: ModelHit | null; boughtLeadId?: number | null }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const userId = useAuthStore((s) => s.UserId);
  const homeId = useAuthStore((s) => s.BranchId);

  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  // null = not typed: the showroom's PIN shows (176).
  const [pin, setPin] = useState<string | null>(null);
  const [storePick, setStorePick] = useState<number | null>(null);
  const [servedBy, setServedBy] = useState<number | null>(null);
  const [cats, setCats] = useState<number[]>(() => withCategory([], initialModel));
  const [model, setModelOnly] = useState<ModelHit | null>(initialModel);
  const setModel = (m: ModelHit | null) => {
    setModelOnly(m);
    setCats((c) => withCategory(c, m));
  };
  const [brandPick, setBrandPick] = useState<number | null | undefined>(undefined);
  const [budget, setBudget] = useState("");
  const [outcome, setOutcome] = useState<WalkInOutcome | null>(null);
  const [bill, setBill] = useState("");
  const [billNo, setBillNo] = useState("");
  const [sold, setSold] = useState<ModelHit | null>(null);
  const [when, setWhen] = useState<WhenValue>(EMPTY_WHEN);
  // A time the user picked themselves; until then a quick chip carries a sensible default.
  const [timeSet, setTimeSet] = useState(false);
  const [note, setNote] = useState("");
  const [waOptIn, setWaOptIn] = useState(false);
  const [useLead, setUseLead] = useState(true);
  // The returning lead already converted by an earlier try: a retry must not convert it twice.
  const [converted, setConverted] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 167 F2: one key for this form, kept across retries; a saved walk-in leaves the screen, so the next form is new.
  const [clientKey] = useState(newClientKey);
  // Set once the form may close (saved, or discarded): the listener lets it go, then the next effect leaves.
  const [exit, setExit] = useState<"back" | { type: string } | null>(null);

  const branches = useQuery({ queryKey: ["branches"], queryFn: fetchBranches });
  const categories = useQuery(lookup("product_category"));
  const brands = useQuery(lookup("brand"));
  const users = useQuery({ queryKey: ["users", "assignable", "leads"], queryFn: () => fetchAssignableUsers({ Module: "leads" }) });

  // The showrooms this person works with (sp_WalkInToday's rows, the offices the save checks); empty = no hint.
  const today = useQuery({ queryKey: WALKIN_TODAY_QUERY, queryFn: fetchWalkInToday });
  const stores = useMemo(() => {
    const all = (branches.data ?? []).filter((b) => b.Kind === "store" && b.IsActive !== false);
    const mine = new Set((today.data?.stores ?? []).map((s) => Number(s.BranchId)));
    return mine.size ? all.filter((b) => mine.has(b.Id)) : all;
  }, [branches.data, today.data]);
  const storeId = storePick ?? (stores.some((s) => s.Id === homeId) ? homeId : stores.length === 1 ? stores[0]!.Id : null);
  // "Served by": the people of this store the caller may hand a lead to (a manager's pick); empty = just me.
  const staff = (users.data ?? []).filter((u) => Number(u.BranchId) === storeId);
  const others = staff.some((u) => u.Id !== userId);
  const brandId = brandPick !== undefined ? brandPick : (model?.BrandId ?? null);
  const storePin = (stores.find((s) => s.Id === storeId)?.Pincode ?? "").trim();
  const pinShown = pin ?? storePin;
  const browsing = outcome === "browsing";

  // 177 Bought: the lead fills the form once (number, name, PIN, model, its showroom when it is one of mine).
  const boughtQuery = useQuery({
    queryKey: ["lead", boughtLeadId],
    queryFn: () => fetchLeadDetail({ LeadId: boughtLeadId as number }),
    enabled: boughtLeadId != null,
  });
  const boughtLead = boughtLeadId != null ? (boughtQuery.data?.lead ?? null) : null;
  const [seeded, setSeeded] = useState<number | null>(null);
  if (boughtLead && seeded !== boughtLead.Id && branches.data) {
    setSeeded(boughtLead.Id);
    setMobile((boughtLead.MobileNo ?? "").replace(/\D/g, "").slice(-10));
    setName(boughtLead.Name ?? "");
    if (/^[1-9]\d{5}$/.test(boughtLead.Pincode ?? "")) setPin(boughtLead.Pincode);
    if (stores.some((st) => st.Id === Number(boughtLead.BranchId))) setStorePick(Number(boughtLead.BranchId));
    if (boughtLead.ProductId && !model) setModel({ ProductId: boughtLead.ProductId, Code: null, Name: boughtLead.ProductName ?? "" } as ModelHit);
    setOutcome("purchased");
  }
  // The lead carries only the model's id and name: the price list fills in code, price,
  // stock here and category (device: the card said "0 here" and TV stayed unticked).
  const leadModel = useQuery({
    queryKey: ["models", "lead", boughtLead?.ProductId],
    queryFn: () => lookupModel(boughtLead?.ProductName as string, 8),
    enabled: !!boughtLead?.ProductId && !!boughtLead?.ProductName,
  });
  const leadHit = leadModel.data?.find((h) => h.ProductId === boughtLead?.ProductId);
  if (leadHit && model && model !== leadHit && model.ProductId === leadHit.ProductId && model.Code === null) setModel(leadHit);

  const returning = useQuery({
    queryKey: ["walkins", "returning", mobile, storeId],
    queryFn: () => fetchReturning({ Mobile: mobile, BranchId: storeId as number }),
    enabled: boughtLeadId == null && /^\d{10}$/.test(mobile) && storeId != null,
  });
  const back = returning.data;
  // A returning number fills an empty Name / PIN code with the known ones, as real (editable) values.
  const [seenBack, setSeenBack] = useState(back);
  if (back !== seenBack) {
    setSeenBack(back);
    const known = back ? (back.CustomerName ?? (back.OpenLeadHidden ? null : back.OpenLeadName) ?? back.LastName) : null;
    if (known && !name.trim()) setName(known);
    if (back?.LastPincode && !pin?.trim()) setPin(back.LastPincode);
  }
  const openLead = back?.OpenLeadId && !back.OpenLeadHidden ? back : null;
  const leadId = boughtLeadId != null
    ? (outcome && outcome !== "browsing" ? boughtLeadId : null)
    : openLead && useLead && outcome && outcome !== "browsing" ? openLead.OpenLeadId : null;

  const save = useMutation({
    mutationFn: async () => {
      const billAmount = amount(bill);
      if (leadId && outcome === "purchased" && converted !== leadId && billAmount != null && billAmount > 0) {
        const done = await convertLead({ LeadId: leadId, WonValue: billAmount });
        if (!done.success) throw new Error(done.message);
        setConverted(leadId);
      }
      const purchased = outcome === "purchased";
      return saveWalkIn({
        BranchId: storeId,
        Mobile: mobile || null,
        Name: name.trim() || null,
        // Browsing sends only a PIN someone typed (or the returning one), never the showroom's.
        Pincode: (browsing ? pin?.trim() : pinShown.trim()) || null,
        CategoryIds: cats,
        ProductId: model?.ProductId ?? null,
        BrandId: brandId,
        Budget: amount(budget),
        Outcome: outcome,
        SoldProductId: purchased ? (sold?.ProductId ?? null) : null,
        BillAmount: purchased ? billAmount : null,
        BillNo: purchased ? billNo.trim() || null : null,
        ServedBy: servedBy,
        Note: note.trim() || null,
        WaOptIn: waOptIn,
        FollowUpAt: outcome === "followup" ? whenDue(when) : null,
        LeadId: leadId,
        ClientKey: clientKey,
      });
    },
    onSuccess: (response) => {
      if (!response.success) {
        setError(response.message || "Could not save this walk-in.");
        toast.error(response.message || "Could not save this walk-in.");
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["walkins"] });
      // A sale earns commission: Home's "Commission this month" must move with it.
      void queryClient.invalidateQueries({ queryKey: MY_COMMISSIONS });
      // The lead it was logged on (Bought, a returning one, or a new one) is now won / has a follow-up:
      // its open detail screen must refresh too, not only the lists.
      const linked = response.data?.LeadId ?? leadId;
      if (linked) {
        void queryClient.invalidateQueries({ queryKey: ["lead", linked] });
        void queryClient.invalidateQueries({ queryKey: ["leads"] });
        void queryClient.invalidateQueries({ queryKey: ["followups"] });
      }
      toast.success(response.message || "Walk-in saved");
      setExit("back");
    },
    onError: (err) => {
      const message = apiErrorMessage(err, "Could not save this walk-in. Check your connection.");
      setError(message);
      toast.error(message);
    },
  });

  // Leaving with anything entered (X, hardware or gesture back) asks first; a save leaves freely.
  // The model Price & stock handed over (and its category) is not "entered".
  const dirty = !!(mobile || name.trim() || pin?.trim() || storePick != null || servedBy != null
    || cats.join() !== withCategory([], initialModel).join() || model !== initialModel || brandPick !== undefined
    || budget || outcome || bill || billNo || sold || when.chip || when.time || note.trim() || waOptIn);
  const [leaving, setLeaving] = useState<{ type: string } | null>(null);
  useEffect(
    () =>
      navigation.addListener("beforeRemove", (e) => {
        if (!dirty || exit) return;
        e.preventDefault();
        setLeaving(e.data.action);
      }),
    [navigation, dirty, exit],
  );
  useEffect(() => {
    if (exit === "back") navigation.goBack();
    else if (exit) navigation.dispatch(exit);
  }, [navigation, exit]);
  const discard = () => {
    setExit(leaving);
    setLeaving(null);
  };

  const onWhen = (v: WhenValue) => {
    if (v.time !== when.time) setTimeSet(true);
    if (v.chip !== when.chip && !timeSet && v.time === when.time) {
      setWhen(v.chip && v.chip !== "pick" ? { ...v, ...quickWhen(v.chip) } : { ...v, time: null });
      return;
    }
    setWhen(v);
  };

  const submit = () => {
    // The form always needs the number (an anonymous browser is Home's "+1 browser"); the server checks the rest.
    if (!mobile) {
      setError("Enter a 10-digit mobile number");
      return;
    }
    setError(null);
    save.mutate();
  };

  const storeOptions = stores.map((s) => ({ value: s.Id, label: s.BranchName }));
  const staffOptions = staff.map((u) => ({ value: u.Id, label: u.Id === userId ? `${u.FullName} (you)` : u.FullName }));
  const toggleCat = (id: number) => setCats((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <Frame onClose={navigation.goBack} onSave={submit} saving={save.isPending} title={boughtLeadId != null ? "Bought — log the sale" : undefined}>
      {boughtLeadId != null ? (
        <View style={styles.field} testID="bought-lead">
          <InfoNote icon={Repeat}>
            {boughtLead
              ? `Lead ${boughtLead.Name}${boughtLead.OwnerName ? ` · with ${boughtLead.OwnerName}` : ""} — saving marks it won with the bill`
              : "Loading the lead…"}
          </InfoNote>
        </View>
      ) : null}
      <Field>
        <MobileInput label="Mobile" required value={mobile} onChangeText={setMobile} placeholder="10-digit mobile number" editable={boughtLeadId == null} />
        <View style={styles.leadRow}>
          <Checkbox checked={waOptIn} onPress={() => setWaOptIn((v) => !v)} accessibilityLabel="OK to message on WhatsApp" />
          <Text variant="meta" style={styles.flex} onPress={() => setWaOptIn((v) => !v)}>OK to message on WhatsApp</Text>
        </View>
      </Field>
      {back && back.Visits + (back.OpenLeadId || back.OpenLeadHidden ? 1 : 0) + (back.CustomerId ? 1 : 0) + (back.PhoneMark ? 1 : 0) > 0 ? (
        <View style={styles.field} testID="returning-strip">
          <InfoNote icon={Repeat}>
            {[
              back.Visits ? `Visited ${back.Visits} ${back.Visits === 1 ? "time" : "times"}` : "Returning customer",
              back.LastVisitAt ? `last ${dueTitle(back.LastVisitAt)}${back.LastVisitBranchName ? ` at ${back.LastVisitBranchName}` : ""}` : null,
              back.LastOutcome ? outcomeOf(back.LastOutcome)?.label : null,
              back.CustomerName ? `customer: ${back.CustomerName}` : null,
              back.OpenLeadHidden ? "has an open lead with someone else" : null,
              back.PhoneMark ? `marked ${back.PhoneMark}${back.PhoneMarkNote ? ` (${back.PhoneMarkNote})` : ""}` : null,
            ].filter(Boolean).join(" · ")}
          </InfoNote>
          {openLead ? (
            <View style={styles.leadRow}>
              <Checkbox checked={useLead} onPress={() => setUseLead((v) => !v)} accessibilityLabel="Log against the open lead" />
              <Text variant="meta" style={styles.flex}>
                {`Log against open lead ${openLead.OpenLeadName ?? ""}${openLead.OpenLeadStatus ? ` (${openLead.OpenLeadStatus})` : ""}${openLead.OpenLeadOwnerName ? ` · ${openLead.OpenLeadOwnerName}` : ""}`}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
      <Field>
        <FieldLabel label="What happened" required />
        <ChoiceList
          value={outcome}
          onChange={setOutcome}
          choices={OUTCOMES.map((o) => ({ value: o.value, label: o.label, note: o.note, badge: { tone: o.tone, icon: o.icon } }))}
        />
      </Field>
      {outcome && !browsing ? (
        <Pair
          left={<Input label="Name" required value={name} onChangeText={setName} placeholder="Customer's name" />}
          right={<Input label="PIN code" required value={pinShown} onChangeText={setPin} placeholder="6 digits" keyboardType="number-pad" tabular />}
        />
      ) : null}
      {outcome && categories.data?.length ? (
        <Field>
          <FieldLabel label="Looking for" />
          <View style={styles.chips}>
            {categories.data.map((c) => {
              const on = cats.includes(c.Id);
              return (
                <Chip key={c.Id} size="lg" label={c.Value} tone={on ? "brand" : "slate"} icon={on ? Check : undefined} onPress={() => toggleCat(c.Id)} accessibilityLabel={`${c.Value}${on ? ", selected" : ""}`} />
              );
            })}
          </View>
        </Field>
      ) : null}
      {outcome && !browsing ? (
        <Field>
          <ModelField label="Model" picked={model} onPick={setModel} placeholder="Type a model number" />
        </Field>
      ) : null}
      {outcome === "considering" || outcome === "followup" ? (
        <Pair
          left={<Select label="Brand" value={brandId} options={asOptions(brands.data ?? [])} onChange={(v) => setBrandPick(v as number)} placeholder="Any" sheetTitle="Preferred brand" />}
          right={<Input label="Budget" prefix="₹" tabular value={budget} onChangeText={setBudget} placeholder="Their budget" keyboardType="number-pad" />}
        />
      ) : null}
      {outcome === "purchased" ? (
        <>
          <Pair
            left={<Input label="Bill amount" required prefix="₹" tabular value={bill} onChangeText={setBill} placeholder="Bill total" keyboardType="number-pad" />}
            right={<Input label="Bill no." value={billNo} onChangeText={setBillNo} placeholder="Optional" />}
          />
          <Field>
            <ModelField label="Product bought" picked={sold} onPick={setSold} placeholder={model ? `Same as ${model.Code ?? model.Name}` : "Type a model number"} />
          </Field>
        </>
      ) : null}
      {outcome === "followup" ? (
        <Field>
          <WhenField label="Follow up on" required value={when} onChange={onWhen} />
        </Field>
      ) : null}
      <Field>
        <Select label="Showroom" required value={storeId} options={storeOptions} onChange={(v) => setStorePick(v as number)} placeholder="Pick a showroom" sheetTitle="Which showroom?" />
      </Field>
      {others ? (
        <Field>
          <Select label="Served by" value={servedBy ?? userId} options={staffOptions} onChange={(v) => setServedBy(v as number)} placeholder="You" sheetTitle="Who served them?" />
        </Field>
      ) : null}
      {outcome ? (
        <Field>
          <Input label="Note" value={note} onChangeText={setNote} placeholder="Anything worth knowing" multiline numberOfLines={3} />
        </Field>
      ) : null}
      {/* The error sits by the bottom Save, where the thumb is (it once showed only at the top, scrolled away). */}
      {error ? <Text variant="label" color="dangerText" accessibilityRole="alert" style={styles.field}>{error}</Text> : null}
      <Button title={save.isPending ? "Saving…" : "Save walk-in"} onPress={submit} loading={save.isPending} disabled={save.isPending} fullWidth testID="walkin-save-bottom" />
      <Dialog
        visible={leaving != null}
        title="Discard this walk-in?"
        message="What you entered will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={discard}
        onCancel={() => setLeaving(null)}
      />
    </Frame>
  );
}

function Frame({ onClose, onSave, saving, title = "New walk-in", children }: { onClose: () => void; onSave?: () => void; saving?: boolean; title?: string; children: ReactNode }) {
  return (
    <Screen band>
      <Band
        variant="record"
        title={title}
        titleVariant="h2"
        onBack={onClose}
        backIcon="close"
        actions={onSave ? <HeaderButton label={saving ? "Saving…" : "Save"} onPress={onSave} disabled={saving} /> : null}
      />
      <BandSheet scroll contentBottom={spacing[10]}>{children}</BandSheet>
    </Screen>
  );
}

function Field({ children }: { children: ReactNode }) {
  return <View style={styles.field}>{children}</View>;
}

function Pair({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <View style={styles.field}>
      <FieldRow>
        <View style={styles.flex}>{left}</View>
        <View style={styles.flex}>{right}</View>
      </FieldRow>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  field: { marginBottom: metrics.fieldGap },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing[2] },
  leadRow: { flexDirection: "row", alignItems: "center", gap: spacing[2], marginTop: spacing[2] },
});
