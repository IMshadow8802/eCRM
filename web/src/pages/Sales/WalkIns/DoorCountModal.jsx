// src/pages/Sales/WalkIns/DoorCountModal.jsx — one showroom-day door count (164).
// sp_SaveFootfall upserts it; a blank count removes the day's count, so footfall
// falls back to the walk-ins logged. Only a showroom manager (leads edit + wide
// reach) may — the server decides and its sentence shows here.
import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { DoorOpen } from "lucide-react";
import dayjs from "dayjs";

import { Button, Combobox, DateField, Modal, TextInput } from "../../../components/ui";
import { call } from "../../../api/callingQueries";
import { WALKIN_ENDPOINTS, refreshWalkIns } from "../../../api/shopQueries";

export default function DoorCountModal({ open, onClose, stores = [], defaultStore = null }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [store, setStore] = useState(defaultStore);
  const [day, setDay] = useState(dayjs().format("YYYY-MM-DD"));
  const [count, setCount] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The caller's showrooms can arrive after the modal opens: take the default once it does.
  useEffect(() => { if (defaultStore) setStore((s) => s ?? defaultStore); }, [defaultStore]);

  const save = async () => {
    if (!store) return setError("Pick a showroom");
    if (!day) return setError("Pick the day");
    const n = count.trim() === "" ? null : Number(count);
    if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 100000)) return setError("Door count must be 0 to 100000");
    setBusy(true); setError("");
    const r = await call(WALKIN_ENDPOINTS.saveFootfall, { BranchId: store, Day: day, DoorCount: n });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    enqueueSnackbar(r.message || "Door count saved", { variant: "success" });
    refreshWalkIns(qc);
    onClose?.();
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose?.()} size="sm" data-testid="door-count-modal">
      <Modal.Header title="Door count" subtitle="People who came through the door that day, from the counter or the guard's register" icon={<DoorOpen size={18} />} onClose={() => !busy && onClose?.()} />
      <Modal.Body>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Combobox label="Showroom" required options={stores} value={stores.find((s) => s.value === store) ?? null} onChange={(o) => setStore(o?.value ?? null)} data-testid="door-store" />
          <DateField label="Day" required value={day} maxDate={dayjs()} onChange={setDay} data-testid="door-day" />
          <TextInput label="Door count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))}
            hint="Leave empty to remove the day's count: footfall then counts the walk-ins logged." data-testid="door-count" />
          {error && <Box role="alert" data-testid="door-error" sx={{ color: p.error.main, fontSize: "calc(13rem / 15)" }}>{error}</Box>}
        </Box>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={save} loading={busy} data-testid="door-save">Save</Button>
      </Modal.Footer>
    </Modal>
  );
}
