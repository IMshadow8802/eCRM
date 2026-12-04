import { describe, it, expect, vi } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import renderWithProviders from "../../test/renderWithProviders";
import { ReportShellPage, ReportBarChart, ReportTable } from "./ReportShell";

const rows = [
  { Id: 1, Name: "A", N: 3 },
  { Id: 2, Name: "B", N: 5 },
];
const columns = [
  { header: "Name", cell: (r) => r.Name },
  { header: "N", align: "right", cell: (r) => r.N },
];

describe("ReportTable", () => {
  it("renders header + rows without row click affordances by default", () => {
    renderWithProviders(
      <ReportTable rows={rows} columns={columns} rowKey={(r) => r.Id} testId="t" />,
      { router: false },
    );
    const table = screen.getByTestId("t");
    expect(within(table).getAllByRole("columnheader").map(
      (h) => h.querySelector(".Mui-TableHeadCell-Content-Wrapper").textContent,
    )).toEqual([
      "Name",
      "N",
    ]);
    const trs = table.querySelectorAll("tbody tr");
    expect(trs).toHaveLength(2);
    expect(trs[0].style.cursor).toBe("");
    expect(trs[0]).not.toHaveAttribute("tabindex");
    expect(screen.queryAllByTestId("t-row")).toHaveLength(0);
  });

  it("a column's size passes through as its minimum width; others keep the default", () => {
    const sized = [columns[0], { ...columns[1], size: 260 }];
    renderWithProviders(<ReportTable rows={rows} columns={sized} rowKey={(r) => r.Id} testId="t" />, { router: false });
    const [name, n] = within(screen.getByTestId("t")).getAllByRole("columnheader");
    expect(getComputedStyle(n).minWidth).toContain("260px");
    expect(getComputedStyle(name).minWidth).not.toContain("260px");
  });

  // 2026-12-04, Calling report caller page: a bordered table card inside the page's card, a
  // fixed-height inner scroll with a sticky header, and 180px column floors scrolling sideways.
  it("embedded: one surface with its card — no second border or shadow, no inner scroll, no sticky header, narrow floors", () => {
    const cols = [{ key: "actions", header: "Actions", size: 70, grow: false, cell: () => "x" }, ...columns];
    renderWithProviders(<ReportTable rows={rows} columns={cols} rowKey={(r) => r.Id} testId="t" embedded />, { router: false });
    const paper = screen.getByTestId("t");
    expect(getComputedStyle(paper).boxShadow).toBe("none");
    expect(getComputedStyle(paper).borderRadius).toBe("0");
    expect(getComputedStyle(paper.querySelector(".MuiTableContainer-root")).maxHeight).toBe("none");
    expect(getComputedStyle(paper.querySelector("thead")).position).not.toBe("sticky");
    const [actions, name] = within(paper).getAllByRole("columnheader");
    expect(getComputedStyle(actions).minWidth).toContain("70px");
    expect(getComputedStyle(actions).flex).toMatch(/^0 0 auto/);
    expect(getComputedStyle(name).minWidth).toContain("--header-Name-size");
    expect(paper.querySelector("table").style.getPropertyValue("--header-Name-size")).toBe("80");
  });

  it("not embedded: keeps its own card and the sticky header", () => {
    renderWithProviders(<ReportTable rows={rows} columns={columns} rowKey={(r) => r.Id} testId="t" />, { router: false });
    const paper = screen.getByTestId("t");
    expect(getComputedStyle(paper).boxShadow).not.toBe("none");
    expect(getComputedStyle(paper.querySelector("thead")).position).toBe("sticky");
    expect(paper.querySelector("table").style.getPropertyValue("--header-Name-size")).toBe("180");
  });

  // MRT's own search box hands MUI v9 the removed inputProps/InputProps, which leak to the DOM.
  it("searches rows with a box that leaks no legacy MUI props", async () => {
    renderWithProviders(<ReportTable rows={rows} columns={columns} rowKey={(r) => r.Id} testId="t" />, { router: false });
    await userEvent.type(screen.getByPlaceholderText("Search…"), "B");
    await waitFor(() => expect(screen.getByTestId("t").querySelectorAll("tbody tr")).toHaveLength(1));
    // React dedupes its console warning per run, so assert on the DOM it leaves instead.
    expect(document.body.innerHTML).not.toMatch(/inputprops=/i);
  });

  it("loading keeps the header and fills the body with skeletons, no data rows", () => {
    const keyless = [...columns, { header: "", cell: (r) => <a href={`/x/${r.Id}`}>open</a> }];
    renderWithProviders(<ReportTable rows={[]} columns={keyless} rowKey={(r) => r.Id} testId="t" loading onRowClick={() => {}} />, { router: false });
    const table = screen.getByTestId("t");
    expect(within(table).getAllByRole("columnheader").length).toBe(3);
    expect(table.querySelectorAll("tbody .MuiSkeleton-root").length).toBeGreaterThan(0);
    expect(within(table).queryByText("A")).toBeNull();
    expect(table.querySelector("tbody a")).toBeNull();
  });

  it("draws a column's footer in a tfoot cell", () => {
    const withFoot = [{ ...columns[0], footer: <b>Total</b> }, columns[1]];
    renderWithProviders(<ReportTable rows={rows} columns={withFoot} rowKey={(r) => r.Id} testId="t" />, { router: false });
    const tfoot = screen.getByTestId("t").querySelector("tfoot");
    expect(tfoot).toBeInTheDocument();
    expect(within(tfoot).getByText("Total")).toBeInTheDocument();
  });

  it("has no tfoot when no column has a footer", () => {
    renderWithProviders(<ReportTable rows={rows} columns={columns} rowKey={(r) => r.Id} testId="t" />, { router: false });
    expect(screen.getByTestId("t").querySelector("tfoot")).toBeNull();
  });

  it("calls onRowClick with the row and marks rows clickable", async () => {
    const onRowClick = vi.fn();
    renderWithProviders(
      <ReportTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.Id}
        testId="t"
        onRowClick={onRowClick}
      />,
      { router: false },
    );
    const trs = screen.getAllByTestId("t-row");
    expect(trs).toHaveLength(2);
    expect(trs[1].style.cursor).toBe("pointer");
    await userEvent.setup().click(within(trs[1]).getByText("B"));
    expect(onRowClick).toHaveBeenCalledWith(rows[1]);
  });

  it("activates a row from the keyboard", async () => {
    const onRowClick = vi.fn();
    renderWithProviders(
      <ReportTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.Id}
        testId="t"
        onRowClick={onRowClick}
      />,
      { router: false },
    );
    const user = userEvent.setup();
    const [first, second] = screen.getAllByTestId("t-row");
    first.focus();
    await user.keyboard("{Enter}");
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);

    second.focus();
    await user.keyboard(" ");
    expect(onRowClick).toHaveBeenCalledWith(rows[1]);

    onRowClick.mockClear();
    await user.keyboard("{Escape}");
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe("ReportTable on MRT", () => {
  const body = (table) => [...table.querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td").textContent);

  it("sorts on the row field when a header is clicked", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ReportTable
        rows={[{ Id: 1, Name: "B", N: 1 }, { Id: 2, Name: "A", N: 2 }]}
        columns={[{ key: "Name", header: "Name", cell: (r) => r.Name }, { key: "N", header: "N", cell: (r) => r.N }]}
        rowKey={(r) => r.Id}
        testId="s"
      />,
      { router: false },
    );
    const table = screen.getByTestId("s");
    expect(body(table)).toEqual(["B", "A"]);
    await user.click(within(table).getAllByLabelText(/Sort by Name/)[0]);
    expect(body(table)).toEqual(["A", "B"]);
  });

  it("does not offer sorting on a column whose cell is an element", () => {
    renderWithProviders(
      <ReportTable
        rows={[{ Id: 1 }]}
        columns={[{ header: "Chip", cell: () => <b>x</b> }, { header: "Text", cell: () => "t" }]}
        rowKey={(r) => r.Id}
        testId="e"
      />,
      { router: false },
    );
    const table = screen.getByTestId("e");
    expect(within(table).queryByLabelText(/Sort by Chip/)).toBeNull();
    expect(within(table).getAllByLabelText(/Sort by Text/).length).toBeGreaterThan(0);
  });

  it("sortable: false turns sorting off even on a plain column (an actions lane while loading)", () => {
    renderWithProviders(
      <ReportTable
        rows={[{ Id: 1 }]}
        columns={[{ header: "Actions", cell: () => "", sortable: false }, { header: "Text", cell: () => "t" }]}
        rowKey={(r) => r.Id}
        testId="ns"
      />,
      { router: false },
    );
    const table = screen.getByTestId("ns");
    expect(within(table).queryByLabelText(/Sort by Actions/)).toBeNull();
    expect(within(table).getAllByLabelText(/Sort by Text/).length).toBeGreaterThan(0);
  });

  it("pages only past 25 rows", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ Id: i, Name: `R${i}` }));
    const cols = [{ key: "Name", header: "Name", cell: (r) => r.Name }];
    renderWithProviders(<ReportTable rows={many} columns={cols} rowKey={(r) => r.Id} testId="p" />, { router: false });
    expect(screen.getByTestId("p").querySelectorAll("tbody tr")).toHaveLength(25);
    renderWithProviders(<ReportTable rows={many.slice(0, 5)} columns={cols} rowKey={(r) => r.Id} testId="q" />, { router: false });
    expect(within(screen.getByTestId("q")).queryByRole("navigation")).toBeNull();
  });
});

describe("ReportShellPage states", () => {
  const base = {
    title: "T",
    documentTitle: "T",
    testId: "p",
    errorText: "err",
    emptyText: "empty",
  };
  // Rendered one at a time rather than via `rerender`: renderWithProviders wraps
  // the tree inline, and RTL's rerender would drop the ThemeProvider.
  const show = (props) =>
    renderWithProviders(
      <ReportShellPage {...base} {...props}>
        <div>child</div>
      </ReportShellPage>,
      { router: false },
    );

  it("shows loading, error, empty, then children", () => {
    let view = show({ isLoading: true });
    expect(screen.getByTestId("p-loading")).toBeInTheDocument();
    view.unmount();

    view = show({ error: new Error("x") });
    expect(screen.getByTestId("p-error")).toHaveTextContent("err");
    view.unmount();

    view = show({ isEmpty: true });
    expect(screen.getByTestId("p-empty")).toHaveTextContent("empty");
    view.unmount();

    show({ subtitle: "S" });
    expect(screen.getByText("child")).toBeInTheDocument();
  });
});

describe("ReportBarChart", () => {
  it("renders with and without a legend", () => {
    const first = renderWithProviders(
      <ReportBarChart data={[{ n: "A", v: 1 }]} xKey="n" bars={[{ key: "v", name: "V" }]} />,
      { router: false },
    );
    expect(first.container.firstChild).toBeTruthy();
    first.unmount();

    const second = renderWithProviders(
      <ReportBarChart
        data={[]}
        xKey="n"
        legend={false}
        bars={[{ key: "v", name: "V", tone: "success" }]}
      />,
      { router: false },
    );
    expect(second.container.firstChild).toBeTruthy();
  });
});

