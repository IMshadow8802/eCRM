// src/pages/Sales/WalkIns/DoorCountModal.jsx — one showroom-day door count (164).
// sp_SaveFootfall upserts it; a null count removes the day's count, so footfall
// falls back to the walk-ins logged. Removing is its own button behind a confirm:
// an emptied field never removes (it once did, so a look-and-Save wiped the day).
// Today's count opens prefilled, as typed. Only a showroom manager (leads edit +
// wide reach) may — the server decides and its sentence shows here.
import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { DoorOpen, Trash2 } from "lucide-react";
import dayjs from "dayjs";

import { Button, Combobox, DateField, Modal, TextInput } from "../../../components/ui";
import ConfirmationDialog from "../../../components/ConfirmationDialog";
import { call } from "../../../api/callingQueries";
import { useApiQuery } from "../../../hooks";
import { WALKIN_ENDPOINTS, doorCountProblem, refreshWalkIns } from "../../../api/shopQueries";

export default function DoorCountModal({ open, onClose, stores = [], defaultStore = null }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [store, setStore] = useState(defaultStore);
  const [day, setDay] = useState(dayjs().format("YYYY-MM-DD"));
  const [count, setCount] = useState("");
  const [typed, setTyped] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // The caller's showrooms can arrive after the modal opens: take the default once it does.
  useEffect(() => { if (defaultStore) setStore((s) => s ?? defaultStore); }, [defaultStore]);

  // Today's row for the picked showroom (the same query as Home's Stores today). Other days have no prefill.
  const { data } = useApiQuery({ queryKey: ["walkins-today"], endpoint: WALKIN_ENDPOINTS.today, params: {}, showErrorMessage: false, retry: false, staleTime: 60 * 1000 });
  const isToday = day === dayjs().format("YYYY-MM-DD");
  const row = isToday ? (data?.stores ?? []).find((s) => Number(s.BranchId) === Number(store)) ?? null : null;
  const current = row ? (row.DoorEntered !== undefined ? row.DoorEntered : row.DoorCount) ?? null : null;
  // Fill the field with the count on file until the user types; a new showroom or day refills it.
  useEffect(() => { if (!typed) setCount(current != null ? String(current) : ""); }, [current, typed]);
  const pick = (fn) => (v) => { setTyped(false); fn(v); };

  const send = async (n) => {
    setBusy(true); setError("");
    const r = await call(WALKIN_ENDPOINTS.saveFootfall, { BranchId: store, Day: day, DoorCount: n });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    enqueueSnackbar(r.message || (n === null ? "Door count removed" : "Door count saved"), { variant: "success" });
    refreshWalkIns(qc);
    onClose?.();
  };

  const save = () => {
    if (!store) return setError("Pick a showroom");
    if (!day) return setError("Pick the day");
    if (count.trim() === "") return setError("Enter the door count");
    const n = Number(count);
    if (!(Number.isInteger(n) && n >= 0 && n <= 100000)) return setError("Door count must be 0 to 100000");
    const problem = row ? doorCountProblem(n, { walkIns: Number(row.WalkIns ?? 0), previous: current, lastWeek: row.PrevDoorCount }) : null;
    if (problem) return setError(problem);
    return send(n);
  };

  const storeName = stores.find((s) => s.value === store)?.label ?? "this showroom";
  // Remove only where there is something to remove: today's count on file, or any past day (its count is not loaded).
  const canRemove = Boolean(store && day) && (!isToday || current != null);

  return (
    <Modal open={open} onClose={() => !busy && onClose?.()} size="sm" data-testid="door-count-modal">
      <Modal.Header title="Door count" subtitle="People who came through the door that day, from the counter or the guard's register" icon={<DoorOpen size={18} />} onClose={() => !busy && onClose?.()} />
      <Modal.Body>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Combobox label="Showroom" required options={stores} value={stores.find((s) => s.value === store) ?? null} onChange={(o) => pick(setStore)(o?.value ?? null)} data-testid="door-store" />
          <DateField label="Day" required value={day} maxDate={dayjs()} onChange={pick(setDay)} data-testid="door-day" />
          <TextInput label="Door count" required inputMode="numeric" value={count} onChange={(e) => { setTyped(true); setCount(e.target.value.replace(/\D/g, "")); }}
            hint={row ? `${Number(row.WalkIns ?? 0).toLocaleString("en-IN")} walk-ins logged today` : undefined} data-testid="door-count" />
          {error && <Box role="alert" data-testid="door-error" sx={{ color: p.error.main, fontSize: "calc(13rem / 15)" }}>{error}</Box>}
        </Box>
      </Modal.Body>
      <Modal.Footer>
        <Box sx={{ flex: 1 }}>
          {canRemove && <Button variant="text" leftIcon={<Trash2 size={14} />} onClick={() => setConfirmRemove(true)} disabled={busy} data-testid="door-remove">Remove count</Button>}
        </Box>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={save} loading={busy} data-testid="door-save">Save</Button>
      </Modal.Footer>
      <ConfirmationDialog open={confirmRemove} onClose={() => setConfirmRemove(false)} type="danger" title="Remove door count?"
        message={`Remove the door count for ${storeName} on ${dayjs(day).format("DD-MM-YYYY")}? Footfall then counts only the walk-ins logged.`}
        confirmText="Remove" isLoading={busy}
        onConfirm={() => { setConfirmRemove(false); send(null); }} />
    </Modal>
  );
}
