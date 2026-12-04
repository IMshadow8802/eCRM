// Realtime client — socket.io wiring for the web app.
//
// PRINCIPLE (see ./contract.js): events carry INVALIDATIONS, never data.
// On EVENT_INVALIDATE we only invalidate TanStack queries; the refetch goes
// through the REST layer, which applies every permission rule exactly once.
//
// GRACEFUL DEGRADATION: if the socket never connects the app behaves exactly
// as it does today — nothing here throws or blocks render.

import { useEffect, useRef } from "react";
import { io } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";
import { Box } from "@mui/material";
import { create } from "zustand";

import useAuthStore from "../stores/useAuthStore";
import useWorkspaceStore from "../stores/useWorkspaceStore";
import {
  EVENT_INVALIDATE,
  EVENT_WORKSPACE_JOIN,
  EVENT_WORKSPACE_LEAVE,
  SCOPES,
} from "./contract";
import { dragGuard } from "./dragGuard";
import { isSessionCode, requestReauth } from "../utils/reauth";
import { refreshAccess } from "../utils/refreshAccess";

// Connection status for the header pill.
// "idle"    = never connected yet (show nothing — never alarm on first load)
// "live"    = connected
// "offline" = connection lost AFTER a successful connect
export const useSocketStatus = create(() => ({ status: "idle" }));

/**
 * Derive where the socket connects from the Central-resolved API base, dev and
 * prod alike: "https://shadowcodes.in/CRM" splits into origin
 * "https://shadowcodes.in" + path "/CRM/socket.io" (nginx strips the prefix
 * before the backend sees the request, so the prefix lives in `path`).
 * No company bound yet (login page before the code step) → null, no socket.
 */
export function deriveSocketTarget(apiBaseUrl) {
  if (!apiBaseUrl) return null;
  const parsed = new URL(apiBaseUrl);
  const prefix = parsed.pathname.replace(/\/+$/, "");
  return { url: parsed.origin, path: `${prefix}/socket.io` };
}

// Scope → queryKey prefixes to invalidate. Two key families coexist:
// TaskDetailModal nests under ["task", taskId, ...] (covered by the
// ["task", taskId] prefix — TanStack prefix-matches), while the
// useTaskData.jsx hooks use FLAT keys ("taskComments"/"taskChecklist"/
// "taskTimeEntries") that a nested prefix never matches — list both.
export const SCOPE_INVALIDATIONS = {
  [SCOPES.TASK_LIST]: () => [["tasks"], ["tasks-all"], ["kanban-columns"]],
  [SCOPES.TASK_DETAIL]: ({ taskId }) => [
    ["task", taskId],
    ["taskChecklist", taskId],
    ["taskTimeEntries", taskId],
  ],
  [SCOPES.TASK_COMMENTS]: ({ taskId }) => [
    ["taskComments", taskId],
    ["task", taskId, "comments"],
  ],
  [SCOPES.WORKSPACE_MEMBERS]: () => [["workspace-members"]],
  [SCOPES.WORKSPACES]: () => [["workspaces"]],
  [SCOPES.NOTIFICATIONS]: () => [["notifications"]],
  // Nothing to refetch: the provider opens the re-sign-in dialog instead.
  [SCOPES.SESSION]: () => [],
  // Not a query: the provider re-reads access into the auth store instead.
  [SCOPES.ACCESS]: () => [],
  // My leads / complaints changed: refetch the lists and any open detail. A
  // detail that left me then answers 403/404 and its page shows recordGone.
  // module "floor" (171): a "Need help" alert I was told about changed.
  [SCOPES.RECORDS]: ({ module }) =>
    module === "floor"
      ? [["floor-alerts"]]
      : module === "leads"
        ? [["leads"], ["lead-detail"], ["followups"], ["dashboard"]]
        : [["tickets"], ["ticket-detail"], ["logged-by-me"], ["dashboard"]],
};

function joinWorkspace(socket, workspaceId) {
  if (workspaceId == null) return;
  socket.emit(EVENT_WORKSPACE_JOIN, { workspaceId }, (res) => {
    // Server verifies membership; a refusal is not a user-facing error —
    // the app simply won't get room-scoped pushes for that workspace.
    if (!res?.ok) console.warn("realtime: workspace join refused", workspaceId, res);
  });
}

/** Mounted once inside the authed tree (RootLayout). Renders nothing. */
export default function SocketProvider() {
  const queryClient = useQueryClient();
  const token = useAuthStore((s) => s.token);
  const activeWorkspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);
  const socketRef = useRef(null);

  // Socket lifecycle: connect when a token exists, tear down on logout,
  // reconnect with fresh auth when the token changes.
  useEffect(() => {
    if (!token) return undefined;

    let socket;
    try {
      const target = deriveSocketTarget(useAuthStore.getState().API_BASE_URL);
      if (!target) return undefined;
      socket = io(target.url, { path: target.path, auth: { token } });
    } catch (err) {
      // Bad URL/transport setup must never take the app down.
      console.warn("realtime: socket setup failed", err);
      return undefined;
    }
    socketRef.current = socket;
    let connectedOnce = false;

    socket.on("connect", () => {
      connectedOnce = true;
      useSocketStatus.setState({ status: "live" });
      // Blanket invalidation on EVERY connect (first and reconnects): while
      // disconnected we may have missed invalidation events, so refetch
      // everything as catch-up. Cheap at this scale; data still flows REST.
      // Defer if a board drag is in flight so the refetch doesn't re-bucket
      // the board mid-drag.
      const catchUp = () => queryClient.invalidateQueries();
      if (dragGuard.isDragging()) dragGuard.defer(catchUp);
      else catchUp();
      joinWorkspace(socket, useWorkspaceStore.getState().activeWorkspaceId);
    });

    socket.on("disconnect", () => {
      // Only flag "Offline" after a successful connect — a socket that never
      // comes up must stay silent (the app works fine without realtime).
      if (connectedOnce) useSocketStatus.setState({ status: "offline" });
    });

    // A closed session refuses the handshake with its code. Ask for a fresh
    // sign-in and stay down: the new token re-runs this effect and reconnects.
    socket.on("connect_error", (err) => {
      if (!isSessionCode(err?.message)) return;
      socket.disconnect();
      requestReauth(err.message);
    });

    socket.on(EVENT_INVALIDATE, (payload) => {
      // An admin ended this user's sessions: sign in again over the page.
      if (payload?.scope === SCOPES.SESSION) {
        requestReauth(payload.reason);
        return;
      }
      // A role/grant/office change: re-read access now (the sidebar re-renders).
      if (payload?.scope === SCOPES.ACCESS) {
        refreshAccess({ force: true });
        return;
      }
      const toKeys = SCOPE_INVALIDATIONS[payload?.scope];
      if (!toKeys) return;
      const run = () => {
        for (const queryKey of toKeys(payload)) {
          queryClient.invalidateQueries({ queryKey });
        }
      };
      // A board drag in flight? Defer so an incoming refetch can't re-bucket
      // the board mid-drag (the drop's own saveTask echoes back here).
      if (dragGuard.isDragging()) dragGuard.defer(run);
      else run();
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      useSocketStatus.setState({ status: "idle" });
    };
  }, [token, queryClient]);

  // Room membership follows the active workspace: leave the previous room,
  // join the new one. (The connect handler above re-joins after reconnects.)
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || activeWorkspaceId == null) return undefined;
    if (socket.connected) joinWorkspace(socket, activeWorkspaceId);
    return () => {
      if (socket.connected) {
        socket.emit(EVENT_WORKSPACE_LEAVE, { workspaceId: activeWorkspaceId });
      }
    };
  }, [activeWorkspaceId, token]);

  return null;
}

/**
 * Tiny "Live" / "Offline" pill for the header. Renders nothing until the
 * first successful connect, so a dead socket never alarms anyone.
 */
export function ConnectionStatus() {
  const status = useSocketStatus((s) => s.status);
  if (status === "idle") return null;
  const live = status === "live";
  const color = live ? "success.main" : "text.disabled";
  return (
    <Box
      data-testid="socket-status"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.5,
        mr: 1,
        px: 1,
        py: 0.25,
        borderRadius: 99,
        fontSize: "0.7rem",
        fontWeight: 600,
        color,
        backgroundColor: "action.hover",
      }}
    >
      <Box
        sx={{
          width: "calc(6rem / 15)",
          height: "calc(6rem / 15)",
          borderRadius: "50%",
          backgroundColor: color,
        }}
      />
      {live ? "Live" : "Offline"}
    </Box>
  );
}
