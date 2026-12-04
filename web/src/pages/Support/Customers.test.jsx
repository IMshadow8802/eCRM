// web/src/pages/Support/Customers.test.jsx
import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@mui/material/styles";
import { buildTheme } from "../../theme";

const FIXTURE_CUSTOMERS = [
  { Id: 3, Name: "Acme Corp", ContactPerson: "Gurpreet", Mobile: "9990001111", City: "Pune", OpenTickets: 1, TotalTickets: 3, LastTicketAt: "2026-09-15T10:00:00Z" },
];
const defaultTable = () => ({
  table: { __options: { data: FIXTURE_CUSTOMERS } },
  data: FIXTURE_CUSTOMERS, isLoading: false, isFetching: false, error: null, refetch: vi.fn(), totalRecords: 1,
});
vi.mock("notistack", async () => ({ ...(await vi.importActual("notistack")), enqueueSnackbar: vi.fn() }));
vi.mock("../../hooks/useServerTable", () => ({ __esModule: true, default: vi.fn(() => defaultTable()) }));
vi.mock("material-react-table", () => ({
  MaterialReactTable: ({ table }) => (
    <div data-testid="mrt-root">
      {(table?.__options?.data ?? []).map((row) => <div key={row.Id} data-testid={`customer-row-${row.Id}`}>{row.Name}</div>)}
    </div>
  ),
}));
vi.mock("./CustomerFormModal", () => ({
  __esModule: true,
  default: ({ open, customer }) => (open ? <div data-testid="customer-form-modal">{customer?.Id ?? "new"}</div> : null),
}));
vi.mock("./CustomerDetailModal", () => ({
  __esModule: true,
  default: ({ open, customerId, onEdit }) =>
    open ? (
      <div data-testid="customer-detail-modal">
        <span>customer:{customerId}</span>
        <button type="button" onClick={() => onEdit({ Id: customerId, Name: "Acme Corp" })}>edit-from-detail</button>
      </div>
    ) : null,
}));

import Customers from "./Customers";
import useServerTable from "../../hooks/useServerTable";
import useAuthStore from "../../stores/useAuthStore";
import { mockCustomerEndpoints } from "../../test/supportMocks";
import { waitFor } from "@testing-library/react";

const renderPage = (route) => render(
  <ThemeProvider theme={buildTheme("light")}><QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={route ? [route] : undefined}><Customers /></MemoryRouter></QueryClientProvider></ThemeProvider>,
);
const lastCfg = () => useServerTable.mock.calls.at(-1)[0];
const cellOf = (key) => lastCfg().columns.find((c) => c.accessorKey === key).Cell;
const withTheme = (node) => render(<ThemeProvider theme={buildTheme("light")}>{node}</ThemeProvider>);

describe("Customers page", () => {
  beforeEach(() => { useServerTable.mockReset(); useServerTable.mockImplementation(defaultTable); useAuthStore.setState({ access: { isAdmin: true } }); });

  it("wires useServerTable to fetchCustomers with the spec columns, keyed by Id", () => {
    renderPage();
    const cfg = lastCfg();
    expect(cfg.endpoint).toBe("/api/customers/fetchCustomers");
    expect(cfg.dataKey).toBe("customers");
    expect(cfg.queryKey).toBe("customers");
    expect(cfg.getRowId({ Id: 3 })).toBe(3);
    expect(cfg.columns.map((c) => c.accessorKey)).toEqual([
      "Name", "ContactPerson", "Mobile", "City", "OpenTickets", "TotalTickets", "LastTicketAt",
    ]);
    expect(screen.getByTestId("customer-row-3")).toHaveTextContent("Acme Corp");
  });

  it("a marked number carries its dot in the Mobile cell", () => {
    renderPage();
    withTheme(cellOf("Mobile")({ cell: { getValue: () => "9990001111" }, row: { original: { PhoneMark: "dnc" } } }));
    expect(screen.getByTestId("phone-mark-dot")).toHaveAttribute("aria-label", "Do not call");
  });

  it("adds an Office column only when the rows span more than one office", () => {
    renderPage();
    expect(lastCfg().columns.some((c) => c.accessorKey === "BranchName")).toBe(false);
    useServerTable.mockImplementation(() => ({
      table: { __options: { data: FIXTURE_CUSTOMERS } },
      data: [{ ...FIXTURE_CUSTOMERS[0], BranchId: 1 }, { ...FIXTURE_CUSTOMERS[0], Id: 4, BranchId: 2 }],
      isLoading: false, isFetching: false, error: null, refetch: vi.fn(), totalRecords: 2,
    }));
    renderPage();
    const office = lastCfg().columns.find((c) => c.accessorKey === "BranchName");
    expect(office.header).toBe("Office");
    expect(office.Cell({ cell: { getValue: () => null } })).toBe("—");
    expect(office.Cell({ cell: { getValue: () => "Pune" } })).toBe("Pune");
  });

  it("renders the cells with readable fallbacks", () => {
    renderPage();
    expect(cellOf("ContactPerson")({ cell: { getValue: () => null } })).toBe("—");
    expect(cellOf("Mobile")({ cell: { getValue: () => "9990001111" } })).toBe("9990001111");
    expect(cellOf("City")({ cell: { getValue: () => null } })).toBe("—");
    expect(cellOf("TotalTickets")({ cell: { getValue: () => null } })).toBe(0);
    expect(cellOf("LastTicketAt")({ cell: { getValue: () => "2026-09-15T10:00:00Z" } })).toBe("15-09-2026");
    expect(cellOf("LastTicketAt")({ cell: { getValue: () => null } })).toBe("—");

    withTheme(cellOf("OpenTickets")({ cell: { getValue: () => 2 } }));
    expect(screen.getByTestId("open-count-chip")).toHaveTextContent("2");
    withTheme(cellOf("OpenTickets")({ cell: { getValue: () => 0 } }));
    expect(screen.getAllByTestId("open-count-chip")[1]).toHaveTextContent("0");
  });

  it("New Customer opens the form; a row click opens the detail modal", async () => {
    renderPage();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("new-customer-btn"));
    expect(screen.getByTestId("customer-form-modal")).toHaveTextContent("new");

    lastCfg().muiTableBodyRowProps({ row: { original: { Id: 3 } } }).onClick();
    expect(await screen.findByTestId("customer-detail-modal")).toHaveTextContent("customer:3");
  });

  it("row actions: the eye opens the detail, the pencil opens the editor with the row", async () => {
    renderPage();
    withTheme(lastCfg().renderRowActions({ row: { original: FIXTURE_CUSTOMERS[0] } }));
    const user = userEvent.setup();
    expect(screen.getByTestId("view-customer-3")).toHaveAttribute("data-tone", "primary");
    await user.click(screen.getByTestId("view-customer-3"));
    expect(await screen.findByTestId("customer-detail-modal")).toHaveTextContent("customer:3");
    await user.click(screen.getByTestId("edit-customer-3"));
    expect(await screen.findByTestId("customer-form-modal")).toHaveTextContent("3");
  });

  // TicketDetail's "N previous complaints" link lands here with the id in the URL.
  it("?customerId= opens that customer's detail on mount, and Edit from there swaps to the form", async () => {
    renderPage("/support/customers?customerId=3");
    expect(screen.getByTestId("customer-detail-modal")).toHaveTextContent("customer:3");
    await userEvent.setup().click(screen.getByText("edit-from-detail"));
    expect(screen.queryByTestId("customer-detail-modal")).toBeNull();
    expect(screen.getByTestId("customer-form-modal")).toHaveTextContent("3");
  });

  it("ignores a non-numeric customerId", () => {
    renderPage("/support/customers?customerId=abc");
    expect(screen.queryByTestId("customer-detail-modal")).toBeNull();
  });

  // F4 regression: complaint counts used to be drawn for everyone; without
  // complaints View the columns are not there at all.
  it("F4 regression: a user without complaints view sees no complaint columns", () => {
    useAuthStore.setState({ access: { isAdmin: false, modules: { customers: { view: true } } } });
    renderPage();
    expect(lastCfg().columns.map((c) => c.accessorKey)).toEqual(["Name", "ContactPerson", "Mobile", "City"]);
  });

  it("a user with complaints view sees the counts the server sends", () => {
    useAuthStore.setState({ access: { isAdmin: false, modules: { customers: { view: true }, complaints: { view: true } } } });
    renderPage();
    expect(lastCfg().columns.map((c) => c.accessorKey)).toContain("OpenTickets");
  });
});

describe("Customers recycle bin (170, admin only)", () => {
  beforeEach(() => { useServerTable.mockReset(); useServerTable.mockImplementation(defaultTable); useAuthStore.setState({ access: { isAdmin: true } }); });
  const toolbar = () => withTheme(lastCfg().renderTopToolbarCustomActions());
  const actions = (row = FIXTURE_CUSTOMERS[0]) => withTheme(lastCfg().renderRowActions({ row: { original: row } }));

  it("lists active customers by default; Show deleted asks for IsActive 0 and swaps the actions", async () => {
    renderPage();
    expect(lastCfg().extraParams).toEqual({ IsActive: 1 });
    toolbar();
    fireEvent.click(screen.getByTestId("show-deleted-customers"));
    await waitFor(() => expect(lastCfg().extraParams).toEqual({ IsActive: 0 }));
    // A deleted row opens nothing on click.
    expect(lastCfg().muiTableBodyRowProps({ row: { original: { Id: 3 } } }).onClick).toBeUndefined();
    actions();
    expect(screen.getByTestId("restore-customer-3")).toHaveAttribute("data-tone", "success");
    expect(screen.getByTestId("purge-customer-3")).toHaveAttribute("data-tone", "error");
    expect(screen.queryByTestId("edit-customer-3")).toBeNull();
  });

  it("the bin shows when each customer was deleted; the live list has no such column", async () => {
    renderPage();
    const headers = () => lastCfg().columns.map((c) => c.header);
    expect(headers()).not.toContain("Deleted on");
    toolbar();
    fireEvent.click(screen.getByTestId("show-deleted-customers"));
    await waitFor(() => expect(headers()).toContain("Deleted on"));
    const col = lastCfg().columns.find((c) => c.header === "Deleted on");
    expect(col.Cell({ cell: { getValue: () => "2026-12-02T09:16:39" } })).toBe("02-12-2026");
    expect(col.Cell({ cell: { getValue: () => null } })).toBe("—");
    const by = lastCfg().columns.find((c) => c.header === "Deleted by");
    expect(by.Cell({ cell: { getValue: () => "Super Admin" } })).toBe("Super Admin");
    expect(by.Cell({ cell: { getValue: () => null } })).toBe("—");
    expect(headers().indexOf("Deleted by")).toBe(headers().indexOf("Deleted on") + 1);
  });

  it("Delete asks first, then moves the customer to the bin", async () => {
    const cap = mockCustomerEndpoints();
    renderPage();
    actions();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("delete-customer-3"));
    expect(await screen.findByText(/moves to the recycle bin/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(cap.delete).toEqual({ Id: 3 }));
  });

  it("Restore posts at once; Delete forever only after the confirm", async () => {
    const cap = mockCustomerEndpoints();
    renderPage();
    toolbar();
    const user = userEvent.setup();
    fireEvent.click(screen.getByTestId("show-deleted-customers"));
    await waitFor(() => expect(lastCfg().extraParams).toEqual({ IsActive: 0 }));
    actions();
    await user.click(screen.getByTestId("restore-customer-3"));
    await waitFor(() => expect(cap.restore).toEqual({ Id: 3 }));
    await user.click(screen.getByTestId("purge-customer-3"));
    expect(await screen.findByText(/cannot be undone/)).toBeInTheDocument();
    expect(cap.purge).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Delete forever" }));
    await waitFor(() => expect(cap.purge).toEqual({ Id: 3 }));
  });

  it("a non-admin gets no Show deleted switch and no Delete action", () => {
    useAuthStore.setState({ access: { isAdmin: false, modules: { customers: { view: true, edit: true, delete: true } } } });
    renderPage();
    expect(lastCfg().renderTopToolbarCustomActions()).toBeNull();
    actions();
    expect(screen.queryByTestId("delete-customer-3")).toBeNull();
  });
});
