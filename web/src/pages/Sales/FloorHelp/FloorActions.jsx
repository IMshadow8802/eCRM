// src/pages/Sales/FloorHelp/FloorActions.jsx — Acknowledge ("I'm coming") and
// Resolve (with an optional note) for one alert. Shared by the board rows and
// the app-shell banner. The server decides who may act; its sentence shows in
// a snackbar.
import { useState } from "react";
import { Box } from "@mui/material";
import { useQueryClient } from "@tanstack/react-query";
import { useSnackbar } from "notistack";
import { CheckCheck, Footprints } from "lucide-react";

import { Button, IconButton, Tooltip } from "../../../components/ui";
import RemarksModal from "../../Support/RemarksModal";
import { call } from "../../../api/callingQueries";
import { FLOOR_ENDPOINTS, FLOOR_QUERY_KEY } from "../../../api/floorQueries";

// `labelled`: words instead of icons (the app-shell banner, where a manager has to
// see at a glance what to press; the board keeps the icon column).
export default function FloorActions({ alert: a, labelled = false }) {
  const qc = useQueryClient();
  const { enqueueSnackbar } = useSnackbar();
  const [resolving, setResolving] = useState(false);
  const [busy, setBusy] = useState(false);
  if (a.ResolvedAt || !(a.CanAct || a.Mine)) return null;

  const run = async (url, body) => {
    setBusy(true);
    const r = await call(url, body);
    setBusy(false);
    enqueueSnackbar(r.message || (r.ok ? "Done" : "Request failed"), { variant: r.ok ? "success" : "error" });
    qc.invalidateQueries({ queryKey: FLOOR_QUERY_KEY });
    return r.ok;
  };

  const canAck = a.CanAct && !a.AckAt;
  const resolveTip = a.Mine && !a.CanAct ? "Withdraw: you no longer need help" : "Resolve, with a note";
  const sheet = (
    <RemarksModal open={resolving} required={false} busy={busy} title="Resolve" subtitle="What was done, if worth saying" submitLabel="Resolve"
      onClose={() => setResolving(false)}
      onSubmit={async (note) => { if (await run(FLOOR_ENDPOINTS.resolve, { Id: a.Id, Note: note || null })) setResolving(false); }} />
  );

  if (labelled) {
    return (
      <Box sx={{ display: "flex", gap: 1, flexShrink: 0 }}>
        {canAck && (
          <Button size="sm" leftIcon={<Footprints size={14} />} disabled={busy} data-testid={`ack-alert-${a.Id}`}
            onClick={() => run(FLOOR_ENDPOINTS.ack, { Id: a.Id })}>I&apos;m coming</Button>
        )}
        <Button size="sm" variant="outlined" leftIcon={<CheckCheck size={14} />} disabled={busy} data-testid={`resolve-alert-${a.Id}`}
          title={resolveTip} onClick={() => setResolving(true)}>{a.Mine && !a.CanAct ? "Withdraw" : "Resolve"}</Button>
        {sheet}
      </Box>
    );
  }

  return (
    <Box sx={{ display: "flex", gap: 0.5 }}>
      {canAck ? (
        <Tooltip title="I'm coming: stops the escalation">
          <IconButton size="sm" variant="ghost" tone="warning" aria-label="Acknowledge" disabled={busy} data-testid={`ack-alert-${a.Id}`}
            onClick={() => run(FLOOR_ENDPOINTS.ack, { Id: a.Id })}><Footprints size={16} /></IconButton>
        </Tooltip>
      ) : null}
      <Tooltip title={resolveTip}>
        <IconButton size="sm" variant="ghost" tone="success" aria-label="Resolve" disabled={busy} data-testid={`resolve-alert-${a.Id}`}
          onClick={() => setResolving(true)}><CheckCheck size={16} /></IconButton>
      </Tooltip>
      {sheet}
    </Box>
  );
}
