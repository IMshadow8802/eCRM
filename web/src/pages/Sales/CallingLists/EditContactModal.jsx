// src/pages/Sales/CallingLists/EditContactModal.jsx — fix a contact after upload (a wrong number,
// a missing name). POST /api/calling/editContact (calling edit). Not for a contact that is
// already a lead: that one is edited in Leads. The server's refusal stays in the form.
import { useState } from "react";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Pencil } from "lucide-react";

import { Button, MobileInput, Modal, TextInput } from "../../../components/ui";
import { CALLING_ENDPOINTS, call } from "../../../api/callingQueries";
import Tip from "./Tip";

const FIELDS = ["Name", "Mobile", "AltMobile", "Company", "City", "State", "Pincode", "Email", "Address"];
const TEXT = [["Name", "Name"], ["Company", "Company"], ["City", "City"], ["State", "State"], ["Pincode", "Pincode"], ["Email", "Email"]];

export default function EditContactModal({ contact, onClose, onDone }) {
  const p = useTheme().tokens;
  const [v, setV] = useState(() => Object.fromEntries(FIELDS.map((k) => [k, contact?.[k] ?? ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: typeof e === "string" ? e : e.target.value }));

  const save = async () => {
    setBusy(true); setError("");
    const body = Object.fromEntries(FIELDS.map((k) => [k, String(v[k] ?? "").trim() || null]));
    const r = await call(CALLING_ENDPOINTS.editContact, { ContactId: contact.Id, ...body });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone?.();
    onClose();
  };

  const text = ([k, label]) => <TextInput key={k} label={label} value={v[k]} onChange={set(k)} data-testid={`edit-${k}`} />;
  return (
    <Modal open onClose={onClose} size="md" data-testid="edit-contact-modal">
      <Modal.Header title="Edit contact" subtitle={contact?.Name || contact?.Mobile} icon={<Pencil size={18} />} onClose={onClose} />
      <Modal.Body>
        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
          {text(TEXT[0])}
          <MobileInput label="Mobile" required value={v.Mobile} onChange={set("Mobile")} data-testid="edit-Mobile" />
          <MobileInput label="Alt mobile" value={v.AltMobile} onChange={set("AltMobile")} data-testid="edit-AltMobile" />
          {TEXT.slice(1).map(text)}
          <Box sx={{ gridColumn: "1 / -1" }}><TextInput label="Address" value={v.Address} onChange={set("Address")} data-testid="edit-Address" /></Box>
        </Box>
        {error && <Box role="alert" sx={{ mt: 1.5, color: p.error.main, fontSize: "calc(13rem / 15)" }} data-testid="edit-error">{error}</Box>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Tip title="Save these details. The caller sees them the next time they open this contact.">
          <Button onClick={save} disabled={!v.Mobile} loading={busy} data-testid="edit-save">Save changes</Button>
        </Tip>
      </Modal.Footer>
    </Modal>
  );
}
