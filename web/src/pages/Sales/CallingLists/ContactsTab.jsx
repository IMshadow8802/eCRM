// src/pages/Sales/CallingLists/ContactsTab.jsx — the pool of one list (spec 13.3).
// Filters live in the address bar (?status=&caller=&result=&stale=1&missed=1&owner=) so the
// report's drill, the missed-callback notification and the Callers tab's Waiting retries
// (184: ?status=pool&owner=<caller>) land on the right rows.
// No export here, ever: bought data does not leave the CRM from this page.
import { useMemo, useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { MaterialReactTable } from "material-react-table";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, History, Hourglass, Pencil, RotateCcw, Trash2, Undo2, UserPlus, Users } from "lucide-react";

import { Button, Checkbox, Chip, Combobox, IconButton, MobileInput, Modal, TextInput } from "../../../components/ui";
import useServerTable from "../../../hooks/useServerTable";
import { CALLING_ENDPOINTS, CALL_RESULT, CLOSE_REASON, CONTACT_STATUS, call, refreshCalling } from "../../../api/callingQueries";
import { formatDateTime } from "../../../utils/format";
import GiveModal from "./GiveModal";
import ContactHistoryDrawer from "./ContactHistoryDrawer";
import EditContactModal from "./EditContactModal";
import Tip from "./Tip";
import { handOutBlock } from "./CallingLists";

const MAX_PICK = 500;
const opts = (all, map) => [{ value: "", label: all }, ...Object.entries(map).map(([value, v]) => ({ value, label: typeof v === "string" ? v : v.label }))];
const STATUS_OPTS = opts("All statuses", CONTACT_STATUS);
const RESULT_OPTS = opts("Any last result", CALL_RESULT);

/** A confirm dialog that runs `action` and keeps the server's refusal on screen. */
export function ActionDialog({ open, size = "sm", title, message, confirmText, confirmTip, action, onClose, onDone, children }) {
  const p = useTheme().tokens;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async () => {
    setBusy(true); setError("");
    const r = await action();
    setBusy(false);
    onDone?.();
    if (!r.ok) return setError(r.message);
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} size={size} data-testid="action-dialog">
      <Modal.Header title={title} onClose={onClose} />
      <Modal.Body>
        <Box sx={{ fontSize: "calc(14rem / 15)", color: p.text.secondary, lineHeight: 1.5 }}>{message}</Box>
        {children}
        {error && <Box role="alert" sx={{ mt: 1.5, color: p.error.main, fontSize: "calc(13rem / 15)" }} data-testid="action-error">{error}</Box>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Tip title={confirmTip}><Button onClick={run} loading={busy} data-testid="action-confirm">{confirmText}</Button></Tip>
      </Modal.Footer>
    </Modal>
  );
}

function AddContactModal({ list, onClose, onDone }) {
  const p = useTheme().tokens;
  const [v, setV] = useState({ Name: "", Mobile: "", AltMobile: "", Company: "", City: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: typeof e === "string" ? e : e.target.value }));
  const save = async () => {
    setBusy(true); setError("");
    const r = await call(CALLING_ENDPOINTS.addContact, { CallListId: list.Id, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim() || null])) });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone();
    onClose();
  };
  return (
    <Modal open onClose={onClose} size="md" data-testid="add-contact-modal">
      <Modal.Header title="Add a contact" subtitle={list.Name} icon={<UserPlus size={18} />} onClose={onClose} />
      <Modal.Body>
        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
          <TextInput label="Name" value={v.Name} onChange={set("Name")} data-testid="add-Name" />
          <MobileInput label="Mobile" required value={v.Mobile} onChange={set("Mobile")} data-testid="add-Mobile" />
          <MobileInput label="Alt mobile" value={v.AltMobile} onChange={set("AltMobile")} data-testid="add-AltMobile" />
          <TextInput label="Company" value={v.Company} onChange={set("Company")} data-testid="add-Company" />
          <TextInput label="City" value={v.City} onChange={set("City")} data-testid="add-City" />
        </Box>
        {error && <Box role="alert" sx={{ mt: 1.5, color: p.error.main, fontSize: "calc(13rem / 15)" }} data-testid="add-error">{error}</Box>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Tip title="Add this person to the list's pool. Numbers already in it, leads, customers and do-not-call are refused.">
          <Button onClick={save} disabled={!v.Mobile} loading={busy} data-testid="add-save">Add contact</Button>
        </Tip>
      </Modal.Footer>
    </Modal>
  );
}

export default function ContactsTab({ list, callers = [], canAdd = false }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [selection, setSelection] = useState({});
  const [dialog, setDialog] = useState(null);   // "give" | "recall" | "remove" | "recycle" | "add"
  const [drawer, setDrawer] = useState(null);
  const [editing, setEditing] = useState(null);  // contact row
  const [freeAll, setFreeAll] = useState(false);  // 184: pull back and free them for anyone

  const f = {
    status: params.get("status") ?? "", caller: Number(params.get("caller")) || null, result: params.get("result") ?? "",
    stale: params.get("stale") === "1", missed: params.get("missed") === "1", owner: Number(params.get("owner")) || null,
  };
  const ownerName = callers.find((c) => c.UserId === f.owner)?.FullName ?? "one caller";
  const setFilter = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, String(v)); else next.delete(k);
    setParams(next, { replace: true });
    setSelection({});
  };
  const callerOpts = useMemo(() => [{ value: null, label: "All callers" }, ...callers.map((c) => ({ value: c.UserId, label: c.FullName }))], [callers]);

  const columns = useMemo(() => [
    { accessorKey: "Name", header: "Name", enableSorting: false, Cell: ({ row: { original: c } }) => (
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, fontWeight: 600 }}>{c.Name || "—"}
        {c.PhoneMark && <Chip size="sm" variant="solid" tone={c.PhoneMark === "dnc" ? "error" : "warning"} label={c.PhoneMark === "dnc" ? "Do not call" : "Caution"} />}
      </Box>
    ) },
    { accessorKey: "Mobile", header: "Mobile", enableSorting: false },
    { accessorKey: "City", header: "City", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" },
    { accessorKey: "Status", header: "Status", enableSorting: false, Cell: ({ row: { original: c } }) => {
      const s = CONTACT_STATUS[c.Status] ?? CONTACT_STATUS.pool;
      return (
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
          <Chip size="sm" tone={s.tone} label={s.label} />
          {c.CloseReason && <Box component="span" sx={{ fontSize: "calc(12rem / 15)", color: p.text.tertiary }}>{CLOSE_REASON[c.CloseReason]}</Box>}
        </Box>
      );
    } },
    { accessorKey: "HeldByName", header: "With", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" },
    { accessorKey: "OwnerName", header: "Their number", enableSorting: false, Cell: ({ cell }) => cell.getValue() || "—" },
    { accessorKey: "Attempts", header: "Attempts", enableSorting: false },
    { accessorKey: "LastResult", header: "Last result", enableSorting: false, Cell: ({ cell }) => CALL_RESULT[cell.getValue()] ?? "—" },
    { accessorKey: "LastCalledAt", header: "Last called", enableSorting: false, Cell: ({ cell }) => formatDateTime(cell.getValue(), { empty: "—" }) },
    { accessorKey: "CallbackAt", header: "Callback at", enableSorting: false, Cell: ({ cell }) => formatDateTime(cell.getValue(), { empty: "—" }) },
  ], [p]);

  const { table, data } = useServerTable({
    columns, queryKey: "calling-contacts", endpoint: CALLING_ENDPOINTS.fetchContacts, dataKey: "contacts",
    extraParams: { CallListId: list.Id, Status: f.status || null, HeldBy: f.caller, OwnerId: f.owner, LastResult: f.result || null, Stale: f.stale, Missed: f.missed },
    getRowId: (r) => String(r.Id),
    enableRowSelection: true,
    onRowSelectionChange: setSelection,
    state: { rowSelection: selection },
    enableRowActions: true,
    displayColumnDefOptions: { "mrt-row-actions": { grow: false } },
    renderRowActions: ({ row: { original: c } }) => (
      <Box sx={{ display: "flex", gap: 0.5 }} onClick={(e) => e.stopPropagation()}>
        {c.Status !== "lead" && (
          <Tip title="Fix this contact's name, number or details">
            <IconButton size="sm" tone="primary" aria-label="Edit contact" onClick={() => setEditing(c)} data-testid={`edit-contact-${c.Id}`}><Pencil size={16} /></IconButton>
          </Tip>
        )}
        <Tip title="See every call made to this contact">
          <IconButton size="sm" tone="info" aria-label="Call history" onClick={() => setDrawer(c.Id)} data-testid={`history-${c.Id}`}><History size={16} /></IconButton>
        </Tip>
      </Box>
    ),
    muiTableBodyRowProps: ({ row }) => ({ hover: true, sx: { cursor: "pointer" }, onClick: () => setDrawer(row.original.Id) }),
  });

  const ids = Object.keys(selection).filter((k) => selection[k]).map(Number);
  const picked = data.filter((r) => selection[String(r.Id)]);
  const allCallbacks = picked.length > 0 && picked.length === ids.length && picked.every((r) => r.Status === "callback");
  const tooMany = ids.length > MAX_PICK;
  const refresh = () => refreshCalling(qc);
  const done = () => { setSelection({}); refresh(); };
  const state = (Action) => () => call(CALLING_ENDPOINTS.setState, { CallListId: list.Id, ContactIds: ids, Action });

  const quick = (key, Icon, label) => (
    <Button size="sm" variant={f[key] ? "secondary" : "tonal"} leftIcon={<Icon size={14} />} aria-pressed={f[key]} onClick={() => setFilter(key, f[key] ? "" : "1")} data-testid={`quick-${key}`}>{label}</Button>
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        <Box sx={{ width: "calc(170rem / 15)" }}>
          <Combobox size="sm" options={STATUS_OPTS} disableClearable value={STATUS_OPTS.find((o) => o.value === f.status)} onChange={(o) => setFilter("status", o?.value)} data-testid="contacts-status" />
        </Box>
        <Box sx={{ width: "calc(170rem / 15)" }}>
          <Combobox size="sm" options={callerOpts} disableClearable value={callerOpts.find((o) => o.value === f.caller) ?? callerOpts[0]} onChange={(o) => setFilter("caller", o?.value)} data-testid="contacts-caller" />
        </Box>
        <Box sx={{ width: "calc(170rem / 15)" }}>
          <Combobox size="sm" options={RESULT_OPTS} disableClearable value={RESULT_OPTS.find((o) => o.value === f.result)} onChange={(o) => setFilter("result", o?.value)} data-testid="contacts-result" />
        </Box>
        {quick("stale", Hourglass, "Held over 2 days")}
        {quick("missed", CalendarClock, "Missed callbacks")}
        {f.owner && <Chip size="sm" tone="primary" label={`${ownerName}'s numbers`} onDelete={() => setFilter("owner", "")} data-testid="owner-filter" />}
        <Box sx={{ flex: 1 }} />
        {canAdd && (
          <Tip title="Type in one contact by hand and put it in this list's pool.">
            <Button size="sm" variant="tonal" leftIcon={<UserPlus size={14} />} onClick={() => setDialog("add")} data-testid="add-contact-btn">Add contact</Button>
          </Tip>
        )}
      </Box>
      {ids.length > 0 && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, p: "calc(8rem / 15) calc(12rem / 15)", background: p.primary.subtle, borderRadius: "calc(8rem / 15)" }} data-testid="bulk-bar">
          <Box sx={{ fontWeight: 700, fontSize: "calc(13rem / 15)" }}>{`${ids.length} selected`}</Box>
          {tooMany && <Box sx={{ fontSize: "calc(13rem / 15)", color: p.error.main }}>Select 500 or fewer</Box>}
          <Box sx={{ flex: 1 }} />
          <Tip title={handOutBlock(list) ?? "Hand the selected contacts to one person now."}>
            <Button size="sm" leftIcon={<Users size={14} />} disabled={tooMany || Boolean(handOutBlock(list))} onClick={() => setDialog("give")} data-testid="bulk-give">Give to…</Button>
          </Tip>
          <Tip title="Take the selected contacts back from their callers into the pool.">
            <Button size="sm" variant="tonal" leftIcon={<Undo2 size={14} />} disabled={tooMany} onClick={() => { setFreeAll(false); setDialog("recall"); }} data-testid="bulk-recall">Pull back</Button>
          </Tip>
          <Tip title="Put closed contacts (no response, not interested) back in the pool to be called again.">
            <Button size="sm" variant="tonal" leftIcon={<RotateCcw size={14} />} disabled={tooMany} onClick={() => setDialog("recycle")} data-testid="bulk-recycle">Recycle</Button>
          </Tip>
          <Tip title="Close the selected contacts for good. They are never handed out again.">
            <Button size="sm" variant="tonal" leftIcon={<Trash2 size={14} />} disabled={tooMany} onClick={() => setDialog("remove")} data-testid="bulk-remove">Remove</Button>
          </Tip>
        </Box>
      )}
      <MaterialReactTable table={table} />

      {dialog === "give" && <GiveModal open list={list} contactIds={ids} moveCallbacks={allCallbacks} onClose={() => { setDialog(null); done(); }} onDone={refresh} />}
      {dialog === "recall" && (
        <ActionDialog open title={`Pull back ${ids.length} contacts?`} confirmText="Pull back" confirmTip="Send them back to the pool now." onClose={() => setDialog(null)} onDone={done}
          message="They go back to the pool. Booked callbacks are pulled back too. A number someone has called stays theirs and goes back to them only."
          action={() => call(CALLING_ENDPOINTS.recall, { CallListId: list.Id, ContactIds: ids, IncludeCallbacks: true, ...(freeAll ? { Mode: "release" } : {}) })}>
          <Box sx={{ mt: 1.5 }}>
            <Checkbox checked={freeAll} onChange={(e) => setFreeAll(e.target.checked)} label="Free them for anyone (they stop being their caller's numbers)" data-testid="recall-free" />
          </Box>
        </ActionDialog>
      )}
      {dialog === "recycle" && (
        <ActionDialog open title={`Recycle ${ids.length} contacts?`} confirmText="Recycle" confirmTip="Put them back in the pool with their tries reset." onClose={() => setDialog(null)} onDone={done}
          message="Closed as no response or not interested go back to the pool with their tries reset. This is logged." action={state("recycle")} />
      )}
      {dialog === "remove" && (
        <ActionDialog open title={`Remove ${ids.length} contacts?`} confirmText="Remove" confirmTip="Close them for good. Their calls stay in reports." onClose={() => setDialog(null)} onDone={done}
          message="They are closed as removed and never handed out again. Their calls stay in reports." action={state("remove")} />
      )}
      {dialog === "add" && <AddContactModal list={list} onClose={() => setDialog(null)} onDone={refresh} />}
      {editing && <EditContactModal contact={editing} onClose={() => setEditing(null)} onDone={refresh} />}
      <ContactHistoryDrawer contactId={drawer} onClose={() => setDrawer(null)} onEdit={setEditing} />
    </Box>
  );
}
