// src/api/walkInQueries.ts
// Walk-ins and the door count (164). Bodies from
// backend/src/controllers/walkInController.js and the api contract
// (docs/superpowers/specs/2026-12-01-epcrm-shop-floor/api-contract.md).
// Which stores and walk-ins are allowed is the server's answer; nothing here filters.
import { post } from "./client";
import type { ApiEnvelope, Pagination, WalkIn, WalkInOutcome, WalkInReturning, WalkInStoreToday, WalkInTotals } from "../types/api";

const WALKIN_ENDPOINTS = {
  save: "/api/walkins/save",
  fetch: "/api/walkins/fetch",
  returning: "/api/walkins/returning",
  saveFootfall: "/api/walkins/saveFootfall",
  today: "/api/walkins/today",
} as const;

export interface SaveWalkInParams {
  BranchId: number | null;
  /** 176: null only on browsing (the "+1 browser"); name and PIN may be null on browsing. */
  Mobile: string | null;
  Name: string | null;
  Pincode: string | null;
  CategoryIds: number[];
  ProductId: number | null;
  BrandId: number | null;
  Budget: number | null;
  Outcome: WalkInOutcome | null;
  SoldProductId: number | null;
  BillAmount: number | null;
  BillNo: string | null;
  /** Null = the caller. */
  ServedBy: number | null;
  Note: string | null;
  WaOptIn?: boolean;
  /** "yyyy-MM-dd[THH:mm]", followup only. */
  FollowUpAt: string | null;
  /** Log against this open lead instead of making one. */
  LeadId: number | null;
  /** One UUID per opened form, the same on every retry: a re-tap after a lost answer returns the first save (167 F2). */
  ClientKey: string;
}

/** Create only (Id 0): the phone logs, it does not edit or void. */
export const saveWalkIn = (params: SaveWalkInParams): Promise<ApiEnvelope<{ Id: number; LeadId: number | null; CustomerId: number | null }>> =>
  post(WALKIN_ENDPOINTS.save, { Id: 0, ...params });

/** One page of visible walk-ins, newest first. `Day` wins over a range. */
export const fetchWalkIns = (params: { Day?: string | null; ServedBy?: number | null; PageSize?: number }): Promise<ApiEnvelope<{ walkIns: WalkIn[]; pagination: Pagination }>> =>
  post(WALKIN_ENDPOINTS.fetch, { PageNumber: 1, PageSize: 100, Day: null, ServedBy: null, ...params });

/** What this number did before, or null (unknown number / not this caller's store). */
export const fetchReturning = (params: { Mobile: string; BranchId: number }): Promise<WalkInReturning | null> =>
  post<{ returning: WalkInReturning | null }>(WALKIN_ENDPOINTS.returning, params).then((b) => b?.data?.returning ?? null);

/** Today's door count for a store; null removes it. */
export const saveFootfall = (params: { BranchId: number; DoorCount: number | null }): Promise<ApiEnvelope<{ BranchId: number }>> =>
  post(WALKIN_ENDPOINTS.saveFootfall, params);

/** Today in the caller's stores against the same weekday last week. */
export const fetchWalkInToday = (): Promise<{ totals: WalkInTotals | null; stores: WalkInStoreToday[] }> =>
  post<{ totals: WalkInTotals | null; stores: WalkInStoreToday[] }>(WALKIN_ENDPOINTS.today, {}).then((b) => ({
    totals: b?.data?.totals ?? null,
    stores: b?.data?.stores ?? [],
  }));
