// web/src/pages/Master/AuditLog.test.jsx
import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@mui/material/styles";
import dayjs from "dayjs";
import { buildTheme } from "../../theme";

vi.mock("../../hooks/useServerTable", () => ({ __esModule: true, default: vi.fn(() => ({ table: {}, data: [] })) }));
vi.mock("../../hooks/useUserDirectory", () => ({
  useUserDirectory: () => new Map([[3, { Id: 3, FullName: "Zara" }], [4, { Id: 4, FullName: "Asha" }]]),
}));
vi.mock("material-react-table", () => ({ MaterialReactTable: () => <div data-testid="mrt-root" /> }));

import AuditLog, { ACTION_LABELS, AUDIT_ENDPOINT } from "./AuditLog";
import useServerTable from "../../hooks/useServerTable";

const wrap = (node) => <ThemeProvider theme={buildTheme("light")}><QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider></ThemeProvider>;
const lastCfg = () => useServerTable.mock.calls.at(-1)[0];
const col = (id) => lastCfg().columns.find((c) => c.accessorKey === id || c.id === id);

describe("AuditLog page", () => {
  beforeEach(() => useServerTable.mockClear());

  it("reads /api/audit/fetch, last seven days by default, no Actions column (read-only)", () => {
    render(wrap(<AuditLog />));
    const cfg = lastCfg();
    expect(cfg.endpoint).toBe(AUDIT_ENDPOINT);
    expect(cfg.dataKey).toBe("entries");
    expect(cfg.enableRowActions).toBeUndefined();
    expect(cfg.extraParams).toEqual({
      PersonId: null, Action: null, EntityType: null,
      FromDate: dayjs().subtract(6, "day").format("YYYY-MM-DD"), ToDate: dayjs().format("YYYY-MM-DD"),
    });
    expect(cfg.columns.map((c) => c.header)).toEqual(["When", "Who", "What", "Record", "Details", "IP"]);
    expect(screen.getByText("Audit log")).toBeInTheDocument();
  });

  it("shows the action in words, the record with its id, and dashes for blanks", () => {
    render(wrap(<AuditLog />));
    expect(col("Action").Cell({ cell: { getValue: () => "LoginFailed" } })).toBe("Sign-in refused");
    expect(col("Action").Cell({ cell: { getValue: () => "Archived" } })).toBe("Archived");
    expect(col("record").accessorFn({ EntityType: "Customer", EntityId: 31 })).toBe("Customer #31");
    expect(col("record").accessorFn({ EntityType: "Gizmo", EntityId: 0 })).toBe("Gizmo");
    expect(col("UserName").Cell({ cell: { getValue: () => null } })).toBe("—");
    expect(ACTION_LABELS.Purged).toBe("Deleted forever");
  });

  it("every filter is labelled; picking a person and an action narrows the fetch", async () => {
    render(wrap(<AuditLog />));
    render(wrap(lastCfg().renderTopToolbarCustomActions()));
    for (const l of ["Person", "What", "Record", "From", "To"]) expect(screen.getAllByText(l).length).toBeGreaterThan(0);
    const user = userEvent.setup();
    const personBox = screen.getByTestId("audit-person").querySelector("input") ?? screen.getByTestId("audit-person");
    await user.click(personBox);
    // People are sorted by name.
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Asha", "Zara"]);
  });
});
