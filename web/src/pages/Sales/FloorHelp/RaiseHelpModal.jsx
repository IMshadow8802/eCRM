// src/pages/Sales/FloorHelp/RaiseHelpModal.jsx — "Need help" (171). One tap for
// the reason, an optional line; the server picks the manager (ReportsTo) and
// answers with who was told.
import { useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { Hand } from "lucide-react";

import { Button, Modal, RadioGroup, TextInput } from "../../../components/ui";
import { call } from "../../../api/callingQueries";
import { FLOOR_ENDPOINTS, FLOOR_QUERY_KEY, REASONS } from "../../../api/floorQueries";

export default function RaiseHelpModal({ open, onClose }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const send = async () => {
    if (!reason) return setError("Pick what you need help with");
    if (reason === "other" && !note.trim()) return setError("Say what you need help with");
    setBusy(true); setError("");
    const r = await call(FLOOR_ENDPOINTS.raise, { Reason: reason, Note: note.trim() || null });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    enqueueSnackbar(r.message || "Help requested", { variant: "success" });
    qc.invalidateQueries({ queryKey: FLOOR_QUERY_KEY });
    onClose?.();
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose?.()} size="sm" data-testid="raise-help-modal">
      <Modal.Header title="Need help" subtitle="Your manager is told now; if nobody answers in a few minutes, the next person up is told." icon={<Hand size={18} />} onClose={() => !busy && onClose?.()} />
      <Modal.Body>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Box>
            <Box sx={{ fontSize: "calc(13rem / 15)", fontWeight: 600, color: p.text.secondary, mb: 0.75 }}>What do you need?</Box>
            <RadioGroup options={REASONS} value={reason} onChange={setReason} size="sm" data-testid="help-reason" />
          </Box>
          <TextInput label="Note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Customer wants 10% off on the 1.5 ton AC" data-testid="help-note" />
          {error && <Box role="alert" data-testid="help-error" sx={{ color: p.error.main, fontSize: "calc(13rem / 15)" }}>{error}</Box>}
        </Box>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={send} loading={busy} data-testid="help-send">Ask for help</Button>
      </Modal.Footer>
    </Modal>
  );
}
