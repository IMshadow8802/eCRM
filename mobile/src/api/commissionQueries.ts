// src/api/commissionQueries.ts
// The caller's own staff commission (168). Body from
// backend/src/controllers/partnerController.js fetchMyCommissions: Status /
// FromDate / ToDate only — the person is the session's, never sent.
import { post } from "./client";
import type { StaffCommission } from "../types/api";

const COMMISSION_ENDPOINTS = { mine: "/api/partners/fetchMyCommissions" } as const;

export const fetchMyCommissions = (params: { FromDate?: string; ToDate?: string } = {}): Promise<StaffCommission[]> =>
  post<{ commissions: StaffCommission[] }>(COMMISSION_ENDPOINTS.mine, params).then((b) => b?.data?.commissions ?? []);
