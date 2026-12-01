// src/pages/Reports/DailySummary.jsx — /reports/sales/daily-summary (165).
// One day's summary as WhatsApp-ready text: the stored nightly text for an
// admin when it exists, else built on demand within the caller's reach
// (POST /api/reports/dailySummary). Copy, or Share on WhatsApp through a
// wa.me link (no WhatsApp API: owner ruling 6). The day lives in ?day=, so the
// nightly notification opens its own day. An admin also sets the nightly send
// time here (167): EPCRM has no Work calendar page, where the same setting lives.
import { useEffect, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useSearchParams } from "react-router-dom";
import { useSnackbar } from "notistack";
import { Copy, MessageCircle } from "lucide-react";
import dayjs from "dayjs";

import { Button, Card, DateField, PageHeader, Skeleton, Switch, TextInput, Tooltip } from "../../components/ui";
import HelpGuide from "../../components/HelpGuide";
import { HELP_GUIDES } from "../../data/helpGuides";
import { useApiQuery } from "../../hooks/useApiQuery";
import { useIsAdmin } from "../../hooks/useAccess";
import { SHOP_REPORT_ENDPOINTS } from "../../api/shopQueries";
import { WORK_ENDPOINTS, saveCompanySetting } from "../../api/workQueries";
import { formatDateTime } from "../../utils/format";

const fs = (px) => `calc(${px}rem / 15)`;
const F = "YYYY-MM-DD";
export const waLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
/** WhatsApp's *bold* drawn as bold for the screen; the raw text is what Copy and Share send. */
export const waBold = (text) =>
  text.split(/(\*[^*\n]+\*)/).map((part, i) => (/^\*[^*\n]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong> : part));
const pad2 = (n) => String(n).padStart(2, "0");
const hhmm = (min) => `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
const minutesOf = (t) => {
  const m = /^(\d{2}):(\d{2})$/.exec(t ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Admin only: when the nightly summary is sent. Saves SummaryAtMin alone (the backend keeps every other setting). */
function SummarySchedule() {
  const p = useTheme().tokens;
  const { enqueueSnackbar } = useSnackbar();
  const { data, refetch } = useApiQuery({ queryKey: ["workSettings"], endpoint: WORK_ENDPOINTS.fetchWorkSettings, params: {}, showErrorMessage: false });
  const stored = data?.settings?.SummaryAtMin;
  const [on, setOn] = useState(false);
  const [at, setAt] = useState("21:30");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data) return;
    setOn(stored != null);
    setAt(hhmm(stored ?? 1290));
  }, [data, stored]);

  const save = async () => {
    const SummaryAtMin = on ? minutesOf(at) : -1; // -1 = off
    if (SummaryAtMin == null) return setErr("Pick the time to send it");
    setErr(""); setBusy(true);
    try {
      const res = await saveCompanySetting({ SummaryAtMin });
      if (!res.data?.success) throw new Error(res.data?.message || "Failed");
      enqueueSnackbar("Summary time saved", { variant: "success" });
      refetch();
    } catch (e) {
      enqueueSnackbar(e.response?.data?.message || e.message || "Failed", { variant: "error" });
    } finally { setBusy(false); }
  };

  if (!data) return null;   // the switch must not be touched before the stored time is in
  return (
    <Card padding="md" data-testid="summary-schedule">
      <Box sx={{ display: "flex", alignItems: "flex-end", gap: 1.5, flexWrap: "wrap" }}>
        <Box sx={{ flex: "1 1 auto", minWidth: fs(240) }}>
          <Box sx={{ fontWeight: 600, fontSize: fs(14) }}>Send it every evening</Box>
          <Box sx={{ fontSize: fs(12), color: p.text.tertiary, mb: 0.5 }}>Admins get the day's summary in the bell at this time.</Box>
          <Switch label={on ? "On" : "Off"} checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="summary-on" />
        </Box>
        {on && (
          <Box sx={{ width: fs(150) }}>
            <TextInput size="sm" label="Send at" type="time" value={at} onChange={(e) => setAt(e.target.value)} error={err || undefined} data-testid="summary-at" />
          </Box>
        )}
        <Button size="sm" variant="outlined" loading={busy} onClick={save} data-testid="summary-time-save">Save</Button>
      </Box>
    </Card>
  );
}

export default function DailySummary() {
  const p = useTheme().tokens;
  const { enqueueSnackbar } = useSnackbar();
  const isAdmin = useIsAdmin();
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get("day");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(raw ?? "") && dayjs(raw).format(F) === raw ? raw : dayjs().format(F);
  const { data, isLoading, error } = useApiQuery({
    queryKey: ["daily-summary", day], endpoint: SHOP_REPORT_ENDPOINTS.dailySummary, params: { Day: day },
    retry: false, showErrorMessage: false, staleTime: 0,
  });
  const body = data?.body ?? "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(body);
      enqueueSnackbar("Copied", { variant: "success" });
    } catch {
      enqueueSnackbar("Could not copy — select the text and copy it", { variant: "error" });
    }
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, gap: fs(12), minHeight: 0 }}>
      <PageHeader title="Daily summary" subtitle="The day in one message: showrooms, new leads by channel, complaints, stock-outs." actions={<HelpGuide guide={HELP_GUIDES.dailySummary} />} />
      <Helmet><title>PRD Infotech | Daily summary</title></Helmet>
      <Box sx={{ display: "flex", alignItems: "flex-end", gap: 1, flexWrap: "wrap" }}>
        <Box sx={{ width: fs(180) }}>
          <DateField size="sm" label="Day" value={day} maxDate={dayjs()} onChange={(v) => v && setSearchParams({ day: v }, { replace: true })} data-testid="summary-day" />
        </Box>
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Copy the text to paste anywhere">
          <span><Button size="sm" variant="outlined" leftIcon={<Copy size={14} />} disabled={!body} onClick={copy} data-testid="summary-copy">Copy</Button></span>
        </Tooltip>
        <Tooltip title="Open WhatsApp with this text, then pick the group or person">
          <span>
            <Button size="sm" leftIcon={<MessageCircle size={14} />} disabled={!body} onClick={() => window.open(waLink(body), "_blank", "noopener")} data-testid="summary-whatsapp">
              Share on WhatsApp
            </Button>
          </span>
        </Tooltip>
      </Box>
      <Card padding="md">
        {isLoading && <Skeleton variant="rounded" height={200} />}
        {error && <Box role="alert" sx={{ color: p.error.main, fontSize: fs(14) }}>{error.response?.data?.message || error.message || "Failed to load the summary."}</Box>}
        {data && (
          <>
            <Box sx={{ fontSize: fs(12), color: p.text.tertiary, mb: 1 }} data-testid="summary-source">
              {data.stored ? `Sent ${formatDateTime(data.createdAt)}` : "Built now from the figures you can see"}
            </Box>
            <Box component="pre" data-testid="summary-body"
              sx={{ m: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: p.fontFamilies.mono, fontSize: fs(13), lineHeight: 1.6, color: p.text.primary }}>
              {body ? waBold(body) : "Nothing to report for this day."}
            </Box>
          </>
        )}
      </Card>
      {isAdmin && <SummarySchedule />}
    </Box>
  );
}
