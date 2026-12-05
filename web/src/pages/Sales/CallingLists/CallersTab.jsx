// src/pages/Sales/CallingLists/CallersTab.jsx — who works one list (spec 13.3).
import { useState } from "react";
import { Box } from "@mui/material";
import { useSearchParams } from "react-router-dom";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Undo2, UserMinus, UserPlus } from "lucide-react";

import { Button, Checkbox, Chip, Combobox, IconButton, RadioGroup, Switch, TextInput } from "../../../components/ui";
import { CALLING_ENDPOINTS, call, refreshCalling } from "../../../api/callingQueries";
import Tip from "./Tip";
import { handOutBlock } from "./CallingLists";
import GiveModal from "./GiveModal";
import { ActionDialog } from "./ContactsTab";

const num = (v) => Number(v ?? 0).toLocaleString("en-IN");

// 184: a pull back says whose numbers they are afterwards (sp_RecallCallContacts @Mode).
const RECALL_MODES = [
  { value: "pool", label: "Keep as theirs" },
  { value: "move", label: "Give to another caller" },
  { value: "release", label: "Free for anyone" },
];
const recallMessage = (c, mode, withCallbacks, toName) => {
  const parts = [`${num(c.Holding)} contacts they hold`, withCallbacks && `their ${num(c.Callbacks)} booked callbacks`, mode !== "pool" && `their ${num(c.Waiting)} waiting retries`].filter(Boolean);
  const what = `The ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}`;
  if (mode === "move") return `${what} become ${toName ? `${toName}'s` : "the other caller's"} numbers.`;
  if (mode === "release") return `${what} go back to the pool. Anyone can be given them.`;
  return `${what} go back to the pool. Numbers they have called stay theirs and come back to them only.`;
};

export default function CallersTab({ list, callers = [], canEdit = false }) {
  const blocked = handOutBlock(list);   // paused or archived: no hand-outs; pull back / remove stay on
  const paused = Boolean(blocked);
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const [give, setGive] = useState(null);         // caller row, or "add"
  const [recall, setRecall] = useState(null);     // caller row
  const [withCallbacks, setWithCallbacks] = useState(false);
  const [mode, setMode] = useState("pool");
  const [moveTo, setMoveTo] = useState(null);
  const [, setParams] = useSearchParams();
  const openRecall = (c) => { setWithCallbacks(false); setMode("pool"); setMoveTo(null); setRecall(c); };
  const others = recall ? callers.filter((x) => x.UserId !== recall.UserId).map((x) => ({ value: x.UserId, label: x.FullName })) : [];
  const [remove, setRemove] = useState(null);
  const [holds, setHolds] = useState({});
  const [error, setError] = useState("");
  const refresh = () => refreshCalling(qc);

  const saveCaller = async (c, over) => {
    setError("");
    const r = await call(CALLING_ENDPOINTS.saveCallers, { CallListId: list.Id, Callers: [{ UserId: c.UserId, HoldSize: c.HoldSize ?? null, IsPaused: Boolean(c.IsPaused), ...over }] });
    if (!r.ok) setError(r.message);
    refresh();
  };
  const commitHold = (c) => {
    const raw = holds[c.UserId];
    if (raw == null) return;
    const n = raw === "" ? null : Number(raw);
    if (n === (c.HoldSize ?? null)) return;
    if (n != null && !(Number.isInteger(n) && n >= 1 && n <= 200)) return setError("Hold size must be 1 to 200");
    saveCaller(c, { HoldSize: n });
  };

  const cell = { p: "calc(10rem / 15) calc(12rem / 15)", borderBottom: `1px solid ${p.border.subtle}`, textAlign: "left", fontSize: "calc(13rem / 15)" };
  return (
    <Box sx={{ background: p.surface.card, border: `1px solid ${p.border.default}`, borderRadius: "calc(12rem / 15)" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, p: "calc(12rem / 15) calc(16rem / 15)" }}>
        <Box sx={{ flex: 1, fontSize: "calc(13rem / 15)" }}>
          <b>{`${callers.length} callers`}</b>{` · list holds ${list.HoldSize} each · ${num(list.Held)} with callers now`}
        </Box>
        {canEdit && (
          <Tip title={paused ? blocked : "Put a person on this list. With automatic top-up on, they get a batch by themselves."}>
            <Button size="sm" variant="tonal" leftIcon={<UserPlus size={14} />} disabled={paused} onClick={() => setGive("add")} data-testid="add-caller-btn">Add caller</Button>
          </Tip>
        )}
      </Box>
      {error && <Box role="alert" sx={{ px: 2, pb: 1, color: p.error.main, fontSize: "calc(13rem / 15)" }} data-testid="callers-tab-error">{error}</Box>}
      {!callers.length ? (
        <Box sx={{ p: 2, color: p.text.secondary, fontSize: "calc(13rem / 15)" }}>Nobody works this list yet. Give contacts to someone, or add a caller for automatic hand-out.</Box>
      ) : (
        <Box component="table" sx={{ width: "100%", borderCollapse: "collapse", "& th": { ...cell, color: p.text.secondary, fontWeight: 600 }, "& td": cell }}>
          <thead><tr>{canEdit && <th aria-label="Actions" />}<th>Caller</th><th>Holds at a time</th><th>Holding now</th><th>Waiting retries</th><th>Callbacks</th><th>Called today</th><th>Turned lead</th><th>Paused</th></tr></thead>
          <tbody>
            {callers.map((c) => (
              <tr key={c.UserId} data-testid={`caller-row-${c.UserId}`}>
                {canEdit && (
                  <td>
                    <Box sx={{ display: "flex", gap: 0.5 }}>
                      <Tip title={paused ? blocked : `Give ${c.FullName} more contacts now`}>
                        <IconButton size="sm" tone="primary" aria-label={`Give ${c.FullName} contacts`} disabled={paused} onClick={() => setGive(c)} data-testid={`give-caller-${c.UserId}`}><Plus size={16} /></IconButton>
                      </Tip>
                      <Tip title={`Pull back what ${c.FullName} holds, or give their numbers to someone else`}>
                        <IconButton size="sm" tone="warning" aria-label={`Pull back ${c.FullName}'s contacts`} onClick={() => openRecall(c)} data-testid={`recall-${c.UserId}`}><Undo2 size={16} /></IconButton>
                      </Tip>
                      <Tip title={`Take ${c.FullName} off this list. What they hold goes back to the pool.`}>
                        <IconButton size="sm" tone="error" aria-label={`Remove ${c.FullName}`} onClick={() => setRemove(c)} data-testid={`remove-${c.UserId}`}><UserMinus size={16} /></IconButton>
                      </Tip>
                    </Box>
                  </td>
                )}
                <td><Box sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 600 }}>{c.FullName}{c.IsPaused ? <Chip size="sm" label="Paused" /> : null}</Box></td>
                <td>
                  {canEdit ? (
                    <Box sx={{ width: "calc(80rem / 15)" }}>
                      <TextInput size="sm" type="number" placeholder={String(list.HoldSize)} value={holds[c.UserId] ?? (c.HoldSize ?? "")}
                        onChange={(e) => setHolds((h) => ({ ...h, [c.UserId]: e.target.value }))} onBlur={() => commitHold(c)}
                        aria-label={`${c.FullName} holds`} disabled={list.Status === "archived"} data-testid={`hold-${c.UserId}`} />
                    </Box>
                  ) : (c.HoldSize ?? list.HoldSize)}
                </td>
                <td>{`${num(c.Holding)} / ${c.HoldSize ?? list.HoldSize}`}</td>
                <td>
                  {Number(c.Waiting ?? 0) > 0 ? (
                    <Tip title={`Numbers ${c.FullName} called that come back to them only, after the retry gap. They do not count against the hold size.`}>
                      <Box component="button" type="button" onClick={() => setParams({ tab: "contacts", status: "pool", owner: String(c.UserId) })}
                        sx={{ all: "unset", cursor: "pointer", color: p.primary.main, fontWeight: 600, "&:hover": { textDecoration: "underline" } }}
                        data-testid={`waiting-${c.UserId}`}>{num(c.Waiting)}</Box>
                    </Tip>
                  ) : "0"}
                </td>
                <td>{num(c.Callbacks)}</td>
                <td>{num(c.CalledToday)}</td>
                <td>{num(c.Leads)}</td>
                <td>
                  <Tip title={c.IsPaused ? `Start handing out to ${c.FullName} again` : `Stop handing out to ${c.FullName}. They keep what they hold.`}>
                    <Switch size="sm" checked={Boolean(c.IsPaused)} disabled={!canEdit || list.Status === "archived"} onChange={() => saveCaller(c, { IsPaused: !c.IsPaused })}
                      aria-label={`Pause ${c.FullName}`} data-testid={`pause-${c.UserId}`} />
                  </Tip>
                </td>
              </tr>
            ))}
          </tbody>
        </Box>
      )}

      {give && <GiveModal open list={list} user={give === "add" ? null : give} addCaller={give === "add"} onClose={() => setGive(null)} onDone={refresh} />}
      {recall && (
        <ActionDialog open size="md" title={`Pull back ${recall.FullName}'s contacts?`} confirmText={mode === "move" ? "Give" : "Pull back"}
          confirmTip={mode === "move" ? "Hand their numbers to the caller you picked now." : "Send them back to the pool now."} onClose={() => setRecall(null)} onDone={refresh}
          message={recallMessage(recall, mode, withCallbacks, others.find((o) => o.value === moveTo)?.label)}
          action={() => (mode === "move" && !moveTo
            ? Promise.resolve({ ok: false, message: "Pick the caller to give them to" })
            : call(CALLING_ENDPOINTS.recall, { CallListId: list.Id, FromUserId: recall.UserId, IncludeCallbacks: withCallbacks,
              ...(mode === "pool" ? {} : { Mode: mode }), ...(mode === "move" ? { ToUserId: moveTo } : {}) }))}>
          <Box sx={{ mt: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
            <RadioGroup size="sm" value={mode} onChange={setMode} options={RECALL_MODES} data-testid="recall-mode" />
            {mode === "move" && (
              <Combobox size="sm" label="Give to" options={others} value={others.find((o) => o.value === moveTo) ?? null}
                onChange={(o) => setMoveTo(o?.value ?? null)} data-testid="recall-to" />
            )}
            <Checkbox checked={withCallbacks} onChange={(e) => setWithCallbacks(e.target.checked)} label={`Also their ${num(recall.Callbacks)} booked callbacks`} data-testid="recall-callbacks" />
          </Box>
        </ActionDialog>
      )}
      {remove && (
        <ActionDialog open title={`Remove ${remove.FullName} from this list?`} confirmText="Remove" confirmTip="Take them off the list now." onClose={() => setRemove(null)} onDone={refresh}
          message={`${num(Number(remove.Holding ?? 0) + Number(remove.Callbacks ?? 0))} contacts they hold, callbacks included, go back to the pool, and every number they called is freed for anyone.`}
          action={() => call(CALLING_ENDPOINTS.saveCallers, { CallListId: list.Id, Callers: [{ UserId: remove.UserId, Remove: true }] })} />
      )}
    </Box>
  );
}
