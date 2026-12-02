import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "@react-navigation/native";
import { CheckCheck, Footprints, Hand } from "lucide-react-native";

import { ackFloorAlert, fetchFloorAlerts, raiseFloorAlert, resolveFloorAlert } from "../../api/floorQueries";
import { apiErrorMessage } from "../../api/errors";
import useAuthStore from "../../stores/useAuthStore";
import { colors, metrics, spacing } from "../../theme";
import type { FloorAlert, FloorReason } from "../../types/api";
import { Button, Card, ComposeSheet, Text, useToast, type SheetRef } from "../../ui";
import { FLOOR_POLL_MS, FLOOR_QUERY, REASONS, alertLine, homeAlerts, reasonLabel } from "./floorHelpers";

/**
 * Home's "Need help" (171): the alerts that need me (or my own open ask) and
 * one button to ask. Foreground only — no push: the list polls every 15 s, and
 * only while Home is the screen on show.
 */
export function FloorHelpCard({ enabled }: { enabled: boolean }) {
  const focused = useIsFocused();
  const userId = useAuthStore((s) => s.UserId);
  const queryClient = useQueryClient();
  const toast = useToast();
  const raiseSheet = useRef<SheetRef>(null);
  const resolveSheet = useRef<SheetRef>(null);
  const [resolving, setResolving] = useState<FloorAlert | null>(null);
  const [error, setError] = useState<string | null>(null);

  const live = enabled && focused;
  const query = useQuery({
    queryKey: FLOOR_QUERY, queryFn: fetchFloorAlerts, enabled: live,
    refetchInterval: live ? FLOOR_POLL_MS : false,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: FLOOR_QUERY });
  const done = (msg: string) => { toast.success(msg); refresh(); };

  const raise = useMutation({
    mutationFn: (p: { Reason: FloorReason; Note: string | null }) => raiseFloorAlert(p),
    onSuccess: (r) => { raiseSheet.current?.dismiss(); done(r.message || "Help requested"); },
    onError: (err) => setError(apiErrorMessage(err, "Could not ask for help.")),
  });
  const ack = useMutation({
    mutationFn: (id: number) => ackFloorAlert(id),
    onSuccess: (r) => done(r.message || "Acknowledged"),
    onError: (err) => { toast.error(apiErrorMessage(err, "Could not acknowledge.")); refresh(); },
  });
  const resolve = useMutation({
    mutationFn: (p: { id: number; note: string | null }) => resolveFloorAlert(p.id, p.note),
    onSuccess: (r) => { resolveSheet.current?.dismiss(); done(r.message || "Resolved"); },
    onError: (err) => setError(apiErrorMessage(err, "Could not resolve.")),
  });

  if (!enabled) return null;
  const alerts = homeAlerts(query.data?.data?.alerts, userId);

  return (
    <View style={styles.wrap} testID="floor-help">
      {alerts.map((a) => (
        <Card key={a.Id} tone={a.Mine ? "muted" : "danger"} gap={2} testID={`floor-alert-${a.Id}`}>
          <Text variant="rowTitleBold">{`${a.Mine ? "You asked" : "Help needed"} · ${reasonLabel(a.Reason)} · ${a.BranchName ?? ""}`}</Text>
          {a.Note ? <Text variant="body">{a.Note}</Text> : null}
          <Text variant="meta">{alertLine(a, userId)}</Text>
          <View style={styles.row}>
            {a.CanAct && !a.AckAt ? (
              <Button size="sm" variant="primary" icon={Footprints} title="I'm coming" disabled={ack.isPending}
                onPress={() => ack.mutate(a.Id)} testID={`floor-ack-${a.Id}`} />
            ) : null}
            <Button size="sm" variant="secondary" icon={CheckCheck} title={a.Mine && !a.CanAct ? "No longer needed" : "Resolve"}
              onPress={() => { setError(null); setResolving(a); resolveSheet.current?.present(); }} testID={`floor-resolve-${a.Id}`} />
          </View>
        </Card>
      ))}
      {/* Showroom staff only: the server says (canRaise false = a head-office user). */}
      {query.data?.data && query.data.data.canRaise !== false ? (
        <Button variant="secondary" icon={Hand} title="Need help" testID="floor-need-help"
          onPress={() => { setError(null); raiseSheet.current?.present(); }} />
      ) : !query.data ? (
        // Until the first answer, the button's place is held so Home does not jump down a row (final pass).
        <View style={styles.placeholder} testID="floor-help-placeholder" />
      ) : null}

      <ComposeSheet
        ref={raiseSheet}
        title="Need help"
        subtitle="Your manager is told now; if nobody answers in a few minutes, the next person up."
        badge={{ tone: "red", icon: Hand }}
        submitLabel="Ask for help"
        choices={[{ key: "reason", options: REASONS, required: true }]}
        fields={[{ key: "note", placeholder: "e.g. customer wants 10% off", required: (c) => c.reason === "other" }]}
        busy={raise.isPending}
        error={error}
        onSubmit={(v, c) => raise.mutate({ Reason: c.reason as FloorReason, Note: v.note?.trim() || null })}
      />
      <ComposeSheet
        ref={resolveSheet}
        title="Resolve"
        subtitle={resolving ? `${reasonLabel(resolving.Reason)} · ${resolving.RaisedByName ?? ""}` : undefined}
        badge={{ tone: "mint", icon: CheckCheck }}
        submitLabel="Mark resolved"
        fields={[{ key: "resolveNote", placeholder: "What was done (optional)", multiline: true }]}
        busy={resolve.isPending}
        error={error}
        onSubmit={(v) => resolving && resolve.mutate({ id: resolving.Id, note: v.resolveNote?.trim() || null })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing[3] },
  row: { flexDirection: "row", gap: spacing[2], flexWrap: "wrap" },
  placeholder: { height: metrics.buttonHeight.md, borderRadius: metrics.buttonHeight.md / 2, backgroundColor: colors.skeletonSoft },
});
