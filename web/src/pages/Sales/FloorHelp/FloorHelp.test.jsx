import { describe, it, expect, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";

import renderWithProviders from "../../../test/renderWithProviders";
import { server } from "../../../test/mocks/server";
import { json, refuse } from "../../../test/supportMocks";
import useAuthStore from "../../../stores/useAuthStore";
import FloorHelp from "./FloorHelp";
import FloorAlertBanner from "../../../components/FloorAlertBanner";
import { bannerAlerts } from "../../../api/floorQueries";

export const alertRow = (over = {}) => ({
  Id: 11, BranchId: 25, BranchName: "Rohini", RaisedBy: 17, RaisedByName: "Rohit Sharma", RaisedAt: "2026-12-02T11:20:00",
  Reason: "price", Note: "10% off on the AC", WalkInId: null, WalkInName: null, L1UserId: 1, L1Name: "Me Myself",
  L2UserId: null, L2Name: null, L2At: null, L3At: null, AckBy: null, AckByName: null, AckAt: null,
  ResolvedBy: null, ResolvedByName: null, ResolvedAt: null, ResolveNote: null, Level: 1, CanAct: true, Mine: false,
  WaitingOnMe: true, AgeMin: 2, ...over,
});

function mockFloor({ alerts = [alertRow()], totals = { Alerts: 3, AvgAckMin: 1.5, Escalated: 1, StillOpen: 1 }, fail = {}, canRaise = true } = {}) {
  const cap = {};
  const route = (name, answer) => server.use(http.post(`*/api/floor/${name}`, async ({ request }) => {
    cap[name] = await request.json().catch(() => ({}));
    if (fail[name]) return refuse(fail[name], 409);
    return json(answer());
  }));
  route("fetch", () => ({ alerts, canRaise }));
  route("report", () => ({ stores: [], totals }));
  route("raise", () => ({ Id: 12 }));
  route("ack", () => ({ Id: 11 }));
  route("resolve", () => ({ Id: 11 }));
  return cap;
}

const FLOOR_MENU = [{ menuid: 9, parentid: 0, description: "Floor help", route: "/sales/floor-help", permissions: { canView: true } }];
const as = (leads = { view: true, add: true }) => useAuthStore.setState({
  isAuthenticated: true, token: null, UserId: 1, user: { UserId: 1 }, access: { isAdmin: false, modules: { leads } }, menuRights: FLOOR_MENU,
});

describe("Floor help board", () => {
  beforeEach(() => as());

  it("shows the strip and the alerts with the actions first; acknowledge posts the id", async () => {
    const cap = mockFloor({ alerts: [alertRow(), alertRow({ Id: 12, RaisedByName: "Asha", ResolvedAt: "2026-12-02T10:00:00", ResolvedByName: "Me Myself", ResolveNote: "gave 5%", WaitingOnMe: false })] });
    renderWithProviders(<FloorHelp />);
    const row = (await screen.findByText("Rohit Sharma")).closest("tr");
    expect(row.querySelector("td")).toContainElement(within(row).getByTestId("ack-alert-11"));
    expect(within(row).getByText("Price approval")).toBeInTheDocument();
    expect(within(row).getByText("Waiting · Manager")).toBeInTheDocument();
    const done = screen.getByText("Asha").closest("tr");
    expect(within(done).queryByTestId("resolve-alert-12")).toBeNull();
    expect(within(done).getByText(/gave 5%/)).toBeInTheDocument();
    const strip = await screen.findByTestId("floor-strip");
    await waitFor(() => expect(within(strip).getByText("1.5")).toBeInTheDocument());
    const user = userEvent.setup();
    await user.click(within(row).getByTestId("ack-alert-11"));
    await waitFor(() => expect(cap.ack).toEqual({ Id: 11 }));
  });

  it("resolves with an optional note", async () => {
    const cap = mockFloor({ alerts: [alertRow({ AckAt: "2026-12-02T11:21:00", AckBy: 1, AckByName: "Me Myself" })] });
    const user = userEvent.setup();
    renderWithProviders(<FloorHelp />);
    await user.click(await screen.findByTestId("resolve-alert-11"));
    await user.type(await screen.findByTestId("remarks-input"), "gave 5%");
    await user.click(screen.getByTestId("remarks-submit"));
    await waitFor(() => expect(cap.resolve).toEqual({ Id: 11, Note: "gave 5%" }));
  });

  it("Need help: needs a reason, 'other' needs a note, then posts", async () => {
    const cap = mockFloor({ alerts: [] });
    const user = userEvent.setup();
    renderWithProviders(<FloorHelp />);
    await user.click(screen.getByTestId("need-help-btn"));
    await user.click(await screen.findByTestId("help-send"));
    expect(screen.getByTestId("help-error")).toHaveTextContent("Pick what you need help with");
    await user.click(screen.getByRole("radio", { name: "Something else" }));
    await user.click(screen.getByTestId("help-send"));
    expect(screen.getByTestId("help-error")).toHaveTextContent("Say what you need help with");
    await user.click(screen.getByRole("radio", { name: "Stock check" }));
    await user.click(screen.getByTestId("help-send"));
    await waitFor(() => expect(cap.raise).toEqual({ Reason: "stock", Note: null }));
    await waitFor(() => expect(screen.queryByTestId("raise-help-modal")).toBeNull());
  });

  it("shows the server's refusal in the form and keeps it open", async () => {
    mockFloor({ alerts: [], fail: { raise: "You asked for help a moment ago; it is on its way" } });
    const user = userEvent.setup();
    renderWithProviders(<FloorHelp />);
    await user.click(screen.getByTestId("need-help-btn"));
    await user.click(await screen.findByRole("radio", { name: "Price approval" }));
    await user.click(screen.getByTestId("help-send"));
    expect(await screen.findByTestId("help-error")).toHaveTextContent("a moment ago");
  });

  it("no leads add: no Need help button", async () => {
    as({ view: true, add: false });
    mockFloor({ alerts: [] });
    renderWithProviders(<FloorHelp />);
    expect(screen.queryByTestId("need-help-btn")).toBeNull();
  });

  it("head office (server says canRaise false): no Need help button, the board still shows", async () => {
    as();
    mockFloor({ canRaise: false });
    renderWithProviders(<FloorHelp />);
    expect(await screen.findByText("Rohit Sharma")).toBeInTheDocument();
    expect(screen.queryByTestId("need-help-btn")).toBeNull();
  });
});

describe("FloorActions", () => {
  beforeEach(() => as());

  it("my own ask: only Resolve (withdraw), no acknowledge; someone else's I cannot act on: nothing", async () => {
    mockFloor({ alerts: [alertRow({ Id: 21, Mine: true, CanAct: false, WaitingOnMe: false, RaisedByName: "Myself" }),
      alertRow({ Id: 22, Mine: false, CanAct: false, WaitingOnMe: false, RaisedByName: "Stranger" })] });
    renderWithProviders(<FloorHelp />);
    const mine = (await screen.findByText("Myself")).closest("tr");
    expect(within(mine).queryByTestId("ack-alert-21")).toBeNull();
    expect(within(mine).getByTestId("resolve-alert-21")).toBeInTheDocument();
    const other = screen.getByText("Stranger").closest("tr");
    expect(within(other).queryByTestId("resolve-alert-22")).toBeNull();
  });

  it("a refused acknowledge shows the server's sentence", async () => {
    mockFloor({ fail: { ack: "Someone is already on it" } });
    const user = userEvent.setup();
    renderWithProviders(<FloorHelp />);
    await user.click(await screen.findByTestId("ack-alert-11"));
    expect(await screen.findByText("Someone is already on it")).toBeInTheDocument();
  });

  it("a refused resolve keeps the note open", async () => {
    mockFloor({ fail: { resolve: "This alert is already resolved" } });
    const user = userEvent.setup();
    renderWithProviders(<FloorHelp />);
    await user.click(await screen.findByTestId("resolve-alert-11"));
    await user.click(await screen.findByTestId("remarks-submit"));
    expect(await screen.findByText("This alert is already resolved")).toBeInTheDocument();
    expect(screen.getByTestId("remarks-modal")).toBeInTheDocument();
  });
});

describe("FloorAlertBanner", () => {
  beforeEach(() => as());

  it("shows alerts waiting on me and ones I took; not others", async () => {
    mockFloor({ alerts: [alertRow(), alertRow({ Id: 13, WaitingOnMe: false, RaisedByName: "Elsewhere" }), alertRow({ Id: 14, WaitingOnMe: false, AckAt: "x", AckBy: 1, RaisedByName: "Taken" })] });
    renderWithProviders(<FloorAlertBanner />);
    expect(await screen.findByTestId("floor-banner-11")).toHaveTextContent("Help needed · Rohini · Rohit Sharma · Price approval");
    expect(screen.getByTestId("floor-banner-14")).toHaveTextContent("You are helping");
    expect(screen.queryByTestId("floor-banner-13")).toBeNull();
    // words, not faint icons, in the banner (seen live: two tiny ghost icons)
    expect(screen.getByTestId("ack-alert-11")).toHaveTextContent("I'm coming");
    expect(screen.getByTestId("resolve-alert-11")).toHaveTextContent("Resolve");
    expect(screen.queryByTestId("ack-alert-14")).toBeNull();
  });

  it("banner: my own open ask (if it ever lands there) says Withdraw and resolves with a note", async () => {
    mockFloor({ alerts: [alertRow({ Id: 15, WaitingOnMe: true, Mine: true, CanAct: false })] });
    renderWithProviders(<FloorAlertBanner />);
    const btn = await screen.findByTestId("resolve-alert-15");
    expect(btn).toHaveTextContent("Withdraw");
    expect(screen.queryByTestId("ack-alert-15")).toBeNull();
    await userEvent.click(btn);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("renders nothing and fetches nothing without the floor-help menu", async () => {
    useAuthStore.setState({ menuRights: [] });
    const cap = mockFloor();
    renderWithProviders(<FloorAlertBanner />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("floor-banner")).toBeNull();
    expect(cap.fetch).toBeUndefined();
  });

  it("bannerAlerts drops resolved rows", () => {
    expect(bannerAlerts([alertRow({ ResolvedAt: "x" })], 1)).toEqual([]);
    expect(bannerAlerts(undefined, 1)).toEqual([]);
  });
});
