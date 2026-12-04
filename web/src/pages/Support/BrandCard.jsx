// src/pages/Support/BrandCard.jsx — the brand desk on a complaint (172).
// Brand = the model's brand unless overridden here; the desk email and the
// brand's promise (hours) live on the brand lookup. Preview the email, open it
// in the mail app, "Mark sent" (stamped once, starts the brand's clock), then
// the brand's complaint number. Past the promise is computed by the server on
// read. Only where the shop floor is on (one build serves every company).
import { useEffect, useMemo, useState } from "react";
import { useTheme } from "@mui/material/styles";
import { useQueryClient } from "@tanstack/react-query";
import { enqueueSnackbar } from "notistack";
import { Mail, Send } from "lucide-react";

import { Button, Card, Chip, Combobox, TextInput } from "../../components/ui";
import useAuthStore from "../../stores/useAuthStore";
import { canAccessPath } from "../../utils/routeAccess";
import { useApiQuery } from "../../hooks/useApiQuery";
import { useLookups } from "../../hooks/useLookups";
import { call } from "../../api/callingQueries";
import { SUPPORT_ENDPOINTS } from "../../api/supportQueries";
import { formatDateTime } from "../../utils/format";
import { buildBrandEmail, mailtoHref, modelText } from "./brandEmail";

const fs = (px) => `calc(${px}rem / 15)`;

function Fact({ label, children }) {
  const p = useTheme().tokens;
  return (
    <div>
      <div style={{ fontSize: fs(12), fontWeight: 500, color: p.text.tertiary }}>{label}</div>
      <div style={{ fontSize: fs(14), fontWeight: 600, marginTop: 2, color: p.text.primary, overflowWrap: "anywhere" }}>{children || "—"}</div>
    </div>
  );
}

export default function BrandCard({ ticketId, canEdit }) {
  const p = useTheme().tokens;
  const qc = useQueryClient();
  const on = canAccessPath(useAuthStore((s) => s.menuRights), "/sales/walk-ins");
  const key = ["ticket-detail", ticketId, "brand"];
  const { data, isError } = useApiQuery({
    queryKey: key, endpoint: SUPPORT_ENDPOINTS.tickets.fetchTicketBrand, params: { TicketId: ticketId },
    enabled: on && Boolean(ticketId), showErrorMessage: false, staleTime: 0,
  });
  const { lookups: brands } = useLookups("brand", { enabled: on && canEdit, showErrorMessage: false });
  const b = data?.brand;
  const [ref, setRef] = useState("");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRef(b?.BrandTicketNo ?? ""); }, [b?.BrandTicketNo]);
  const email = useMemo(() => (b?.DeskEmail ? buildBrandEmail(b) : null), [b]);
  if (!on || isError || !b) return null;

  const save = async (body) => {
    setBusy(true);
    const r = await call(SUPPORT_ENDPOINTS.tickets.setBrandRef, { TicketId: ticketId, ...body });
    setBusy(false);
    enqueueSnackbar(r.message || (r.ok ? "Saved" : "Request failed"), { variant: r.ok ? "success" : "error" });
    if (r.ok) qc.invalidateQueries({ queryKey: ["ticket-detail", ticketId] });
  };
  const brandOpts = brands.map((x) => ({ value: Number(x.Id), label: x.Value }));

  return (
    <Card data-testid="ticket-brand-card">
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: fs(15), fontWeight: 700 }}>Brand</h3>
        {b.BrandSentAt && <Chip size="sm" tone="info" label={`Sent ${formatDateTime(b.BrandSentAt)}`} data-testid="brand-sent-chip" />}
        {b.IsPastBrandSla
          ? <Chip size="sm" tone="error" label="Past the brand's promise" data-testid="brand-sla-chip" />
          : b.BrandDueAt && <Chip size="sm" tone="default" label={`Brand promise by ${formatDateTime(b.BrandDueAt)}`} />}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(calc(200rem / 15), 1fr))", gap: fs(16) }}>
        {canEdit && !b.BrandSentAt ? (
          <Combobox size="sm" label="Brand" placeholder="Pick the brand" options={brandOpts}
            value={brandOpts.find((o) => o.value === Number(b.BrandId)) ?? null}
            onChange={(o) => save({ BrandId: o?.value ?? 0 })} disabled={busy} data-testid="brand-pick" />
        ) : <Fact label="Brand">{b.BrandName}</Fact>}
        <Fact label="Model">{modelText(b, (name, code) => `${code} · ${name}`)}</Fact>
        <Fact label="Brand desk">{b.DeskEmail}</Fact>
        <Fact label="Brand promise">{b.SlaHours ? `${b.SlaHours} hours` : null}</Fact>
      </div>

      {b.BrandId && !b.DeskEmail && (
        <div style={{ marginTop: 12, fontSize: fs(13), color: p.text.secondary }}>
          No complaint desk email for this brand yet: add it in Settings → Lookups → Brands.
        </div>
      )}

      {email && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 16 }}>
          <Button size="sm" variant="outlined" onClick={() => setPreview((v) => !v)} data-testid="brand-preview-btn">{preview ? "Hide email" : "Preview email"}</Button>
          <Button size="sm" variant="outlined" leftIcon={<Mail size={14} />} onClick={() => { window.location.href = mailtoHref(email); }} data-testid="brand-mailto">Open in mail</Button>
          {canEdit && !b.BrandSentAt && (
            <Button size="sm" leftIcon={<Send size={14} />} loading={busy} onClick={() => save({ MarkSent: true })} data-testid="brand-mark-sent">Mark sent</Button>
          )}
        </div>
      )}
      {email && preview && (
        <pre data-testid="brand-email-preview" style={{ marginTop: 12, padding: 12, background: p.surface.subtle, border: `1px solid ${p.border.default}`,
          borderRadius: 8, fontSize: fs(13), whiteSpace: "pre-wrap", fontFamily: "inherit" }}>
          {`To: ${email.to}\nSubject: ${email.subject}\n\n${email.body}`}
        </pre>
      )}

      {(b.BrandSentAt || b.BrandTicketNo) && (
        <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginTop: 16, maxWidth: fs(420) }}>
          {canEdit ? (
            <>
              <div style={{ flex: 1 }}>
                <TextInput size="sm" label="Brand complaint number" value={ref} maxLength={50} onChange={(e) => setRef(e.target.value)} data-testid="brand-ref" />
              </div>
              <Button size="sm" variant="outlined" disabled={busy || ref.trim() === (b.BrandTicketNo ?? "")} onClick={() => save({ BrandTicketNo: ref.trim() })} data-testid="brand-ref-save">Save</Button>
            </>
          ) : <Fact label="Brand complaint number">{b.BrandTicketNo}</Fact>}
        </div>
      )}
    </Card>
  );
}
