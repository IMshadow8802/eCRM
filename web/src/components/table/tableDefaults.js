import { createElement } from "react";
import { Inbox } from "lucide-react";
import EmptyState from "../ui/EmptyState";

/**
 * Centralized Material React Table configuration.
 *
 * All MRT usages across the app spread this object so a change here
 * (density, border, header color, pagination shape, etc.) propagates
 * to every table. Per-table overrides still work — callers pass options
 * to useAppTable() and they win via object spread precedence.
 */
const EMPTY_WIDTH = 480;
export const EMPTY_ROW_STYLE = {
  position: "sticky",
  left: `calc(50% - ${EMPTY_WIDTH / 2}px)`,
  width: `min(100%, ${EMPTY_WIDTH}px)`,
  justifySelf: "start",
};

export const tableDefaults = {
  // The empty row's cell spans every column, so on a wide table (the complaints
  // register is ~3500px) a centred message sat far off to the right, out of
  // sight. Sticky, starting at the cell's left edge: `left` in percent is of the
  // scroll box, so the message is centred in what is on screen and stays there
  // while the table scrolls sideways.
  renderEmptyRowsFallback: () =>
    createElement(
      "div",
      { "data-testid": "table-empty", style: EMPTY_ROW_STYLE },
      createElement(EmptyState, {
        icon: createElement(Inbox, { size: 28 }),
        title: "Nothing here yet",
        description:
          "No records match your filters. Try widening the search or creating one.",
        size: "md",
      }),
    ),
  enableColumnResizing: false,
  // Grid layout with growing columns: every table spans its card, and the
  // spare width is shared out rather than handed to whichever column the
  // browser's auto layout liked (a 300px "Person" beside a cramped
  // "Waiting for"). A column's `size` is its floor; `grow: false` opts out.
  layoutMode: "grid",
  defaultColumn: { grow: true, minSize: 60 },
  // Row-action icons need a fixed lane: a grow-able or narrow one lets the
  // "Actions" header run into the next column's.
  displayColumnDefOptions: { "mrt-row-actions": { size: 120, grow: false } },
  enableStickyHeader: true,
  enableDensityToggle: false,
  // Full screen on every table (MRT's own; it sits at zIndex.modal, above the
  // sticky top bar, and Esc leaves it — see useAppTable).
  enableFullScreenToggle: true,
  enableHiding: true,
  enableColumnActions: false,     // hide the per-column "⋮" header menu globally
  paginationDisplayMode: "pages",
  positionToolbarAlertBanner: "bottom",

  initialState: {
    density: "compact",
    showGlobalFilter: true,
    pagination: { pageSize: 25, pageIndex: 0 },
  },

  muiTableProps: {
    // Without a floor a six-column list renders every column at ~40px on a
    // phone: cells become vertical stacks of single words and the uppercase
    // headers break mid-word. MRT's container already has `overflow: auto`;
    // the floor is what makes it engage, so the table scrolls sideways like a
    // table instead of being squeezed to fit. A page with fewer columns can
    // override this downward.
    // `sm`, not `md`: MUI's md is 900, so a 720px floor bracketed at md was
    // live across the whole tablet band — 768px portrait has 676px of content
    // behind a rail sidebar, or 504px with it expanded, and the table was
    // forced to scroll where it previously fitted. The floor exists for
    // phones, so it ends at the phone breakpoint.
    sx: { tableLayout: "auto", width: "100%", minWidth: { xs: 720, sm: "100%" } },
  },

  // The table is a card sitting ON the page, not a region cut out of it.
  //
  // This used to force `background.default` — the page colour — with a 1px
  // border and no shadow, which is why every table in the app read as flat and
  // embedded. `backgroundImage: none` still matters: it kills MRT's internal
  // `lighten(background.default, 0.05)`, which in dark mode synthesises a
  // blue-biased navy that matches nothing else on the page.
  //
  // Depth is the surface step first (page is one shade darker than card) and
  // the shadow second. Getting that order wrong is how a card ends up with a
  // heavy shadow and still looks flat.
  muiTablePaperProps: {
    elevation: 0,
    sx: {
      // The gap above the card lives here, not on each page. Six pages had six
      // different margins (0, 1, 1.5, 2) between their filters and their table.
      mt: 1.5,
      borderRadius: (theme) => `${theme.radii.xl}px`,
      border: "1px solid",
      borderColor: "divider",
      overflow: "hidden",
      backgroundColor: "background.paper",
      backgroundImage: "none",
      boxShadow: (theme) => theme.tokens.elevation[1],
    },
  },

  muiTableContainerProps: {
    sx: {
      // 220 assumes desktop chrome: TopNav, a one-line PageHeader, a one-line
      // filter row. On a phone that stack is ~350px and every one of those
      // rows has wrapped, so the container was still handed 520px and the page
      // scrolled *and* the table scrolled inside it — with the sticky header
      // sticky only to the card, which scrolls away. Let the table be as tall
      // as its rows on a phone and keep the cap where the assumption holds.
      // Same bracketing, same reason: dropping the cap is a phone measure. At
      // md it left every tablet scrolling the page instead of the container,
      // with the sticky header never engaging.
      maxHeight: { xs: "none", sm: "calc(100dvh - calc(220rem / 15))" },
    },
  },

  muiTableHeadCellProps: {
    sx: {
      backgroundColor: "background.paper",
      fontWeight: 600,
      fontSize: "0.8rem",
      color: "text.secondary",
      textTransform: "uppercase",
      letterSpacing: "0.03em",
      borderBottom: "1px solid",
      borderColor: "divider",
    },
  },

  muiTableBodyCellProps: {
    sx: {
      fontSize: "0.9333rem",
      fontWeight: 500,
      py: 1,
      // Grid cells are fixed-width boxes: a long name wraps to a second line
      // instead of being cut off mid-word at the column edge.
      whiteSpace: "normal",
      overflowWrap: "break-word",
      minWidth: 0,
    },
  },

  muiTableBodyRowProps: {
    hover: true,
    sx: {
      "&:hover td": {
        backgroundColor: "action.hover",
      },
    },
  },

  muiSearchTextFieldProps: {
    size: "small",
    variant: "outlined",
    placeholder: "Search…",
    // A 260px floor pinned the whole top toolbar: MRT lays that row out as
    // `space-between` with no wrap and clips its own overflow, so the two
    // buttons on the right — show/hide columns, toggle filters — were painted
    // over rather than scrolled off. 260 + 80 + gap is 356px in a 320px box on
    // a 360px phone. Let the field give way there — but not to a sliver: 140
    // plus the four 40px buttons still fits one row at 360px.
    sx: { flex: "1 1 auto", minWidth: { xs: "calc(140rem / 15)", sm: "calc(260rem / 15)" } },
  },

  muiPaginationProps: {
    color: "primary",
    shape: "rounded",
    showRowsPerPage: true,
    rowsPerPageOptions: [10, 25, 50, 100, 500, 1000],   // backend MAX_PAGE_SIZE is 1000
  },

  // Both toolbars are square boxes sitting inside the Paper's rounded corners,
  // and MRT gives the bottom one a shadow of its own — a hard grey
  // `0 1px 2px -1px rgba(97,97,97,0.5)` that drew straight across the arc and
  // made the card's corners read as sharp rectangles. Drop that shadow, and
  // round each toolbar's outer corners to the same token the Paper uses so no
  // square child is left sitting in the curve.
  muiTopToolbarProps: {
    sx: {
      // MRT's toolbar clips its own overflow, so anything that does not fit is
      // unreachable rather than scrollable. Let the inner action row wrap.
      overflow: "visible",
      "& > div": { flexWrap: "wrap" },
      backgroundColor: "background.paper",
      borderBottom: "1px solid",
      borderColor: "divider",
      boxShadow: "none",
      borderRadius: (theme) => `${theme.radii.xl}px ${theme.radii.xl}px 0 0`,
    },
  },

  muiBottomToolbarProps: {
    sx: {
      backgroundColor: "background.paper",
      borderTop: "1px solid",
      borderColor: "divider",
      boxShadow: "none",
      borderRadius: (theme) => `0 0 ${theme.radii.xl}px ${theme.radii.xl}px`,
    },
  },
};
