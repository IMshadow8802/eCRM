import { describe, it, expect } from "vitest";
import { isValidElement } from "react";
import { tableDefaults, EMPTY_ROW_STYLE } from "./tableDefaults";

describe("tableDefaults", () => {
  it("hides the per-column header action menu (three dots)", () => {
    expect(tableDefaults.enableColumnActions).toBe(false);
  });

  // Regression (2026-12-04): on a table wider than its card the empty message was
  // centred in a ~3500px cell, far off screen. It is sticky now, centred in the scroll box.
  it("keeps the empty-rows message in view on a wide table", () => {
    const el = tableDefaults.renderEmptyRowsFallback();
    expect(isValidElement(el)).toBe(true);
    expect(el.props["data-testid"]).toBe("table-empty");
    expect(el.props.style).toBe(EMPTY_ROW_STYLE);
    expect(EMPTY_ROW_STYLE).toMatchObject({ position: "sticky", left: "calc(50% - 240px)", width: "min(100%, 480px)" });
  });

  it("keeps sticky header enabled", () => {
    expect(tableDefaults.enableStickyHeader).toBe(true);
  });

  it("hides the density toggle but offers full screen on every table", () => {
    expect(tableDefaults.enableDensityToggle).toBe(false);
    expect(tableDefaults.enableFullScreenToggle).toBe(true);
  });

  // Tables span their card: grid layout, every column grows from its size.
  it("lays tables out as a grid whose columns share the spare width", () => {
    expect(tableDefaults.layoutMode).toBe("grid");
    expect(tableDefaults.defaultColumn.grow).toBe(true);
    // ...and a long value wraps rather than being clipped at the column edge
    expect(tableDefaults.muiTableBodyCellProps.sx.whiteSpace).toBe("normal");
  });

  it("gives the actions column a fixed floor that never grows", () => {
    expect(tableDefaults.displayColumnDefOptions["mrt-row-actions"]).toMatchObject({ size: 120, grow: false });
  });

  it("defaults to compact density with search visible", () => {
    expect(tableDefaults.initialState.density).toBe("compact");
    expect(tableDefaults.initialState.showGlobalFilter).toBe(true);
  });

  /**
   * The table is a card, not a hole in the page.
   *
   * The Paper used to be painted `background.default` — the same colour as the
   * page behind it — with a 1px border and elevation 0. That reads as a region
   * cut out of the page rather than an object sitting on it, which is what
   * "flat and embedded" means when someone reports it. Depth here comes from
   * the surface step first (page is one shade darker than card) and the shadow
   * second; that ordering is why the background assertion matters more than the
   * shadow one.
   */
  it("sits on the card surface, a step above the page behind it", () => {
    expect(tableDefaults.muiTablePaperProps.sx.backgroundColor).toBe("background.paper");
    expect(tableDefaults.muiTablePaperProps.sx.backgroundColor).not.toBe("background.default");
  });

  it("casts a shadow rather than relying on a border alone", () => {
    const { boxShadow } = tableDefaults.muiTablePaperProps.sx;
    expect(typeof boxShadow).toBe("function");
    // Reads the token, so retuning the scale retunes the table with it.
    expect(boxShadow({ tokens: { elevation: { 1: "TOKEN" } } })).toBe("TOKEN");
  });

  // A sticky header or a toolbar left on the page colour puts a stripe of
  // "outside" inside the card, which undoes the whole effect.
  it.each([
    ["muiTableHeadCellProps", "head cells"],
    ["muiTopToolbarProps", "the top toolbar"],
    ["muiBottomToolbarProps", "the bottom toolbar"],
  ])("paints %s on the same surface as the card", (key) => {
    expect(tableDefaults[key].sx.backgroundColor).toBe("background.paper");
  });

  /**
   * MRT ships its own `box-shadow: 0 1px 2px -1px rgba(97,97,97,0.5)` on the
   * bottom toolbar, and both toolbars are square boxes sitting inside the
   * Paper's 24px corners. That grey square shadow drew straight across the
   * rounded arc, so the card's corners read as sharp rectangles — the shadow
   * we did not ask for was louder than the one we did.
   *
   * Two things settle it: the toolbars lose their own shadow, and their outer
   * corners match the Paper's radius so no square child sits in the arc.
   */
  const theme = { radii: { xl: 24 }, tokens: { shadow: { md: "TOKEN" } } };

  it.each(["muiTopToolbarProps", "muiBottomToolbarProps"])(
    "strips MRT's own shadow from %s",
    (key) => {
      expect(tableDefaults[key].sx.boxShadow).toBe("none");
    },
  );

  it("rounds the top toolbar's top corners to match the card", () => {
    expect(tableDefaults.muiTopToolbarProps.sx.borderRadius(theme)).toBe("24px 24px 0 0");
  });

  it("rounds the bottom toolbar's bottom corners to match the card", () => {
    expect(tableDefaults.muiBottomToolbarProps.sx.borderRadius(theme)).toBe("0 0 24px 24px");
  });

  // All three read the same token, so the card cannot end up with corners that
  // disagree with each other.
  it("takes every corner radius from one token", () => {
    expect(tableDefaults.muiTablePaperProps.sx.borderRadius(theme)).toBe("24px");
  });

  /**
   * The card needs air above it.
   *
   * The filter bar sat flush against the table on every screen, and each page
   * had its own idea of the gap: none on Tickets and Leads, `mt: 1` on
   * Customers and Follow-ups, `mt: 1.5` on Products, `mt: 2` on the three
   * Master pages. Six different answers to one question. It belongs to the
   * card, not to whatever happens to sit above it.
   */
  it("keeps a gap above itself, so it never sits flush against the filters", () => {
    expect(tableDefaults.muiTablePaperProps.sx.mt).toBe(1.5);
  });

  it("uses page-based pagination with default page size 25", () => {
    expect(tableDefaults.paginationDisplayMode).toBe("pages");
    expect(tableDefaults.initialState.pagination.pageSize).toBe(25);
    // 500 and 1000 for big calling lists (2026-11-27); the backend caps a page at 1000.
    expect(tableDefaults.muiPaginationProps.rowsPerPageOptions).toEqual([
      10, 25, 50, 100, 500, 1000,
    ]);
  });
});

// Regression, 2026-09-19 — the table toolbar and container on a phone.
describe("small-screen table defaults", () => {
  // MRT lays its top toolbar out as `space-between` with no wrap and clips its
  // own overflow, so a 260px floor on the search box painted over the
  // show/hide-columns and toggle-filters buttons — on every list page, with no
  // way to reach them.
  // But not to nothing (e2e 2026-11-18): with a 0 floor the field shrank to a
  // sliver on a 360px phone. 140 + the four 40px buttons still fits one row.
  it("lets the search field give way on a phone instead of pinning the toolbar", () => {
    expect(tableDefaults.muiSearchTextFieldProps.sx.minWidth).toEqual({ xs: "calc(140rem / 15)", sm: "calc(260rem / 15)" });
    expect(tableDefaults.muiSearchTextFieldProps.sx.flex).toBe("1 1 auto");
  });

  it("lets the toolbar's action row wrap rather than clip", () => {
    expect(tableDefaults.muiTopToolbarProps.sx.overflow).toBe("visible");
    expect(tableDefaults.muiTopToolbarProps.sx["& > div"]).toEqual({ flexWrap: "wrap" });
  });

  // Without a floor the columns crush to min-content — a six-column list
  // renders every column at ~40px and cells become stacks of single words —
  // and the container's own `overflow: auto` never engages.
  // Bracketed at sm (600), not md (900): the floor is a phone measure, and at
  // md it forced a 720px scroll across the whole tablet band, where 768px
  // portrait has only 676px of content behind a rail sidebar.
  it("floors the table width on phones only, so a tablet is not forced to scroll", () => {
    expect(tableDefaults.muiTableProps.sx.minWidth).toEqual({ xs: 720, sm: "100%" });
  });

  // The 220px subtrahend assumes desktop chrome. On a phone the stack above
  // the table is ~350px and every row in it has wrapped, so the page scrolled
  // and the table scrolled inside it, with a sticky header stuck to a card
  // that scrolls away.
  it("drops the height cap on a phone and uses dvh above it", () => {
    expect(tableDefaults.muiTableContainerProps.sx.maxHeight).toEqual({
      xs: "none",
      sm: "calc(100dvh - calc(220rem / 15))",
    });
  });
});
