// 172: the brand desk lines on a complaint (read-only on the phone).
import type { TicketBrand } from "../../types/api";
import { parseIst } from "../tasks/tatChip";

export interface BrandFact {
  label: string;
  value?: string;
  tone?: "danger";
}

const when = (v: string | null) => {
  const d = parseIst(v);
  return d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : undefined;
};

/** Nothing for a complaint with no brand and nothing sent (other companies see nothing). */
export function brandFacts(b: TicketBrand | null | undefined): BrandFact[] {
  if (!b || (b.BrandId == null && !b.BrandSentAt && !b.BrandTicketNo)) return [];
  const sent = when(b.BrandSentAt);
  return [
    { label: "Brand", value: b.BrandName ?? undefined },
    sent
      ? { label: "Sent to brand", value: sent }
      : { label: "Sent to brand", value: b.DeskEmail ? "Not yet" : "No desk email set" },
    ...(b.BrandTicketNo ? [{ label: "Brand complaint no.", value: b.BrandTicketNo }] : []),
    ...(b.BrandDueAt
      ? [{ label: "Brand promise", value: b.IsPastBrandSla ? `Past · was due ${when(b.BrandDueAt)}` : `By ${when(b.BrandDueAt)}`, tone: b.IsPastBrandSla ? ("danger" as const) : undefined }]
      : []),
  ];
}
