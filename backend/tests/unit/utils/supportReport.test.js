const { parseSupportArgs, sumSupportRows, SUM_KEYS } = require("../../../src/utils/supportReport");

const today = new Date(2026, 11, 4);

describe("parseSupportArgs (summary)", () => {
  it("defaults to the Team report over any time", () => {
    expect(parseSupportArgs({}, { today }).args).toEqual({
      FromDate: null, ToDate: null, GroupBy: "team", NodeId: null,
      BranchId: null, CategoryId: null, ProductId: null, PriorityId: null,
    });
  });

  it("keeps a valid range and the narrowing ids, drops junk ids", () => {
    const { args } = parseSupportArgs({ FromDate: "2026-12-01", ToDate: "2026-12-04", GroupBy: "priority", NodeId: "3",
      BranchId: 2, CategoryId: "0", ProductId: -1, PriorityId: "7" }, { today });
    expect(args).toMatchObject({ FromDate: "2026-12-01", ToDate: "2026-12-04", GroupBy: "priority", NodeId: 3,
      BranchId: 2, CategoryId: null, ProductId: null, PriorityId: 7 });
  });

  it.each([
    [{ GroupBy: "register" }, /GroupBy must be one of/],
    [{ FromDate: "2026-12-01" }, /go together/],
    [{ FromDate: "2026-12-05", ToDate: "2026-12-01" }, /must not be after/],
    [{ FromDate: "2026-02-30", ToDate: "2026-03-01" }, /YYYY-MM-DD/],
  ])("rejects %j", (body, msg) => {
    expect(parseSupportArgs(body, { today }).error).toMatch(msg);
  });
});

describe("parseSupportArgs (rows)", () => {
  it("defaults to the register, page 1 of 25, bits off", () => {
    expect(parseSupportArgs({ Metric: "raised" }, { rows: true, today }).args).toMatchObject({
      GroupBy: "register", Metric: "raised", PersonId: null, Rollup: 0, Unassigned: 0, GroupKey: null, GroupKeyIsNull: 0,
      Flag: null, AgeBucket: null, StatusCode: null, SearchTerm: null, SortBy: null, SortDir: null, PageNumber: 1, PageSize: 25,
    });
  });

  it("passes every drill field through", () => {
    const { args } = parseSupportArgs({ GroupBy: "category", Metric: "resolved", GroupKeyIsNull: "1", Flag: "late",
      AgeBucket: "15p", StatusCode: "closed", SearchTerm: "x".repeat(300), SortBy: "resolveTime", SortDir: "asc",
      PageSize: 5000, Unassigned: true }, { rows: true, today });
    expect(args).toMatchObject({ GroupBy: "category", Metric: "resolved", GroupKeyIsNull: 1, Flag: "late", AgeBucket: "15p",
      StatusCode: "closed", SortBy: "resolveTime", SortDir: "asc", PageSize: 1000, Unassigned: 1 });
    expect(args.SearchTerm).toHaveLength(200);
  });

  it.each([
    [{}, /Metric must be one of/],
    [{ Metric: "new" }, /Metric must be one of/],
    [{ Metric: "open", Flag: "stale" }, /Flag/],
    [{ Metric: "open", AgeBucket: "90p" }, /AgeBucket/],
    [{ Metric: "open", StatusCode: "Open" }, /StatusCode/],
    [{ Metric: "open", SortBy: "CreatedAt; DROP" }, /SortBy/],
    [{ Metric: "open", SortDir: "up" }, /SortDir/],
    [{ Metric: "open", GroupBy: "source" }, /GroupBy/],
  ])("rejects %j", (body, msg) => {
    expect(parseSupportArgs(body, { rows: true, today }).error).toMatch(msg);
  });

  it("treats a blank search as none", () => {
    expect(parseSupportArgs({ Metric: "open", SearchTerm: "   " }, { rows: true }).args.SearchTerm).toBeNull();
  });
});

describe("sumSupportRows", () => {
  it("adds every count column, strings and nulls included", () => {
    const totals = sumSupportRows([{ Raised: 2, ResolveMinsSum: "120", OpenNow: null }, { Raised: "3", ResolveMinsSum: 30 }]);
    expect(totals.Raised).toBe(5);
    expect(totals.ResolveMinsSum).toBe(150);
    expect(totals.OpenNow).toBe(0);
    expect(Object.keys(totals)).toEqual(SUM_KEYS);
  });
});
