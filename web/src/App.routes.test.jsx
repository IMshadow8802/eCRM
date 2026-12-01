import { describe, it, expect, afterEach } from "vitest";
import { act, cleanup, screen } from "@testing-library/react";
import { Route, Routes, matchRoutes } from "react-router-dom";

import renderWithProviders from "./test/renderWithProviders";
import { routesConfig } from "./App";
import useAuthStore from "./stores/useAuthStore";
import SectionRedirect from "./components/SectionRedirect";
import HomeRedirect from "./components/HomeRedirect";
import ProtectedRoute from "./components/ProtectedRoutes";

const menu = (menuid, parentid, description, route) => ({
  menuid,
  parentid,
  description,
  route,
  permissions: { canView: true, canAdd: false, canEdit: false, canDelete: false },
});

const setRights = (rights) =>
  act(() => useAuthStore.setState({ menuRights: rights }));

const Landed = ({ name }) => <div data-testid="landed">{name}</div>;

afterEach(() => {
  cleanup(); // unmount before clearing auth, else guards re-render mid-teardown
  localStorage.clear();
  setRights([]);
});

// The sidebar parent items (Sales/Support/Settings/Reports) and the rail-mode
// flyout headers navigate to the bare section path; without these redirects
// they hit the 404 catch-all.
describe("section landing redirects", () => {
  it.each([
    ["/sales", "/sales/leads"],
    ["/support", "/support/tickets"],
    ["/settings", "/settings/custom-fields"],
    ["/reports", "/reports/sales/team"],
    ["/admin", "/users"],
  ])("%s is wired to a SectionRedirect falling back to %s", (from, fallback) => {
    const route = routesConfig.find((r) => r.path === from);
    expect(route).toBeTruthy();
    expect(route.element.type).toBe(SectionRedirect);
    expect(route.element.props.prefix).toBe(from);
    expect(route.element.props.fallback).toBe(fallback);
  });

  it("keeps the concrete child routes reachable (exact paths, not just the parent)", () => {
    const paths = routesConfig.map((r) => r.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/sales/quotations",
        "/sales/quotations/:quotationId",
        "/support/tickets",
        "/support/tickets/:ticketId",
        "/support/customers",
        "/settings/ticket-categories",
        "/settings/priorities",
        "/offices/*",
        "/settings/products/price-changes",
        "/sales/walk-ins",
        "/reports/sales/footfall",
        "/reports/sales/footfall/rows",
        "/reports/sales/daily-summary",
      ]),
    );
  });

  // REGRESSION: these were a fixed <Navigate>, so a user granted Follow-ups
  // but not the fallback page got bounced onto a page they can't open.
  it("sends the user to the first child they are actually granted", () => {
    setRights([
      menu(14, 0, "Sales", "/sales"),
      menu(33, 14, "Follow-ups", "/sales/follow-ups"),
    ]);
    renderWithProviders(
      <Routes>
        <Route
          path="/sales"
          element={<SectionRedirect prefix="/sales" fallback="/sales/leads" />}
        />
        <Route path="/sales/leads" element={<Landed name="leads" />} />
        <Route path="/sales/follow-ups" element={<Landed name="follow-ups" />} />
      </Routes>,
      { route: "/sales" },
    );
    expect(screen.getByTestId("landed")).toHaveTextContent("follow-ups");
  });

  it("uses the fallback when nothing in the section is granted", () => {
    setRights([menu(2, 0, "Tasks", "/tasks")]);
    renderWithProviders(
      <Routes>
        <Route
          path="/sales"
          element={<SectionRedirect prefix="/sales" fallback="/sales/leads" />}
        />
        <Route path="/sales/leads" element={<Landed name="leads" />} />
      </Routes>,
      { route: "/sales" },
    );
    expect(screen.getByTestId("landed")).toHaveTextContent("leads");
  });
});

describe("HomeRedirect", () => {
  const renderHome = () =>
    renderWithProviders(
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/login" element={<Landed name="login" />} />
        <Route path="/tasks" element={<Landed name="tasks" />} />
        <Route path="/dashboard" element={<Landed name="dashboard" />} />
      </Routes>,
      { route: "/" },
    );

  it('"/" is a HomeRedirect, not a hardcoded /dashboard', () => {
    const root = routesConfig.find((r) => r.path === "/");
    expect(root.element.type).toBe(HomeRedirect);
  });

  // REGRESSION: "/" was <Navigate to="/dashboard">, which landed a Tasks-only
  // user on a page missing from their own sidebar.
  it("lands the user on their first granted page", () => {
    localStorage.setItem("userData", JSON.stringify({ token: "t" }));
    setRights([menu(2, 0, "Tasks", "/tasks")]);
    renderHome();
    expect(screen.getByTestId("landed")).toHaveTextContent("tasks");
  });

  it("sends a signed-out visitor to login", () => {
    setRights([menu(2, 0, "Tasks", "/tasks")]);
    renderHome();
    expect(screen.getByTestId("landed")).toHaveTextContent("login");
  });

  it("explains itself when the user has no menus at all", () => {
    localStorage.setItem("userData", JSON.stringify({ token: "t" }));
    setRights([]);
    renderHome();
    expect(screen.getByTestId("no-access")).toBeInTheDocument();
  });
});

// Spec 1 retired the lead pipeline board (still a redirect). The sales
// reports rebuild retired every spec-4a report page and the spec-1 redirects
// into them with no redirect at all (decision 32): an old link is a 404.
describe("retired sales routes", () => {
  const redirect = (from) => {
    const route = routesConfig.find((r) => r.path === from);
    expect(route.element.type.name).toBe("Navigate");
    return route.element.props.to;
  };
  // App.jsx mounts routesConfig followed by the "*" NotFound route.
  const landsOn = (path) => matchRoutes([...routesConfig, { path: "*" }], path).at(-1).route.path;

  it("has no pipeline page, only a redirect", () => {
    expect(redirect("/sales/pipeline")).toBe("/sales/leads");
  });

  it("keeps products", () => {
    expect(landsOn("/settings/products")).toBe("/settings/products");
  });

  it.each([
    "/reports/funnel",
    "/reports/follow-up-compliance",
    "/reports/activity",
    "/reports/lost",
    "/reports/aging",
    "/reports/transfers",
    "/reports/pipeline-value",
    "/reports/leaderboard",
    "/reports/partners",
    "/reports/pipeline-funnel",
    "/reports/leads-by-status",
    "/reports/calls-per-user",
    "/reports/conversion-by-source",
  ])("%s renders the NotFound page", (path) => {
    expect(landsOn(path)).toBe("*");
  });
});

// Sales reports rebuild: four summary reports, one frame.
describe("sales report routes", () => {
  it.each(["team", "sources", "open", "lost"])("/reports/sales/%s renders SalesReport behind ProtectedRoute", (slug) => {
    const route = routesConfig.find((r) => r.path === `/reports/sales/${slug}`);
    expect(route).toBeTruthy();
    expect(route.element.type).toBe(ProtectedRoute);
    expect(route.element.props.element.props.report).toBe(slug);
  });

  it.each([
    ["/reports/sales/team/rows", "team"],
    ["/reports/sales/sources/rows", "sources"],
    ["/reports/sales/open/rows", "open"],
    ["/reports/sales/lost/rows", "lost"],
    ["/reports/sales/won", "won"],
  ])("%s renders SalesRows behind ProtectedRoute", (path, report) => {
    const route = routesConfig.find((r) => r.path === path);
    expect(route).toBeTruthy();
    expect(route.element.type).toBe(ProtectedRoute);
    // one lazy SalesRows for all five, not the summary frame
    const rowsType = routesConfig.find((r) => r.path === "/reports/sales/won").element.props.element.type;
    const summaryType = routesConfig.find((r) => r.path === "/reports/sales/team").element.props.element.type;
    expect(route.element.props.element.type).toBe(rowsType);
    expect(rowsType).not.toBe(summaryType);
    expect(route.element.props.element.props.report).toBe(report);
  });
});

// Spec 2 retired the ticket stage board and the pipeline engine. The board
// path survives as a redirect (bookmarks, the one-release-old sidebar row);
// the pipelines settings page has no successor and is simply gone.
describe("retired support routes", () => {
  const paths = routesConfig.map((r) => r.path);

  it("redirects /support/board to the tickets list", () => {
    const route = routesConfig.find((r) => r.path === "/support/board");
    expect(route.element.type.name).toBe("Navigate");
    expect(route.element.props.to).toBe("/support/tickets");
    expect(route.element.props.replace).toBe(true);
  });

  it("has no pipelines settings route", () => {
    expect(paths).not.toContain("/settings/pipelines");
  });
});

// My Work was retired into Today › Mine; an old link must still land somewhere.
describe("retired My Work", () => {
  it("/my-work redirects to /today", () => {
    const route = routesConfig.find((r) => r.path === "/my-work");
    expect(route.element.props.to).toBe("/today");
    expect(route.element.props.replace).toBe(true);
  });
});

describe("calling list routes (149)", () => {
  it.each(["/sales/calling-lists", "/sales/calling-lists/:listId", "/sales/do-not-call", "/reports/sales/calling", "/reports/sales/calling/rows", "/reports/sales/calling/caller/:userId"])("%s is a protected route", (path) => {
    const route = routesConfig.find((r) => r.path === path);
    expect(route?.element.type).toBe(ProtectedRoute);
  });
});
