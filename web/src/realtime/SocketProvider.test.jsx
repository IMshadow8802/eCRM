import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// ---- socket.io-client mock: capture the last socket + its handlers ----
const sockets = [];
const ioMock = vi.fn((url, opts) => {
  const handlers = {};
  const socket = {
    url,
    opts,
    connected: false,
    on: vi.fn((event, cb) => {
      handlers[event] = cb;
      return socket;
    }),
    emit: vi.fn(),
    disconnect: vi.fn(() => {
      socket.connected = false;
    }),
    removeAllListeners: vi.fn(),
    handlers,
    // test helper: simulate the server accepting the connection
    fireConnect() {
      socket.connected = true;
      handlers.connect?.();
    },
    fireDisconnect() {
      socket.connected = false;
      handlers.disconnect?.();
    },
  };
  sockets.push(socket);
  return socket;
});
vi.mock("socket.io-client", () => ({ io: (...args) => ioMock(...args) }));

vi.mock("../api/masterQueries", () => ({ fetchMyAccess: vi.fn() }));
import { fetchMyAccess } from "../api/masterQueries";
import { refreshAccess, resetRefreshThrottle } from "../utils/refreshAccess";
import useAuthStore from "../stores/useAuthStore";
import { resetReauthForTests } from "../utils/reauth";
import useWorkspaceStore from "../stores/useWorkspaceStore";
import SocketProvider, {
  ConnectionStatus,
  SCOPE_INVALIDATIONS,
  deriveSocketTarget,
  useSocketStatus,
} from "./SocketProvider";
import {
  EVENT_INVALIDATE,
  EVENT_WORKSPACE_JOIN,
  EVENT_WORKSPACE_LEAVE,
  SCOPES,
} from "./contract";

const lastSocket = () => sockets[sockets.length - 1];

let queryClient;
const renderProvider = () => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.spyOn(queryClient, "invalidateQueries");
  return render(
    <QueryClientProvider client={queryClient}>
      <SocketProvider />
    </QueryClientProvider>,
  );
};

// A socket needs a bound company as well as a token — the target is derived
// from the Central-resolved API base, in tests as in dev and prod.
const loginWith = (token = "jwt-abc") =>
  act(() => {
    useAuthStore.setState({ token, isAuthenticated: true, API_BASE_URL: "https://shadowcodes.in/CRM" });
  });

describe("deriveSocketTarget", () => {
  it("splits the API base into origin + prefixed socket path (dev and prod alike)", () => {
    expect(deriveSocketTarget("https://shadowcodes.in/CRM")).toEqual({
      url: "https://shadowcodes.in",
      path: "/CRM/socket.io",
    });
  });

  it("no company bound yet → null, so the provider opens nothing", () => {
    expect(deriveSocketTarget(null)).toBeNull();
    expect(deriveSocketTarget(undefined)).toBeNull();
  });

  it("base with trailing slash and no prefix both normalise", () => {
    expect(deriveSocketTarget("https://shadowcodes.in/CRM/")).toEqual({
      url: "https://shadowcodes.in",
      path: "/CRM/socket.io",
    });
    expect(deriveSocketTarget("https://api.example.com")).toEqual({
      url: "https://api.example.com",
      path: "/socket.io",
    });
  });
});

describe("SocketProvider", () => {
  beforeEach(() => {
    sockets.length = 0;
    ioMock.mockClear();
    resetReauthForTests();
    act(() => {
      useAuthStore.setState({ token: null, isAuthenticated: false, reauth: null, user: { Id: 1, Username: "alice" } });
      useWorkspaceStore.getState().clearActiveWorkspace();
      useSocketStatus.setState({ status: "idle" });
    });
  });

  it("does not connect when logged out", () => {
    renderProvider();
    expect(ioMock).not.toHaveBeenCalled();
  });

  it("connects with the token from the auth store", () => {
    loginWith("jwt-123");
    renderProvider();
    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(lastSocket().opts).toMatchObject({ auth: { token: "jwt-123" } });
  });

  it("disconnects on logout and reconnects with a new token", () => {
    loginWith("jwt-1");
    renderProvider();
    const first = lastSocket();

    act(() => {
      useAuthStore.setState({ token: "jwt-2" });
    });
    expect(first.disconnect).toHaveBeenCalled();
    expect(lastSocket().opts.auth.token).toBe("jwt-2");

    const second = lastSocket();
    act(() => {
      useAuthStore.getState().logout();
    });
    expect(second.disconnect).toHaveBeenCalled();
    expect(ioMock).toHaveBeenCalledTimes(2); // no third socket after logout
  });

  it("blanket-invalidates on every connect, including reconnects", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();

    act(() => socket.fireConnect());
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith();

    queryClient.invalidateQueries.mockClear();
    act(() => socket.fireDisconnect());
    act(() => socket.fireConnect()); // reconnect
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith();
  });

  it("joins the active workspace room on connect (with ack warning on refusal)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    act(() => {
      useWorkspaceStore.getState().setActiveWorkspace({ Id: 7, Type: "shared" });
    });
    loginWith();
    renderProvider();
    const socket = lastSocket();
    act(() => socket.fireConnect());

    const joinCall = socket.emit.mock.calls.find(
      (c) => c[0] === EVENT_WORKSPACE_JOIN,
    );
    expect(joinCall[1]).toEqual({ workspaceId: 7 });
    // fire the ack with a refusal → console.warn, no throw
    joinCall[2]({ ok: false });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("leaves the previous room and joins the new one on workspace change", () => {
    act(() => {
      useWorkspaceStore.getState().setActiveWorkspace({ Id: 1 });
    });
    loginWith();
    renderProvider();
    const socket = lastSocket();
    act(() => socket.fireConnect());
    socket.emit.mockClear();

    act(() => {
      useWorkspaceStore.getState().setActiveWorkspace({ Id: 2 });
    });
    expect(socket.emit).toHaveBeenCalledWith(EVENT_WORKSPACE_LEAVE, {
      workspaceId: 1,
    });
    expect(socket.emit).toHaveBeenCalledWith(
      EVENT_WORKSPACE_JOIN,
      { workspaceId: 2 },
      expect.any(Function),
    );
  });

  it("routes every contract scope to the right queryKeys", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    const payload = { workspaceId: 5, taskId: 42 };

    // iterate the shipped map — every contract scope must be covered
    expect(Object.keys(SCOPE_INVALIDATIONS).sort()).toEqual(
      Object.values(SCOPES).sort(),
    );

    for (const scope of Object.values(SCOPES)) {
      queryClient.invalidateQueries.mockClear();
      act(() => socket.handlers[EVENT_INVALIDATE]({ scope, ...payload }));
      const expected = SCOPE_INVALIDATIONS[scope](payload);
      expect(queryClient.invalidateQueries.mock.calls.map((c) => c[0])).toEqual(
        expected.map((queryKey) => ({ queryKey })),
      );
    }
  });

  it("an access event re-reads access at once, bypassing the focus throttle", async () => {
    const rights = [{ menuid: 3, parentid: 0, description: "Leads", route: "/leads" }];
    fetchMyAccess.mockReset();
    fetchMyAccess.mockResolvedValue({ data: { data: { access: { isAdmin: false, modules: { leads: {} } }, permissions: { rawPermissions: rights } } } });
    resetRefreshThrottle();
    useAuthStore.setState({ access: { isAdmin: false, modules: {} } });
    await refreshAccess(); // a focus refresh just ran: the throttle is now closed
    expect(fetchMyAccess).toHaveBeenCalledTimes(1);
    useAuthStore.setState({ menuRights: [] });
    loginWith();
    renderProvider();
    queryClient.invalidateQueries.mockClear();
    await act(async () => lastSocket().handlers[EVENT_INVALIDATE]({ scope: SCOPES.ACCESS }));
    expect(fetchMyAccess).toHaveBeenCalledTimes(2);
    expect(useAuthStore.getState().menuRights).toEqual(rights);
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
  });

  it("a session event opens the re-sign-in dialog instead of refetching", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    queryClient.invalidateQueries.mockClear();
    act(() => socket.handlers[EVENT_INVALIDATE]({ scope: SCOPES.SESSION, reason: "SESSION_FORCED" }));
    expect(useAuthStore.getState().reauth).toEqual({ code: "SESSION_FORCED", username: "alice" });
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
  });

  it("a handshake refused for a closed session asks to sign in and stays down", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    act(() => socket.handlers.connect_error(new Error("SESSION_EXPIRED")));
    expect(socket.disconnect).toHaveBeenCalled();
    expect(useAuthStore.getState().reauth?.code).toBe("SESSION_EXPIRED");

    // A fresh token (the re-sign-in) brings a fresh socket.
    loginWith("jwt-fresh");
    expect(lastSocket()).not.toBe(socket);
    expect(lastSocket().opts.auth).toEqual({ token: "jwt-fresh" });
  });

  it("other connect errors are left to socket.io's own retry", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    act(() => socket.handlers.connect_error(new Error("xhr poll error")));
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(useAuthStore.getState().reauth).toBeNull();
  });

  it("shipped map targets the keys this codebase actually uses", () => {
    const p = { workspaceId: 5, taskId: 42 };
    expect(SCOPE_INVALIDATIONS[SCOPES.TASK_LIST](p)).toEqual([
      ["tasks"],
      ["tasks-all"],
      ["kanban-columns"],
    ]);
    // Regression: useTaskData.jsx uses FLAT keys ("taskComments",
    // "taskChecklist", "taskTimeEntries") — the old nested-only keys
    // (["task", id, "comments"]) never matched them, so live comment/
    // checklist/time updates were dead for those hooks.
    expect(SCOPE_INVALIDATIONS[SCOPES.TASK_DETAIL](p)).toEqual([
      ["task", 42],
      ["taskChecklist", 42],
      ["taskTimeEntries", 42],
    ]);
    expect(SCOPE_INVALIDATIONS[SCOPES.TASK_COMMENTS](p)).toEqual([
      ["taskComments", 42],
      ["task", 42, "comments"], // TaskDetailModal's nested comments key
    ]);
    expect(SCOPE_INVALIDATIONS[SCOPES.WORKSPACE_MEMBERS](p)).toEqual([
      ["workspace-members"],
    ]);
    expect(SCOPE_INVALIDATIONS[SCOPES.WORKSPACES](p)).toEqual([["workspaces"]]);
    expect(SCOPE_INVALIDATIONS[SCOPES.NOTIFICATIONS](p)).toEqual([
      ["notifications"],
    ]);
  });

  it("TASK_COMMENTS prefix-matches the flat useTaskData key (regression)", () => {
    // With the old map, invalidateQueries(["task", 42, "comments"]) could
    // never touch a query cached under ["taskComments", 42].
    const keys = SCOPE_INVALIDATIONS[SCOPES.TASK_COMMENTS]({ taskId: 42 });
    expect(keys).toContainEqual(["taskComments", 42]);
  });

  it("a records event refetches that module's lists and open details", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    const fired = () => queryClient.invalidateQueries.mock.calls.map((c) => c[0].queryKey);

    act(() => socket.handlers[EVENT_INVALIDATE]({ scope: SCOPES.RECORDS, module: "complaints" }));
    expect(fired()).toEqual([["tickets"], ["ticket-detail"], ["logged-by-me"], ["dashboard"]]);

    queryClient.invalidateQueries.mockClear();
    act(() => socket.handlers[EVENT_INVALIDATE]({ scope: SCOPES.RECORDS, module: "leads" }));
    expect(fired()).toEqual([["leads"], ["lead-detail"], ["followups"], ["dashboard"]]);

    queryClient.invalidateQueries.mockClear();
    act(() => socket.handlers[EVENT_INVALIDATE]({ scope: SCOPES.RECORDS, module: "floor" }));
    expect(fired()).toEqual([["floor-alerts"]]);
  });

  it("ignores unknown scopes and malformed payloads", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    act(() => {
      socket.handlers[EVENT_INVALIDATE]({ scope: "nope" });
      socket.handlers[EVENT_INVALIDATE](undefined);
    });
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
  });

  it("app renders fine when the socket never connects", () => {
    loginWith();
    renderProvider();
    // no connect ever fired — nothing thrown, no invalidations, status idle
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(useSocketStatus.getState().status).toBe("idle");
    expect(screen.queryByTestId("socket-status")).not.toBeInTheDocument();
  });
});

describe("ConnectionStatus", () => {
  beforeEach(() => {
    sockets.length = 0;
    act(() => {
      useAuthStore.setState({ token: null, isAuthenticated: false });
      useSocketStatus.setState({ status: "idle" });
    });
  });

  it("renders nothing before the first successful connect", () => {
    render(<ConnectionStatus />);
    expect(screen.queryByTestId("socket-status")).not.toBeInTheDocument();
  });

  it("shows Live on connect and Offline only after a lost connection", () => {
    loginWith();
    renderProvider();
    const socket = lastSocket();
    render(<ConnectionStatus />);

    act(() => socket.fireConnect());
    expect(screen.getByTestId("socket-status")).toHaveTextContent("Live");

    act(() => socket.fireDisconnect());
    expect(screen.getByTestId("socket-status")).toHaveTextContent("Offline");
  });
});
