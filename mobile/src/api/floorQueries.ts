// src/api/floorQueries.ts
// "Need help" on the shop floor (171). Bodies from
// backend/src/controllers/floorController.js. Who may see or act on an alert
// is the server's answer (the ReportsTo chain + admins); nothing here filters.
import { post } from "./client";
import type { ApiEnvelope, FloorAlert, FloorReason } from "../types/api";

const FLOOR_ENDPOINTS = {
  raise: "/api/floor/raise",
  fetch: "/api/floor/fetch",
  ack: "/api/floor/ack",
  resolve: "/api/floor/resolve",
} as const;

/** Open alerts (any day) + today's resolved ones the caller may see. */
export const fetchFloorAlerts = (): Promise<ApiEnvelope<{ alerts: FloorAlert[]; canRaise?: boolean | null }>> => post(FLOOR_ENDPOINTS.fetch, {});

/** For the caller's home showroom; the server tells their manager (or the admins). */
export const raiseFloorAlert = (params: { Reason: FloorReason; Note: string | null }): Promise<ApiEnvelope<{ Id: number }>> =>
  post(FLOOR_ENDPOINTS.raise, params);

/** "I'm coming": stops the escalation. */
export const ackFloorAlert = (Id: number): Promise<ApiEnvelope<{ Id: number }>> => post(FLOOR_ENDPOINTS.ack, { Id });

export const resolveFloorAlert = (Id: number, Note: string | null): Promise<ApiEnvelope<{ Id: number }>> =>
  post(FLOOR_ENDPOINTS.resolve, { Id, Note });
