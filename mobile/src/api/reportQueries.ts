// src/api/reportQueries.ts
// Reports stay off the phone (plan §16); the one exception is the nightly
// summary's text, which a notification opens. Body from walkInController.dailySummary.
import { post } from "./client";
import type { DailySummary } from "../types/api";

/** The day's summary text (stored, or built now for the caller). `Day` "yyyy-MM-dd". */
export const fetchDailySummary = (params: { Day: string }): Promise<DailySummary | null> =>
  post<DailySummary>("/api/reports/dailySummary", params).then((b) => b?.data ?? null);
