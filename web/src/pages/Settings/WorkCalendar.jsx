// src/pages/Settings/WorkCalendar.jsx
// Work calendar for presence + task TAT (spec 2026-10-07 section 5): shifts,
// holidays, and the company rules (grace, buffer, warning point, go-live, TAT
// targets). Times are IST. Save buttons show only to people who can edit settings.
import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { Pencil, Trash2 } from "lucide-react";
import { useSnackbar } from "notistack";
import { useQueryClient } from "@tanstack/react-query";

import PageHeader from "../../components/ui/PageHeader";
import Tabs from "../../components/ui/Tabs";
import Modal from "../../components/ui/Modal";
import Button from "../../components/ui/Button";
import TextInput from "../../components/ui/TextInput";
import DateField from "../../components/ui/DateField";
import Checkbox from "../../components/ui/Checkbox";
import Switch from "../../components/ui/Switch";
import Tooltip from "../../components/ui/Tooltip";
import HelpGuide from "../../components/HelpGuide";
import { HELP_GUIDES } from "../../data/helpGuides";
import ConfirmationDialog from "../../components/ConfirmationDialog";
import { FormSelect } from "../../components/Design/FormComponents";
import { useApiQuery } from "../../hooks/useApiQuery";
import { useConfirmation } from "../../hooks";
import { useAccess } from "../../hooks/useAccess";
import { SALES_ENDPOINTS } from "../../api/salesQueries";
import {
  WORK_ENDPOINTS,
  saveCompanySetting,
  saveWorkCalendar,
  deleteWorkCalendar,
  saveHoliday,
  deleteHoliday,
  saveTatPolicy,
} from "../../api/workQueries";
import { ReportTable } from "../Reports/ReportShell";
import Chip from "../../components/ui/Chip";
import shiftWarnings, { dayRange } from "./shiftWarnings";
import useAuthStore from "../../stores/useAuthStore";
import { canAccessPath } from "../../utils/routeAccess";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // shown Monday first
const DAY_GRID = "calc(100rem / 15) calc(70rem / 15) repeat(4, minmax(calc(90rem / 15), 1fr))";
const PRIORITIES = ["critical", "high", "medium", "low"];
const COL_HINT = {
  Day: "The day of the week.",
  Working: "Switch on if people on this shift work on this day.",
  Start: "When work starts. People who sign in after this (and the 'count as late after' minutes) are late.",
  End: "When work ends. Task time stops counting after this.",
  "Break start": "When the break begins. Break time does not count towards task time. Leave empty for no break.",
  "Break end": "When the break ends.",
};
const TABS = [
  { value: "shifts", label: "Shifts" },
  { value: "holidays", label: "Holidays" },
  { value: "rules", label: "Rules" },
];

// A DATE is "YYYY-MM-DD". A timestamp that carries a zone (Z / +hh:mm) is an instant, so read its IST day
// rather than slicing the UTC text, which is a day early for IST midnight.
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const dateOnly = (v) => {
  if (!v) return "";
  const s = String(v);
  return /T.*(Z|[+-]\d\d:?\d\d)$/.test(s) ? IST_DAY.format(new Date(s)) : s.slice(0, 10);
};
const msg = (e) => e.response?.data?.message || e.message || "Something went wrong";

const defaultDays = () =>
  DAY_NAMES.map((_, d) => ({
    d, on: d >= 1 && d <= 5, start: "09:30", end: "18:30", breakStart: "13:00", breakEnd: "14:00",
  }));

const seedDays = (saved) =>
  defaultDays().map((blank) => {
    const s = Array.isArray(saved) ? saved.find((x) => x.d === blank.d) : null;
    return s ? { ...blank, breakStart: "", breakEnd: "", ...s } : { ...blank, on: saved ? false : blank.on };
  });

// Runs one API call; toasts the outcome and refreshes the page data.
function useRunner() {
  const { enqueueSnackbar } = useSnackbar();
  const qc = useQueryClient();
  return async (call, done) => {
    try {
      const res = await call();
      if (!res.data?.success) throw new Error(res.data?.message || "Failed");
      enqueueSnackbar(done, { variant: "success" });
      qc.invalidateQueries({ queryKey: ["workSettings"] });
      return true;
    } catch (e) {
      enqueueSnackbar(msg(e), { variant: "error" });
      return false;
    }
  };
}

function ShiftEditor({ calendar, onClose }) {
  const run = useRunner();
  const [name, setName] = useState(calendar?.Name ?? "");
  const [isDefault, setIsDefault] = useState(Boolean(calendar?.IsDefault));
  const [days, setDays] = useState(() => seedDays(calendar?.DaysJson));
  const warnings = shiftWarnings(days);
  const patch = (d, change) => setDays((all) => all.map((x) => (x.d === d ? { ...x, ...change } : x)));

  const save = async () => {
    const DaysJson = days.map(({ d, on, start, end, breakStart, breakEnd }) => ({
      d, on, start, end, ...(breakStart && breakEnd ? { breakStart, breakEnd } : {}),
    }));
    const ok = await run(
      () => saveWorkCalendar({ Id: calendar?.Id ?? 0, Name: name, DaysJson, IsDefault: isDefault }),
      "Shift saved",
    );
    if (ok) onClose();
  };

  return (
    <Modal open onClose={onClose} size="xl">
      <Modal.Header title={calendar ? "Edit shift" : "New shift"} subtitle="All times are IST" onClose={onClose} />
      <Modal.Body>
        <Box sx={{ display: "grid", gap: 1.5 }}>
          <TextInput label="Shift name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. General" />
          <Checkbox label="Company default shift" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
          <Box sx={{ display: "grid", gridTemplateColumns: DAY_GRID, gap: 1, fontSize: "calc(12rem / 15)", fontWeight: 600 }} data-testid="shift-day-headers">
            {["Day", "Working", "Start", "End", "Break start", "Break end"].map((h) => (
              <Tooltip key={h} title={COL_HINT[h]}><span tabIndex={0} style={{ cursor: "help" }}>{h}</span></Tooltip>
            ))}
          </Box>
          {WEEK_ORDER.map((d) => {
            const x = days.find((r) => r.d === d);
            return (
              <Box key={d} sx={{ display: "grid", gridTemplateColumns: DAY_GRID, gap: 1, alignItems: "center" }}>
                <span>{DAY_NAMES[d]}</span>
                <Switch aria-label={`${DAY_NAMES[d]} working`} checked={x.on} onChange={(e) => patch(d, { on: e.target.checked })} />
                {[["start", "Start"], ["end", "End"], ["breakStart", "Break start"], ["breakEnd", "Break end"]].map(([k, l]) => (
                  <TextInput
                    key={k} type="time" size="sm" disabled={!x.on}
                    aria-label={`${DAY_NAMES[d]} ${l}`} value={x[k] ?? ""}
                    onChange={(e) => patch(d, { [k]: e.target.value })}
                  />
                ))}
              </Box>
            );
          })}
          {warnings.length > 0 && (
            <Box role="status" data-testid="shift-warnings" sx={{ fontSize: "calc(13rem / 15)" }}>
              {warnings.map((w) => <div key={w}>Warning: {w}</div>)}
            </Box>
          )}
        </Box>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={!name.trim()}>Save shift</Button>
      </Modal.Footer>
    </Modal>
  );
}

// "Mon–Sat 09:00–18:00 · break 13:00–14:00"; days with different hours become separate parts.
function hoursSummary(days) {
  const groups = new Map();
  for (const x of Array.isArray(days) ? days : []) {
    if (!x?.on) continue;
    const hasBreak = x.breakStart && x.breakEnd;
    const key = `${x.start}–${x.end}${hasBreak ? ` · break ${x.breakStart}–${x.breakEnd}` : ""}`;
    groups.set(key, [...(groups.get(key) ?? []), x.d]);
  }
  if (groups.size === 0) return "No working days";
  return [...groups].map(([hours, ds]) => `${dayRange(ds)} ${hours}`).join("; ");
}

function RowActions({ name, canEdit, onEdit, onDelete, deleteBlocked }) {
  if (!canEdit) return null;
  return (
    <span style={{ display: "inline-flex", gap: "calc(6rem / 15)" }}>
      <Button variant="outlined" size="sm" leftIcon={<Pencil size={14} />} aria-label={`Edit ${name}`} onClick={onEdit}>Edit</Button>
      <Tooltip title={deleteBlocked}>
        <span>
          <Button
            variant="outlined" size="sm" leftIcon={<Trash2 size={14} />} aria-label={`Delete ${name}`}
            disabled={Boolean(deleteBlocked)} onClick={onDelete}
          >
            Delete
          </Button>
        </span>
      </Tooltip>
    </span>
  );
}

function ShiftsTab({ calendars, canEdit, confirmation, run }) {
  const [editing, setEditing] = useState(undefined); // undefined closed, null new, row edit
  const blockedOf = (c) => (c.IsDefault ? "The default shift cannot be deleted" : c.UserCount > 0 ? `${c.UserCount} people use this shift` : "");
  const people = (c) => `${c.UserCount ?? 0} ${Number(c.UserCount) === 1 ? "person" : "people"}`;
  const columns = [
    { header: "Name", cell: (c) => <><strong>{c.Name}</strong>{c.IsDefault ? <> <Chip size="sm" tone="primary" label="Default" /></> : null}</> },
    { header: "Hours", cell: (c) => hoursSummary(c.DaysJson) },
    { header: "People", cell: people },
    ...(canEdit ? [{
      header: "Actions", key: "actions", align: "right",
      cell: (c) => (
        <RowActions
          name={c.Name} canEdit onEdit={() => setEditing(c)} deleteBlocked={blockedOf(c)}
          onDelete={() => confirmation.confirmDelete({
            title: "Delete shift", message: `Delete "${c.Name}"?`, confirmText: "Delete shift",
            onConfirm: () => run(() => deleteWorkCalendar({ Id: c.Id }), "Shift deleted"),
          })}
        />
      ),
    }] : []),
  ];
  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      {canEdit && <div><Button onClick={() => setEditing(null)}>New shift</Button></div>}
      <ReportTable testId="shifts-table" rows={calendars} columns={columns} rowKey={(c) => c.Id} />
      {editing !== undefined && <ShiftEditor calendar={editing} onClose={() => setEditing(undefined)} />}
    </Box>
  );
}

function HolidayEditor({ holiday, offices, onClose }) {
  const run = useRunner();
  const [date, setDate] = useState(dateOnly(holiday?.HolidayDate));
  const [name, setName] = useState(holiday?.Name ?? "");
  const [branch, setBranch] = useState(String(holiday?.BranchId ?? 0));
  const options = [{ value: "0", label: "All offices" }, ...offices.map((b) => ({ value: String(b.Id), label: b.BranchName }))];
  const save = async () => {
    const ok = await run(
      () => saveHoliday({ Id: holiday?.Id ?? 0, HolidayDate: date, Name: name, BranchId: Number(branch) || null }),
      "Holiday saved",
    );
    if (ok) onClose();
  };
  return (
    <Modal open onClose={onClose} size="sm">
      <Modal.Header title={holiday ? "Edit holiday" : "New holiday"} onClose={onClose} />
      <Modal.Body>
        <Box sx={{ display: "grid", gap: 1.5 }}>
          <DateField label="Holiday date" value={date} onChange={setDate} />
          <TextInput label="Holiday name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali" />
          <FormSelect label="Office" value={branch} onChange={(e) => setBranch(e.target.value)} options={options} placeholder="All offices" />
        </Box>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={!date || !name.trim()}>Save holiday</Button>
      </Modal.Footer>
    </Modal>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const holidayDate = (v) => {
  const [y, m, d] = dateOnly(v).split("-");
  return y && MONTHS[Number(m) - 1] ? `${d} ${MONTHS[Number(m) - 1]} ${y}` : "";
};

function HolidaysTab({ holidays, offices, canEdit, confirmation, run }) {
  const [editing, setEditing] = useState(undefined);
  const columns = [
    { header: "Date", cell: (h) => holidayDate(h.HolidayDate) },
    { header: "Name", cell: (h) => <strong>{h.Name}</strong> },
    { header: "Office", cell: (h) => h.BranchName || "All offices" },
    ...(canEdit ? [{
      header: "Actions", key: "actions", align: "right",
      cell: (h) => (
        <RowActions
          name={h.Name} canEdit onEdit={() => setEditing(h)}
          onDelete={() => confirmation.confirmDelete({
            title: "Delete holiday", message: `Delete "${h.Name}"?`, confirmText: "Delete holiday",
            onConfirm: () => run(() => deleteHoliday({ Id: h.Id }), "Holiday deleted"),
          })}
        />
      ),
    }] : []),
  ];
  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      {canEdit && <div><Button onClick={() => setEditing(null)}>New holiday</Button></div>}
      {holidays.length === 0 ? <p>No holidays yet.</p> : (
        <ReportTable testId="holidays-table" rows={holidays} columns={columns} rowKey={(h) => h.Id} />
      )}
      {editing !== undefined && <HolidayEditor holiday={editing} offices={offices} onClose={() => setEditing(undefined)} />}
    </Box>
  );
}

// Minutes of the day <-> "HH:mm" for a time input (calling hours, 149).
const pad2 = (n) => String(n).padStart(2, "0");
const hhmm = (min) => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
const minutesOf = (t) => {
  const m = /^(\d{2}):(\d{2})$/.exec(t ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const hoursOf = (minutes) => (minutes == null ? "" : String(Math.round((minutes / 60) * 100) / 100));

const COMMISSION_DUE_ON = [
  { value: "manual", label: "When we mark it" },
  { value: "convert", label: "As soon as the lead converts" },
];

function RulesTab({ settings, tatPolicy, canEdit, run }) {
  const s = settings ?? {};
  const [form, setForm] = useState({
    LateGraceMin: String(s.LateGraceMin ?? 10),
    SessionBufferMin: String(s.SessionBufferMin ?? 30),
    WarnPct: String(s.WarnPct ?? 80),
    NotifyNotSignedIn: Boolean(s.NotifyNotSignedIn),
    GoLiveDate: dateOnly(s.GoLiveDate),
    CommissionDueOn: s.CommissionDueOn || "manual",
    CallStart: hhmm(s.CallStartMin ?? 540),
    CallEnd: hhmm(s.CallEndMin ?? 1260),
    CallbackCap: String(s.CallbackCap ?? 20),
    // Nightly summary (165): NULL = off; minutes of the day otherwise.
    SummaryOn: s.SummaryAtMin != null,
    SummaryAt: hhmm(s.SummaryAtMin ?? 1290),
  });
  const [callError, setCallError] = useState("");
  const [summaryError, setSummaryError] = useState("");
  // The nightly summary is a shop-floor feature (165): only where the Walk-ins menu row exists; other backends lack the field.
  const shopFloor = canAccessPath(useAuthStore((st) => st.menuRights), "/sales/walk-ins");
  const [tat, setTat] = useState(() =>
    Object.fromEntries(PRIORITIES.map((p) => [p, hoursOf(tatPolicy.find((t) => t.Priority === p)?.Minutes)])),
  );
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const num = (label, k, hint) => (
    <TextInput label={label} hint={hint} type="number" value={form[k]} onChange={set(k)} disabled={!canEdit} />
  );

  const save = async () => {
    const CallStartMin = minutesOf(form.CallStart);
    const CallEndMin = minutesOf(form.CallEnd);
    if (CallStartMin == null || CallEndMin == null || CallStartMin >= CallEndMin) return setCallError("Calling hours must start before they end");
    setCallError("");
    const SummaryAtMin = !shopFloor ? undefined : form.SummaryOn ? minutesOf(form.SummaryAt) : -1; // -1 = off; undefined = not sent
    if (SummaryAtMin === null) return setSummaryError("Pick the time to send it");
    setSummaryError("");
    const ok = await run(
      () => saveCompanySetting({
        LateGraceMin: Number(form.LateGraceMin), SessionBufferMin: Number(form.SessionBufferMin),
        WarnPct: Number(form.WarnPct), NotifyNotSignedIn: form.NotifyNotSignedIn, GoLiveDate: form.GoLiveDate || null,
        CommissionDueOn: form.CommissionDueOn,
        CallStartMin, CallEndMin, CallbackCap: Number(form.CallbackCap),
        SummaryAtMin,
      }),
      "Rules saved",
    );
    if (!ok) return;
    const Items = PRIORITIES.filter((p) => tat[p] !== "").map((p) => ({ Priority: p, Minutes: Math.round(Number(tat[p]) * 60) }));
    await run(() => saveTatPolicy({ Items }), "Time allowed saved");
  };

  return (
    <Box sx={{ display: "grid", gap: 1.5, maxWidth: "calc(480rem / 15)" }}>
      {num("Count as late after (minutes)", "LateGraceMin", "Minutes after shift start someone can sign in without being marked late.")}
      {num("Stay signed in after shift ends (minutes)", "SessionBufferMin", "After the shift ends, people stay signed in this many minutes, then must sign in again.")}
      {num("Warn when this much time is used (%)", "WarnPct", "When this much of a task's allowed time is used up, the card turns amber and a warning is sent. For example 80.")}
      <Tooltip title="When on, a manager gets a notice if someone on their team has not signed in after the 'count as late after' time.">
        <div>
          <Switch
            label="Tell managers when someone has not signed in"
            checked={form.NotifyNotSignedIn} disabled={!canEdit}
            onChange={(e) => setForm((f) => ({ ...f, NotifyNotSignedIn: e.target.checked }))}
          />
        </div>
      </Tooltip>
      <DateField
        label="Start tracking from" hint="Nothing is recorded before this date. Empty = off."
        value={form.GoLiveDate} disabled={!canEdit} onChange={(v) => setForm((f) => ({ ...f, GoLiveDate: v }))}
      />
      <FormSelect
        label="Commission becomes payable" value={form.CommissionDueOn} disabled={!canEdit}
        onChange={(e) => setForm((f) => ({ ...f, CommissionDueOn: e.target.value || f.CommissionDueOn }))}
        options={COMMISSION_DUE_ON}
        helperText="When we mark it: commission stays Earned until someone marks it Ready to pay (for example after the customer pays). As soon as the lead converts: it is ready to pay straight away."
      />
      <h3>Calling lists</h3>
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
        <TextInput label="Calling hours from" type="time" value={form.CallStart} onChange={set("CallStart")} disabled={!canEdit} error={callError || undefined} />
        <TextInput label="Calling hours to" type="time" value={form.CallEnd} onChange={set("CallEnd")} disabled={!canEdit}
          hint="Contacts are handed out only between these times." />
      </Box>
      {num("Booked callbacks per caller", "CallbackCap", "The most callbacks one caller can have booked at a time.")}
      {shopFloor && (<>
      <h3>Daily summary</h3>
      <Switch
        label="Send admins the day's summary every evening"
        checked={form.SummaryOn} disabled={!canEdit}
        onChange={(e) => setForm((f) => ({ ...f, SummaryOn: e.target.checked }))}
        data-testid="summary-on"
      />
      {form.SummaryOn && (
        <TextInput label="Send it at" type="time" value={form.SummaryAt} onChange={set("SummaryAt")} disabled={!canEdit}
          error={summaryError || undefined} hint="Admins get it in the bell at this time; Reports › Daily summary shows any day." data-testid="summary-at" />
      )}
      </>)}
      <h3>Time allowed per task, by priority (working hours)</h3>
      {PRIORITIES.map((p) => (
        <TextInput
          key={p} label={`${p[0].toUpperCase()}${p.slice(1)} priority (hours)`} type="number" step="0.25"
          hint="Default time allowed for tasks of this priority, in working hours. Empty = no default."
          value={tat[p]} disabled={!canEdit} onChange={(e) => setTat((t) => ({ ...t, [p]: e.target.value }))}
        />
      ))}
      {canEdit && <div><Button onClick={save}>Save rules</Button></div>}
    </Box>
  );
}

export default function WorkCalendar() {
  const [tab, setTab] = useState("shifts");
  const canEdit = useAccess("settings").edit;
  const confirmation = useConfirmation();
  const run = useRunner();
  const { data } = useApiQuery({
    queryKey: ["workSettings"], endpoint: WORK_ENDPOINTS.fetchWorkSettings, params: {}, staleTime: 0,
  });
  const { data: branchData } = useApiQuery({
    queryKey: ["branches"], endpoint: SALES_ENDPOINTS.users.fetchBranches, params: {}, showErrorMessage: false,
  });
  const offices = (branchData?.branches ?? []).filter((b) => b.IsActive !== false && b.IsActive !== 0);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
      <PageHeader title="Work calendar" subtitle="Shifts, holidays and the rules behind presence and task deadlines. All times are IST." actions={<HelpGuide guide={HELP_GUIDES.workCalendar} />} />
      <Helmet><title>PRD Infotech | Work calendar</title></Helmet>
      <Box sx={{ mt: 1.5 }}><Tabs value={tab} onChange={setTab} items={TABS} data-testid="work-calendar-tabs" /></Box>
      <Box sx={{ mt: 2 }}>
        {!data ? null : tab === "shifts" ? (
          <ShiftsTab calendars={data.calendars ?? []} canEdit={canEdit} confirmation={confirmation} run={run} />
        ) : tab === "holidays" ? (
          <HolidaysTab holidays={data.holidays ?? []} offices={offices} canEdit={canEdit} confirmation={confirmation} run={run} />
        ) : (
          <RulesTab settings={data.settings} tatPolicy={data.tatPolicy ?? []} canEdit={canEdit} run={run} />
        )}
      </Box>
      <ConfirmationDialog
        open={confirmation.isOpen} onClose={confirmation.hideConfirmation} onConfirm={confirmation.handleConfirm}
        title={confirmation.confirmationState.title} message={confirmation.confirmationState.message}
        confirmText={confirmation.confirmationState.confirmText} cancelText={confirmation.confirmationState.cancelText}
        type={confirmation.confirmationState.type} icon={confirmation.confirmationState.icon}
        isLoading={confirmation.isLoading} maxWidth={confirmation.confirmationState.maxWidth}
      />
    </Box>
  );
}
