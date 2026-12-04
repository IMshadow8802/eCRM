import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StackScreenProps } from "@react-navigation/stack";
import { Calendar, ChevronDown, ChevronUp, Lock, MapPin, UserRound } from "lucide-react-native";

import { fetchCustomFields } from "../../api/configQueries";
import { createLead, fetchLeadDetail, fetchLeads, fetchNearestStores, updateLead, type LeadBaseFields, type NearestStore } from "../../api/leadQueries";
import { fetchCustomers } from "../../api/customerQueries";
import { fetchBranches } from "../../api/userQueries";
import { ModelField } from "../catalog/ModelField";
import { quickWhen } from "../walkins/walkInHelpers";
import { apiErrorMessage } from "../../api/errors";
import { useAccess } from "../auth/useAccess";
import type { RootStackParamList } from "../../navigation/RootNavigator";
import useAuthStore from "../../stores/useAuthStore";
import type { ApiEnvelope, CustomFieldDef, Lead, ModelHit } from "../../types/api";
import { colors, metrics, spacing } from "../../theme";
import {
  Band,
  BandSheet,
  Button,
  Card,
  Checkbox,
  DateField,
  dueAt,
  DynamicField,
  EmptyState,
  ErrorCard,
  FieldHelp,
  FieldLabel,
  FieldRow,
  GroupHeader,
  HeaderButton,
  InfoNote,
  isPastDue,
  Input,
  MobileInput,
  Screen,
  SegmentedTabs,
  Select,
  SkeletonRows,
  Text,
  useLayout,
  useToast,
} from "../../ui";
import { asOptions, blankDraft, missingRequired, serialiseCustomFields } from "../support/ticketHelpers";
import {
  addDays,
  defaultStatus,
  dueTitle,
  FIRST_FOLLOWUPS,
  leadStatusBadge,
  localDay,
  type FirstFollowUp,
} from "./leadHelpers";
import { useLeadRefData } from "./useLeadRefData";

type Props = StackScreenProps<RootStackParamList, "LeadForm">;

/** The typed text of every base field; numbers stay strings until submit. */
type Draft = Record<
  "Name" | "MobileNo" | "AltMobile" | "Email" | "Company" | "Address" | "City" | "State" | "Pincode" | "EstValue" | "Remarks",
  string
>;

const EMPTY: Draft = {
  Name: "", MobileNo: "", AltMobile: "", Email: "", Company: "", Address: "", City: "", State: "", Pincode: "", EstValue: "", Remarks: "",
};

const draftOf = (lead: Lead): Draft => ({
  Name: lead.Name ?? "",
  MobileNo: lead.MobileNo ?? "",
  AltMobile: lead.AltMobile ?? "",
  Email: lead.Email ?? "",
  Company: lead.Company ?? "",
  Address: lead.Address ?? "",
  City: lead.City ?? "",
  State: lead.State ?? "",
  Pincode: lead.Pincode ?? "",
  EstValue: lead.EstValue == null ? "" : String(lead.EstValue),
  Remarks: lead.Remarks ?? "",
});

const orNull = (s: string) => s.trim() || null;

/** A validation message per field key ("Name", "MobileNo", "EstValue", "pick", "c{customFieldId}"). */
type FieldErrors = Partial<Record<string, string>>;

/** The day a first-follow-up choice books, or null (None, or Pick with no date yet). */
const firstDay = (choice: FirstFollowUp, picked: string | null, now = new Date()): string | null =>
  choice === "tomorrow" ? localDay(addDays(now, 1)) : choice === "3days" ? localDay(addDays(now, 3)) : choice === "pick" ? picked : null;

/**
 * The first follow-up's due on the phone-enquiry form: a bare day would be due at midnight
 * (overdue by morning), so it takes the walk-in chips' time (quickWhen: now rounded up to the
 * next half hour within 10:00-20:00; today after 20:00 becomes tomorrow at 11:00).
 */
export function floorDue(day: string, time: string | null, now = new Date()): string {
  if (time) return dueAt(day, time);
  const today = localDay(now);
  const q = quickWhen(day === today ? "today" : "tomorrow", now);
  return dueAt(day === today && q.chip === "tomorrow" ? localDay(addDays(now, 1)) : day, q.time);
}

/** The form's frame (E 16 / T4): the band holds Save; at the rail the fields sit in a centred 640 card. */
function Frame({
  title, onClose, onSave, saving, disabled, children,
}: {
  title: string;
  onClose: () => void;
  onSave?: () => void;
  saving?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  const layout = useLayout();
  const wide = layout.nav === "rail";
  const save = onSave ? (
    <HeaderButton label={saving ? "Saving…" : wide ? "Save lead" : "Save"} onPress={onSave} disabled={disabled || saving} />
  ) : null;
  return (
    <Screen band>
      <Band
        variant="record"
        title={title}
        titleVariant={wide ? "h1" : "h2"}
        onBack={onClose}
        backIcon="close"
        actions={
          <View style={styles.bandActions}>
            {wide ? <HeaderButton label="Cancel" variant="ghost" onPress={onClose} /> : null}
            {save}
          </View>
        }
      />
      <BandSheet scroll padded={!wide} style={wide ? styles.sheetWide : undefined} contentBottom={spacing[10]}>
        {wide ? (
          <View style={[styles.column, { maxWidth: layout.contentMaxWidth }]}>
            <Card padded={false} gap={0} style={styles.card}>{children}</Card>
          </View>
        ) : (
          children
        )}
      </BandSheet>
    </Screen>
  );
}

/**
 * Add or edit a lead (E 16; T4 at the rail). Status, owner, the first
 * follow-up and the custom fields are create-only: afterwards they move
 * through the status sheet, Reassign and the follow-up sheets, which keep
 * history (the edit sends CustomJSON null so stored values survive).
 */
export default function LeadFormScreen({ route, navigation }: Props) {
  const leadId = route.params?.leadId;
  const editing = leadId != null;
  const rights = useAccess("leads");
  const allowed = editing ? rights.edit : rights.add;

  const detailQuery = useQuery({
    queryKey: ["lead", leadId],
    queryFn: () => fetchLeadDetail({ LeadId: leadId as number }),
    enabled: editing && allowed,
  });
  const lead = detailQuery.data?.lead ?? null;
  const title = editing ? "Edit lead" : "New lead";

  // Courtesy only — the server refuses anyway; this just spares a form that cannot be saved.
  if (!allowed) {
    return (
      <Frame title={title} onClose={navigation.goBack}>
        <EmptyState
          module="leads"
          icon={Lock}
          title={editing ? "You can't edit leads" : "You can't add leads"}
          message="Your role does not allow it. Ask an admin if you need it."
        />
      </Frame>
    );
  }

  if (editing && !lead) {
    return (
      <Frame title={title} onClose={navigation.goBack}>
        {detailQuery.isError ? <ErrorCard onRetry={() => void detailQuery.refetch()} /> : <SkeletonRows rows={5} />}
      </Frame>
    );
  }

  // Keyed by record so the form seeds once from what was loaded — a refetch
  // underneath must not overwrite what is being typed.
  return <LeadForm key={lead?.Id ?? "new"} lead={lead} navigation={navigation} />;
}

function LeadForm({ lead, navigation }: { lead: Lead | null; navigation: Props["navigation"] }) {
  const editing = lead != null;
  const leadId = lead?.Id;
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.UserId);
  const homeBranchId = useAuthStore((s) => s.BranchId);
  const wide = useLayout().nav === "rail";

  const [draft, setDraft] = useState<Draft>(() => (lead ? draftOf(lead) : EMPTY));
  // `undefined` = not touched: a phone enquiry then starts on the Phone source (177).
  const [sourcePick, setSourceId] = useState<number | null | undefined>(lead ? (lead.SourceId ?? null) : undefined);
  const [productId, setProductId] = useState<number | null>(lead?.ProductId ?? null);
  // Create-only picks. `undefined` = not touched yet, so the default (first
  // open status; me as owner when I am assignable) is derived, not copied in.
  const [statusPick, setStatusPick] = useState<number | undefined>(undefined);
  const [ownerPick, setOwnerPick] = useState<number | null | undefined>(undefined);
  const [first, setFirst] = useState<FirstFollowUp>("tomorrow");
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [custom, setCustom] = useState<Record<number, string | boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [firstTime, setFirstTime] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const toast = useToast();

  const { statuses, sources, users, products, choicesState, retryChoices } = useLeadRefData();

  // 177: the phone-enquiry form — a new lead where the company has showrooms (the
  // Shell's walk-in gate). Source starts on Phone (Code 'phone'), the model search
  // replaces the product list, the rare fields wait under More, the incoming call is
  // logged on save, the number is checked as it is typed, and the PIN's nearest
  // showroom can take the lead with one tap (nothing is routed by itself).
  const branches = useQuery({ queryKey: ["branches"], queryFn: fetchBranches, enabled: !editing });
  const quick = !editing && (branches.data ?? []).some((b) => b.Kind === "store" && b.IsActive !== false);
  const [more, setMore] = useState(false);
  const [model, setModel] = useState<ModelHit | null>(null);
  const [logCall, setLogCall] = useState(true);
  const [sendTo, setSendTo] = useState<NearestStore | null>(null);
  const sourceId = sourcePick !== undefined ? sourcePick : quick ? (sources.find((x) => x.Code === "phone")?.Id ?? null) : null;
  const typed = draft.MobileNo.replace(/\D/g, "").slice(-10);
  const checkNumber = quick && typed.length === 10;
  const knownLeads = useQuery({ queryKey: ["known-number", "leads", typed], queryFn: () => fetchLeads({ SearchTerm: typed, PageSize: 5 }), enabled: checkNumber });
  const knownCustomers = useQuery({ queryKey: ["known-number", "customers", typed], queryFn: () => fetchCustomers({ SearchTerm: typed, PageSize: 5 }), enabled: checkNumber });
  const same = (...nums: (string | null | undefined)[]) => nums.some((n) => (n ?? "").replace(/\D/g, "").slice(-10) === typed);
  const known = checkNumber
    ? {
        leads: (knownLeads.data?.data?.leads ?? []).filter((l) => same(l.MobileNo, l.AltMobile)),
        customers: (knownCustomers.data ?? []).filter((c) => same(c.Mobile, c.AltMobile)),
      }
    : { leads: [], customers: [] };
  const pin = draft.Pincode.trim();
  const nearest = useQuery({ queryKey: ["routing-nearest", pin], queryFn: () => fetchNearestStores(pin), enabled: quick && /^[1-9]\d{5}$/.test(pin) });
  const stores = quick && /^[1-9]\d{5}$/.test(pin) ? (nearest.data ?? []) : [];
  // Create sends a status and an owner picked from these lists; edit sends neither.
  const choicesReady = editing || choicesState === "ready";

  const { data: fieldDefs = [] } = useQuery({
    queryKey: ["custom-fields", "lead"],
    queryFn: () => fetchCustomFields({ Entity: "lead" }),
    enabled: !editing,
  });

  // Won is never a starting status — convert writes it, with a value.
  const startable = useMemo(() => statuses.filter((s) => s.Code !== "converted"), [statuses]);
  const statusId = statusPick ?? defaultStatus(startable);
  const ownerId = ownerPick !== undefined ? ownerPick : users.some((u) => u.Id === userId) ? userId : null;
  const customDraft = { ...blankDraft(fieldDefs), ...custom };
  const followUpDay = firstDay(first, pickedDay);
  // On the floor a day with no time takes the floor's time (never midnight); elsewhere a day-only stays day-only.
  const due = followUpDay ? (quick ? floorDue : dueAt)(followUpDay, firstTime) : null;

  const set = (key: keyof Draft) => (text: string) => setDraft((d) => ({ ...d, [key]: text }));

  const userOptions = useMemo(
    () =>
      // Sent to a showroom: only its people can hold it there (sp_SaveLead re-homes a lead to its owner's office).
      users.filter((u) => !sendTo || Number(u.BranchId) === sendTo.BranchId).map((u) => ({
        value: u.Id,
        label: u.Id === userId ? `${u.FullName} (you)` : u.FullName,
        sublabel: u.AwayToday === true ? "Away today" : undefined,
        avatar: { name: u.FullName, uri: u.Avatar, userId: u.Id },
      })),
    [users, userId, sendTo],
  );
  // An owner from another office would pull the lead back there: sending it leaves it for the store's manager.
  const send = (st: NearestStore) => {
    setSendTo(st);
    const owner = users.find((u) => u.Id === ownerId);
    if (owner && Number(owner.BranchId) !== st.BranchId) setOwnerPick(null);
  };
  const unsend = () => {
    setSendTo(null);
    setOwnerPick(undefined);
  };
  const productOptions = useMemo(() => products.map((p) => ({ value: p.Id, label: p.Name })), [products]);
  const statusOptions = useMemo(
    () =>
      startable.map((s) => {
        const badge = leadStatusBadge(statuses, s.Code, s.Id);
        return { value: s.Id, label: s.Value, badge: { tone: badge.tone, icon: badge.icon }, chip: { tone: badge.chip ?? ("slate" as const), icon: badge.icon } };
      }),
    [startable, statuses],
  );

  const save = useMutation({
    mutationFn: (base: LeadBaseFields): Promise<ApiEnvelope<{ Id: number }>> =>
      editing
        ? updateLead({ ...base, Id: leadId as number })
        : createLead({
            ...base,
            StatusId: statusId,
            OwnerId: ownerId,
            FirstFollowupAt: due,
            CustomJSON: serialiseCustomFields(fieldDefs, customDraft),
            ...(quick ? { InboundCall: logCall, ...(sendTo ? { BranchId: sendTo.BranchId } : {}) } : {}),
          }),
    onSuccess: (response) => {
      if (!response.success) {
        setError(response.message || "Could not save this lead.");
        return;
      }
      const id = editing ? leadId : response.data?.Id;
      queryClient.invalidateQueries({ queryKey: ["leads"] });
      queryClient.invalidateQueries({ queryKey: ["lead", id] });
      // A first follow-up booked on create lands in the queue.
      queryClient.invalidateQueries({ queryKey: ["followups"] });
      // Assigned to someone else, the creator can no longer open it: back to
      // the list with the server's sentence instead of a bounce off the detail.
      const handedOver = !editing && ownerId != null && ownerId !== userId;
      if (handedOver) toast.success(response.message);
      if (!editing && id && !handedOver) navigation.replace("LeadDetail", { leadId: id });
      else navigation.goBack();
    },
    onError: (err) => setError(apiErrorMessage(err, "Could not save this lead. Check your connection.")),
  });

  const submit = () => {
    // Every failing field says so beside itself; a toast names the first, so a
    // Save tapped in the band never looks like nothing happened when the field
    // is scrolled out of view.
    const value = draft.EstValue.trim() ? Number(draft.EstValue.replace(/,/g, "")) : null;
    const errors: FieldErrors = {
      ...(!draft.Name.trim() && { Name: "The lead needs a name." }),
      ...(!draft.MobileNo.trim() && { MobileNo: "A mobile number is required." }),
      ...(value != null && (!Number.isFinite(value) || value < 0) && { EstValue: "Estimated value must be a number." }),
      ...(!editing && first === "pick" && !pickedDay && { pick: "Pick the day of the first follow-up." }),
      ...(!editing && followUpDay && isPastDue(dueAt(followUpDay, firstTime)) && { time: "Pick a time from now on" }),
      ...(!editing && Object.fromEntries(missingRequired(fieldDefs, customDraft).map((d) => [`c${d.Id}`, `${d.Label} is required.`]))),
    };
    setFieldErrors(errors);
    const firstError = Object.values(errors)[0];
    if (firstError) {
      toast.error(`Check the form — ${firstError}`);
      return;
    }
    setError(null);
    save.mutate({
      Name: draft.Name.trim(),
      MobileNo: draft.MobileNo.trim(),
      AltMobile: orNull(draft.AltMobile),
      Email: orNull(draft.Email),
      Company: orNull(draft.Company),
      Address: orNull(draft.Address),
      City: orNull(draft.City),
      State: orNull(draft.State),
      Pincode: orNull(draft.Pincode),
      SourceId: sourceId,
      ProductId: quick ? (model?.ProductId ?? null) : productId,
      EstValue: value,
      Remarks: orNull(draft.Remarks),
    });
  };

  // T4: the custom field beside Assign to carries an xs "Custom" chip on its label.
  const customField = (def: CustomFieldDef, tag?: string) => (
    <DynamicField
      key={def.Id}
      tag={tag}
      field={def}
      value={customDraft[def.Id] ?? ""}
      error={fieldErrors[`c${def.Id}`]}
      onChange={(next) => setCustom((c) => ({ ...c, [def.Id]: next }))}
    />
  );
  // T4 pairs Assign to with the first custom field; the rest go under More details.
  const [pairedField, ...moreFields] = !editing && wide ? fieldDefs : [undefined, ...(!editing ? fieldDefs : [])];

  const owner = (
    <Select
      label="Assign to"
      value={ownerId}
      options={userOptions}
      onChange={(v) => setOwnerPick(v as number)}
      placeholder="Nobody yet"
      sheetTitle="Who works this lead?"
    />
  );

  const pinBlock = (
    <Field>
      <Input label="Pincode" value={draft.Pincode} onChangeText={set("Pincode")} placeholder={quick ? "6-digit PIN" : "Optional"} keyboardType="number-pad" />
      {stores[0] && !sendTo ? (
        <View style={styles.pinRow} testID="pin-hint">
          <MapPin size={16} color={colors.textMuted} />
          <Text variant="meta" style={styles.flex}>
            {`Nearest showroom: ${stores[0].BranchName}${stores.length > 1 ? ` · also ${stores.slice(1).map((x) => x.BranchName).join(", ")}` : ""}`}
          </Text>
          {/* Already that showroom's own: the lead lands there anyway (final pass). */}
          {Number(homeBranchId) !== stores[0].BranchId ? (
            <Button title={`Send to ${stores[0].BranchName}`} size="sm" variant="secondary" onPress={() => send(stores[0]!)} />
          ) : null}
        </View>
      ) : null}
      {quick && sendTo ? (
        <View style={styles.pinRow} testID="send-to">
          <MapPin size={16} color={colors.primary} />
          <Text variant="meta" style={styles.flex}>{`Goes to ${sendTo.BranchName}${ownerId == null ? " · unassigned there until its manager picks someone" : ""}`}</Text>
          <Button title="Undo" size="sm" variant="ghost" onPress={unsend} />
        </View>
      ) : null}
    </Field>
  );

  return (
    <Frame title={editing ? "Edit lead" : "New lead"} onClose={navigation.goBack} onSave={submit} saving={save.isPending} disabled={!choicesReady}>
      {error ? <Text variant="label" color="dangerText" style={styles.error}>{error}</Text> : null}
      {!editing && choicesState === "failed" ? (
        <View style={[styles.field, styles.retry]}>
          <Text variant="label" color="dangerText" style={styles.flex}>Could not load the statuses or the team.</Text>
          <Button title="Try again" size="sm" variant="secondary" onPress={retryChoices} />
        </View>
      ) : null}

      <Field>
        <Input label="Name" required value={draft.Name} onChangeText={set("Name")} placeholder="Who is it" error={fieldErrors.Name} />
      </Field>
      <Pair
        left={<MobileInput label="Mobile" required value={draft.MobileNo} onChangeText={set("MobileNo")} placeholder="10-digit mobile number" error={fieldErrors.MobileNo} />}
        right={quick && !more ? null : <MobileInput label="Alternate mobile" value={draft.AltMobile} onChangeText={set("AltMobile")} placeholder="Optional" />}
      />
      {known.leads.length || known.customers.length ? (
        <View style={styles.field} testID="known-number">
          <InfoNote icon={UserRound}>
            {[
              "This number is already known",
              ...known.leads.map((l) => `lead ${l.Name}${l.StatusName ? ` (${l.StatusName})` : ""}${l.OwnerName ? ` with ${l.OwnerName}` : ""}`),
              ...known.customers.map((c) => `customer ${c.Name}${c.BranchName ? ` at ${c.BranchName}` : ""}`),
            ].join(" · ")}
          </InfoNote>
          {known.leads[0] ? (
            <Button title={`Open ${known.leads[0].Name}`} size="sm" variant="secondary" style={styles.pick}
              onPress={() => navigation.replace("LeadDetail", { leadId: known.leads[0]!.Id })} />
          ) : null}
        </View>
      ) : null}
      {quick && !more ? null : (
        <Field>
          <Input label="Company" value={draft.Company} onChangeText={set("Company")} placeholder="Optional" />
        </Field>
      )}
      <Pair
        left={
          <Select label="Source" value={sourceId} options={asOptions(sources)} onChange={(v) => setSourceId(v as number)} placeholder="Not recorded" sheetTitle="Where did it come from?" />
        }
        right={
          quick ? null : (
            <Select label="Product" value={productId} options={productOptions} onChange={(v) => setProductId(v as number)} placeholder="Not chosen" sheetTitle="Which product?" />
          )
        }
      />
      {quick ? (
        <Field>
          <ModelField label="Model" picked={model} onPick={setModel} placeholder="Type a model number" />
        </Field>
      ) : null}
      <Pair
        left={
          <Input label="Estimated value" prefix="₹" tabular value={draft.EstValue} onChangeText={set("EstValue")} placeholder="Amount in rupees" keyboardType="number-pad" error={fieldErrors.EstValue} />
        }
        right={
          editing ? null : (
            <Select label="Status" value={statusId} options={statusOptions} onChange={(v) => setStatusPick(v as number)} sheetTitle="Where does it stand?" />
          )
        }
      />
      {editing ? null : (
        <>
          {pairedField ? <Pair left={owner} right={customField(pairedField, "Custom")} /> : <Field>{owner}</Field>}
          <Field>
            <FieldLabel label="First follow-up" />
            <SegmentedTabs
              compact
              tone={wide ? "inSheet" : "card"}
              tall={wide}
              value={first}
              onChange={setFirst}
              options={FIRST_FOLLOWUPS.map((c) => ({ value: c.value, label: c.label, icon: c.value === "pick" ? Calendar : undefined }))}
            />
            {first === "pick" ? (
              <View style={styles.pick}>
                <DateField value={pickedDay} onChange={setPickedDay} placeholder="Choose a day" minimumDate={new Date()} error={fieldErrors.pick} />
              </View>
            ) : null}
            {first !== "none" ? (
              <View style={styles.pick}>
                <DateField mode="time" value={firstTime} day={followUpDay} onChange={setFirstTime} placeholder="Add a time (optional)" error={fieldErrors.time} />
              </View>
            ) : null}
            {due ? (
              <FieldHelp hint={`Call on ${dueTitle(due)}${wide ? " · reminder in your Follow-ups queue" : ""}`} />
            ) : null}
          </Field>
          {moreFields.length ? (
            <>
              <GroupHeader label="More details" rightChip={{ label: "Custom field", tone: "slate" }} />
              {moreFields.map((def) => def && <Field key={def.Id}>{customField(def)}</Field>)}
            </>
          ) : null}
        </>
      )}

      {quick ? pinBlock : null}
      {quick && !more ? null : (
        <>
          <Field>
            <Input label="Email" value={draft.Email} onChangeText={set("Email")} placeholder="Optional" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} />
          </Field>
          <Pair
            left={<Input label="City" value={draft.City} onChangeText={set("City")} placeholder="Optional" />}
            right={<Input label="State" value={draft.State} onChangeText={set("State")} placeholder="Optional" />}
          />
          {quick ? null : pinBlock}
          <Field>
            <Input label="Address" value={draft.Address} onChangeText={set("Address")} placeholder="Optional" multiline />
          </Field>
        </>
      )}
      {quick ? (
        <Field>
          <Button
            title={more ? "Fewer details" : "More details (alternate mobile, email, company, address)"}
            size="sm"
            variant="ghost"
            icon={more ? ChevronUp : ChevronDown}
            onPress={() => setMore((m) => !m)}
          />
        </Field>
      ) : null}
      <Field>
        <Input label="Remarks" value={draft.Remarks} onChangeText={set("Remarks")} placeholder="Anything worth knowing" multiline numberOfLines={3} />
      </Field>
      {quick ? (
        <View style={[styles.field, styles.pinRow]}>
          <Checkbox checked={logCall} onPress={() => setLogCall((v) => !v)} accessibilityLabel="Log this call (incoming) on the lead" />
          <Text variant="meta" style={styles.flex} onPress={() => setLogCall((v) => !v)}>Log this call (incoming) on the lead</Text>
        </View>
      ) : null}
    </Frame>
  );
}

function Field({ children }: { children: ReactNode }) {
  return <View style={styles.field}>{children}</View>;
}

/** Two fields on one row (E `.two`); a missing right one leaves its half empty. */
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
  bandActions: { flexDirection: "row", alignItems: "center", gap: spacing[2] },
  sheetWide: { paddingTop: spacing[6] },
  column: { width: "100%", alignSelf: "center" },
  card: { paddingTop: spacing[5], paddingHorizontal: spacing[5], paddingBottom: spacing[2] },
  error: { marginBottom: spacing[3] },
  retry: { flexDirection: "row", alignItems: "center", gap: spacing[3] },
  pick: { marginTop: spacing[2] },
  pinRow: { flexDirection: "row", alignItems: "center", gap: spacing[2], marginTop: spacing[2] },
});
