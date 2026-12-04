import { useEffect, useState } from "react";
import { CheckCircle2, ShoppingBag } from "lucide-react";

import { Modal, Button, Combobox, TextArea, NumberInput } from "../../components/ui";
import FormGrid from "../../components/ui/FormGrid";
import { useApiMutation } from "../../hooks/useApiMutation";
import { useLookups } from "../../hooks/useLookups";
import { SALES_ENDPOINTS } from "../../api/salesQueries";
import { formatDue } from "../../utils/format";
import { dueAt, isPastDue } from "./followUpDue";
import DueInputs from "./DueInputs";
import { FOLLOWUP_TYPES, DIRECTIONS } from "./leadStatus";
import WalkInModal from "./WalkIns/WalkInModal";
import useAuthStore from "../../stores/useAuthStore";
import { canAccessPath } from "../../utils/routeAccess";

/**
 * Completes an open follow-up: what happened (outcome), what was said
 * (remarks — required; the table's CHECK enforces it too), and optionally the
 * next one. A call also records direction and minutes.
 * 177: on the shop floor (Walk-ins reachable) "Bought" swaps this for the walk-in
 * form as Purchased on the lead: the convert closes this follow-up, and the bill,
 * customer and commission are recorded in the same flow.
 */
export default function LogFollowUpModal({ open, onClose, followUp, onLogged }) {
  const [outcome, setOutcome] = useState(null);
  const [remarks, setRemarks] = useState("");
  const [direction, setDirection] = useState(DIRECTIONS[0]);
  const [duration, setDuration] = useState("");
  const [nextType, setNextType] = useState(FOLLOWUP_TYPES[0]);
  const [nextDate, setNextDate] = useState("");
  const [nextTime, setNextTime] = useState("");

  const [bought, setBought] = useState(false);
  const shopFloor = canAccessPath(useAuthStore((st) => st.menuRights), "/sales/walk-ins");
  const isCall = followUp?.Type === "call";
  const { lookups: outcomes } = useLookups("call_outcome", { enabled: open, showErrorMessage: false });
  const outcomeOptions = outcomes.map((o) => ({ value: o.Id, label: o.Value }));

  useEffect(() => {
    if (!open) return;
    setOutcome(null); setRemarks(""); setDirection(DIRECTIONS[0]); setDuration("");
    setNextType(FOLLOWUP_TYPES[0]); setNextDate(""); setNextTime(""); setBought(false);
  }, [open, followUp?.Id]);

  const mutation = useApiMutation({
    endpoint: SALES_ENDPOINTS.followups.completeFollowUp,
    successMessage: "Follow-up logged",
    invalidateQueries: [["followups"], ["lead-detail"], ["leads"]],
  });

  const ready = Boolean(remarks.trim()) && !isPastDue(nextDate, nextTime);
  const submit = async () => {
    if (!ready) return;
    try {
      await mutation.mutateAsync({
        Id: followUp.Id,
        OutcomeId: outcome?.value ?? null,
        Remarks: remarks.trim(),
        Direction: isCall ? direction?.value ?? null : null,
        Duration: isCall && duration !== "" ? Number(duration) : null,
        NextType: nextDate ? nextType?.value ?? "call" : null,
        NextDueAt: nextDate ? dueAt(nextDate, nextTime) : null,
      });
      onLogged?.();
      onClose?.();
    } catch {
      // useApiMutation already surfaced the server's message.
    }
  };

  const due = formatDue(followUp?.DueAt);
  const typeLabel = FOLLOWUP_TYPES.find((t) => t.value === followUp?.Type)?.label ?? "Follow-up";

  if (bought) return <WalkInModal open fromLeadId={followUp?.LeadId} onClose={() => { setBought(false); onClose?.(); }} />;

  return (
    <Modal open={open} onClose={onClose} size="lg" data-testid="log-followup-modal">
      <Modal.Header title={`Log ${typeLabel}${due ? ` · due ${due}` : ""}`} icon={<CheckCircle2 size={18} />} onClose={onClose} />
      <Modal.Body>
        <FormGrid>
          <Combobox label="Outcome" options={outcomeOptions} value={outcome} onChange={setOutcome} placeholder="What happened?" data-testid="followup-outcome" />
          {isCall && (
            <>
              <Combobox label="Direction" options={DIRECTIONS} value={direction} onChange={setDirection} data-testid="followup-direction" />
              <NumberInput label="Minutes" value={duration} onChange={(e) => setDuration(e.target.value)} data-testid="followup-duration" />
            </>
          )}
          <div style={{ gridColumn: "1 / -1" }}>
            <TextArea
              label="Remarks"
              required
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Exactly what was discussed — the next person reads this"
              data-testid="followup-remarks"
            />
          </div>
          <Combobox label="Next follow-up" options={FOLLOWUP_TYPES} value={nextType} onChange={setNextType} data-testid="followup-next-type" />
          <DueInputs dateLabel="Next date" date={nextDate} time={nextTime} onDateChange={setNextDate} onTimeChange={setNextTime} dateTestId="followup-next-date" timeTestId="followup-next-time" />
        </FormGrid>
      </Modal.Body>
      <Modal.Footer>
        {shopFloor && followUp?.LeadId && (
          <Button variant="tonal" leftIcon={<ShoppingBag size={14} />} onClick={() => setBought(true)} disabled={mutation.isPending} data-testid="followup-bought">
            Bought — log the sale
          </Button>
        )}
        <div style={{ flex: 1 }} />
        <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
        <Button variant="primary" onClick={submit} disabled={!ready} loading={mutation.isPending} data-testid="followup-submit">
          Log follow-up
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
