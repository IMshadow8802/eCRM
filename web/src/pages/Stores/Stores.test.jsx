import { describe, it, expect, beforeEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { Route, Routes, useLocation } from "react-router-dom";

import renderWithProviders from "../../test/renderWithProviders";
import { server } from "../../test/mocks/server";
import { json, refuse } from "../../test/supportMocks";
import useAuthStore from "../../stores/useAuthStore";
import Stores from "./Stores";

const days = (id) => ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]
  .map((Day, i) => ({ BranchId: id, Day, Footfall: i, WalkIns: i, Bills: 0, Revenue: 0 }));
const store = (over = {}) => ({
  BranchId: 25, BranchName: "EP Rohini", ParentId: 2, ParentName: "Delhi", Pincode: "110085", Address: "Rohini, Delhi 110085",
  Latitude: 28.69911, Longitude: 77.11866, Ownership: "company", Managers: "Gaurav Juneja", StaffCount: 3,
  Footfall: 97, WalkIns: 97, DoorCount: 97, CapturedPct: 100, Bills: 56, Revenue: 5476560,
  Footfall7: 112, WalkIns7: 112, Bills7: 61, Revenue7: 6341101, ConversionPct7: 54.5, AvgBill7: 103952.48, OpenComplaints: 18,
  days: days(over.BranchId ?? 25), ...over,
});
const STORES = [
  store(),
  store({ BranchId: 35, BranchName: "EP Karnal", ParentName: "Haryana", Pincode: "132001", Address: "Kunjpura Road, Karnal", Ownership: "franchise",
    Managers: null, Footfall: 0, OpenComplaints: 0, Latitude: null, Longitude: null, DoorCount: null, CapturedPct: null, AvgBill7: null, Revenue7: 0, Footfall7: 0, ConversionPct7: null }),
  store({ BranchId: 26, BranchName: "EP Rajouri Garden", Pincode: "110027", Address: "Rajouri Garden" }),
];
const TEAM = [
  { UserId: 1041, FullName: "Gaurav Juneja", Role: "Store Manager", IsManager: true },
  { UserId: 1056, FullName: "Rohini Sales 1", Role: "Salesperson", IsManager: false },
  { UserId: 1057, FullName: "Rohini Sales 2", Role: null, IsManager: false },
];

let detailBodies;
function mock({ stores = STORES, detail, fetchFail } = {}) {
  detailBodies = [];
  server.use(
    http.post("*/api/stores/fetch", () => (fetchFail ? refuse(fetchFail, 500) : json({ stores }))),
    http.post("*/api/stores/detail", async ({ request }) => {
      const b = await request.json();
      detailBodies.push(b);
      if (detail === "404") return refuse("Store not found", 404);
      const s = stores.find((x) => x.BranchId === b.BranchId);
      return json({ store: s, days: s.days, team: s.BranchId === 25 ? TEAM : [] });
    }),
  );
}

function Where() {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
}
const page = () => renderWithProviders(
  <Routes><Route path="/stores" element={<Stores />} /><Route path="*" element={<Where />} /></Routes>,
  { route: "/stores" },
);

const MENU = (...routes) => routes.map((route) => ({ route, permissions: { canView: true } }));

describe("Stores page", () => {
  beforeEach(() => useAuthStore.setState({ menuRights: MENU("/stores") }));

  it("shows a card per store with region · PIN, address, ownership, today's footfall, complaints and the manager", async () => {
    mock();
    page();
    const card = await screen.findByTestId("store-25");
    expect(screen.getByTestId("stores-count")).toHaveTextContent("3");
    expect(card).toHaveTextContent("EP Rohini");
    expect(card).toHaveTextContent("Delhi · 110085");
    expect(card).toHaveTextContent("Rohini, Delhi 110085");
    expect(screen.getByTestId("store-25-ownership")).toHaveTextContent("Company-owned");
    expect(screen.getByTestId("store-25-footfall")).toHaveTextContent("97");
    expect(screen.getByTestId("store-25-complaints")).toHaveTextContent("18");
    expect(card).toHaveTextContent("Mgr Gaurav Juneja");
    const karnal = screen.getByTestId("store-35");
    expect(screen.getByTestId("store-35-ownership")).toHaveTextContent("Franchise");
    expect(karnal).toHaveTextContent("Mgr Not set");
    expect(within(karnal).getByLabelText("Footfall, last 7 days")).toBeInTheDocument();
  });

  it("region tabs carry counts and narrow the grid; search matches name, address and PIN", async () => {
    mock();
    const user = userEvent.setup();
    page();
    await screen.findByTestId("store-25");
    expect(screen.getByTestId("stores-region-all")).toHaveTextContent("All3");
    expect(screen.getByTestId("stores-region-Delhi")).toHaveTextContent("Delhi2");
    await user.click(screen.getByTestId("stores-region-Haryana"));
    expect(screen.getAllByTestId(/^store-\d+$/).map((c) => c.dataset.testid)).toEqual(["store-35"]);
    await user.click(screen.getByTestId("stores-region-all"));
    await user.type(screen.getByPlaceholderText("Search name, address or PIN"), "110027");
    await waitFor(() => expect(screen.getAllByTestId(/^store-\d+$/).map((c) => c.dataset.testid)).toEqual(["store-26"]));
    await user.clear(screen.getByPlaceholderText("Search name, address or PIN"));
    await user.type(screen.getByPlaceholderText("Search name, address or PIN"), "nowhere");
    expect(await screen.findByText("No store matches")).toBeInTheDocument();
  });

  it("an empty reach says so; a failed load says so in plain words", async () => {
    mock({ stores: [] });
    const { unmount } = page();
    expect(await screen.findByText("No stores yet")).toBeInTheDocument();
    expect(screen.queryByTestId("stores-region")).toBeNull();   // one region or none: no tabs
    unmount();
    mock({ fetchFail: "boom" });
    page();
    expect(await screen.findByText("Stores could not be loaded", {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it("a card opens the detail: facts, map link, tiles, team; Footfall and Edit store need their menus", async () => {
    mock();
    const user = userEvent.setup();
    page();
    await user.click(await screen.findByTestId("store-25"));
    const d = await screen.findByTestId("store-detail");
    expect(detailBodies).toEqual([{ BranchId: 25 }]);
    expect(d).toHaveTextContent("Company-owned");
    expect(d).toHaveTextContent("28.69911, 77.11866");
    expect(screen.getByTestId("store-map")).toHaveAttribute("href", "https://www.google.com/maps/search/?api=1&query=28.69911,77.11866");
    expect(screen.getByTestId("tile-today")).toHaveTextContent("97Captured 100.0%");
    expect(screen.getByTestId("tile-week")).toHaveTextContent("112Conversion 54.5%");
    expect(screen.getByTestId("tile-revenue")).toHaveTextContent("Avg bill ₹1,03,952");
    const team = await screen.findByTestId("store-team");
    expect(within(team).getAllByRole("listitem")).toHaveLength(3);
    expect(team).toHaveTextContent("Gaurav JunejaManagerStore Manager");
    expect(team).toHaveTextContent("Rohini Sales 2No role");
    expect(screen.queryByTestId("store-footfall")).toBeNull();
    expect(screen.queryByTestId("store-edit")).toBeNull();
    expect(screen.queryByText(/Team in|geofence/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("store-detail")).toBeNull());
  });

  it("Footfall opens the report on the store; Edit store opens the office form", async () => {
    useAuthStore.setState({ menuRights: MENU("/stores", "/reports/sales/footfall", "/offices") });
    mock();
    const user = userEvent.setup();
    const { unmount } = page();
    await user.click(await screen.findByTestId("store-25"));
    await user.click(await screen.findByTestId("store-footfall"));
    expect(await screen.findByTestId("where")).toHaveTextContent("/reports/sales/footfall?BranchId=25");
    unmount();
    page();
    await user.click(await screen.findByTestId("store-25"));
    await user.click(await screen.findByTestId("store-edit"));
    expect(await screen.findByTestId("where")).toHaveTextContent("/offices?edit=25");
  });

  it("a store with no pin, no door count and no bills says so; nobody based there; a 404 shows the server's words", async () => {
    mock();
    const user = userEvent.setup();
    const { unmount } = page();
    await user.click(await screen.findByTestId("store-35"));
    const d = await screen.findByTestId("store-detail");
    expect(d).toHaveTextContent("Map pinNot set");
    expect(screen.getByTestId("tile-today")).toHaveTextContent("No door count today");
    expect(screen.getByTestId("tile-revenue")).toHaveTextContent("No bills");
    expect(await screen.findByText("Nobody is based at this store.")).toBeInTheDocument();
    unmount();
    mock({ detail: "404" });
    page();
    await user.click(await screen.findByTestId("store-26"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Store not found");
  });
});
