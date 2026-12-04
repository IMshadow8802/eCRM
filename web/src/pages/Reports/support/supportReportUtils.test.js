import { describe, it, expect } from "vitest";

import { SUPPORT_COLUMNS, formatMins } from "./columns";
import { SUPPORT_REPORTS } from "./reports";
import { clearDrill, drillUrl, drillWords, isDrill, readDrill, registerBody, toBody } from "./supportReportUtils";

const month = { preset: "month", from: "2026-12-01", to: "2026-12-31", error: null, at: null, line: null };
const qs = (url) => new URL(url, "http://x").searchParams;

describe("toBody", () => {
  it("sends the report's group, the dates and its filter ids", () => {
    expect(toBody({ ...month, BranchId: 2, CategoryId: null, PriorityId: 7 }, SUPPORT_REPORTS.team))
      .toEqual({ GroupBy: "team", FromDate: "2026-12-01", ToDate: "2026-12-31", NodeId: null, BranchId: 2, CategoryId: null, PriorityId: 7 });
  });
  it("Any time sends no dates; a chosen line is the group", () => {
    expect(toBody({ preset: "any", from: null, to: null, at: 3, line: "product", BranchId: null, PriorityId: null }, SUPPORT_REPORTS.category))
      .toEqual({ GroupBy: "product", NodeId: 3, BranchId: null, PriorityId: null });
  });
});

describe("drillUrl", () => {
  const team = SUPPORT_REPORTS.team;
  it("a team line drills its whole subtree into the register, in the register's date terms", () => {
    const url = drillUrl(team, { ...month, BranchId: 2 }, { LineKind: "team", GroupKey: 9, GroupLabel: "Neha", Raised: 4 }, SUPPORT_COLUMNS.raised);
    expect(url.startsWith("/reports/support/register?")).toBe(true);
    const p = qs(url);
    expect(Object.fromEntries(p)).toEqual({ line: "raised", g: "team", person: "9", rollup: "1", lbl: "Neha", BranchId: "2" });
  });
  it("an overdue cell on an own line carries the flag (and, being as of now, Any time)", () => {
    const p = qs(drillUrl(team, { ...month, preset: "today" }, { LineKind: "own", GroupKey: 3, GroupLabel: "Me", OverdueNow: 1 }, SUPPORT_COLUMNS.overdueNow));
    expect(Object.fromEntries(p)).toMatchObject({ line: "open", g: "team", person: "3", flag: "overdue", preset: "any" });
    expect(p.has("rollup")).toBe(false);
  });
  it("unassigned, group, null group and totals", () => {
    const cat = SUPPORT_REPORTS.category;
    expect(qs(drillUrl(team, month, { LineKind: "unassigned", GroupLabel: "Unassigned complaints", Raised: 1 }, SUPPORT_COLUMNS.raised)).get("unassigned")).toBe("1");
    const g = qs(drillUrl(cat, { ...month, line: "product" }, { LineKind: "group", GroupKey: 5, GroupLabel: "AC", OnTime: 2 }, SUPPORT_COLUMNS.onTime));
    expect(Object.fromEntries(g)).toMatchObject({ line: "resolved", g: "product", key: "5", flag: "ontime" });
    expect(qs(drillUrl(cat, month, { LineKind: "group", GroupKey: null, GroupLabel: "No category", Age15p: 1 }, SUPPORT_COLUMNS.age15p)).get("keynull")).toBe("1");
    const total = qs(drillUrl(team, { ...month, at: 9 }, { LineKind: "total", Raised: 7 }, SUPPORT_COLUMNS.raised));
    expect(Object.fromEntries(total)).toEqual({ line: "raised", g: "team", person: "9", rollup: "1" });
    expect(qs(drillUrl(team, month, { LineKind: "total", Raised: 7 }, SUPPORT_COLUMNS.raised)).has("person")).toBe(false);
  });
  it("an as-of-now cell on Team / By category opens the register on Any time, not the report's dates", () => {
    for (const c of [SUPPORT_COLUMNS.openNow, SUPPORT_COLUMNS.overdueNow, SUPPORT_COLUMNS.onHoldNow]) {
      const p = qs(drillUrl(team, month, { LineKind: "team", GroupKey: 9, GroupLabel: "Neha", OpenNow: 3, OverdueNow: 1, OnHoldNow: 2 }, c));
      expect(p.get("preset")).toBe("any");
      expect(p.has("from")).toBe(false);
    }
    const cat = qs(drillUrl(SUPPORT_REPORTS.category, { ...month, preset: "custom" }, { LineKind: "group", GroupKey: 5, GroupLabel: "AC", OpenNow: 2 }, SUPPORT_COLUMNS.openNow));
    expect(cat.get("preset")).toBe("any");
    // a dated number keeps the dates; Ageing's open cells keep theirs (they mean Raised in)
    expect(qs(drillUrl(team, { ...month, preset: "today" }, { LineKind: "own", GroupKey: 3, Raised: 1 }, SUPPORT_COLUMNS.raised)).get("preset")).toBe("today");
    const age = qs(drillUrl(SUPPORT_REPORTS.ageing, { ...month, preset: "custom" }, { LineKind: "group", GroupKey: 2, Age3_7: 3 }, SUPPORT_COLUMNS.age3_7));
    expect(Object.fromEntries(age)).toMatchObject({ preset: "custom", from: "2026-12-01", to: "2026-12-31" });
  });
  it("Ageing (default Any time) still tells the register Any time", () => {
    const p = qs(drillUrl(SUPPORT_REPORTS.ageing, { preset: "any", from: null, to: null, at: null, line: null }, { LineKind: "group", GroupKey: 2, GroupLabel: "High", Age3_7: 3 }, SUPPORT_COLUMNS.age3_7));
    expect(Object.fromEntries(p)).toMatchObject({ line: "open", g: "priority", key: "2", age: "3_7", preset: "any" });
  });
  it("no link for a zero, or for a derived column", () => {
    expect(drillUrl(team, month, { LineKind: "person", GroupKey: 1, Raised: 0 }, SUPPORT_COLUMNS.raised)).toBeNull();
    expect(drillUrl(team, month, { LineKind: "person", GroupKey: 1, OnTime: 1, Late: 1 }, SUPPORT_COLUMNS.onTimePct)).toBeNull();
  });
});

describe("readDrill / registerBody / isDrill / clearDrill", () => {
  it("reads a drill address, dropping junk", () => {
    const d = readDrill(new URLSearchParams("g=team&person=9&rollup=1&flag=bogus&age=3_7&status=active&key=x"));
    expect(d).toEqual({ GroupBy: "team", PersonId: 9, Rollup: true, Unassigned: false, GroupKey: null, GroupKeyIsNull: false,
      Flag: null, AgeBucket: "3_7", StatusCode: "active" });
    expect(isDrill(d)).toBe(true);
  });
  it("the bare register is not a drill and posts only what is set", () => {
    const d = readDrill(new URLSearchParams(""));
    expect(isDrill(d)).toBe(false);
    expect(registerBody({ ...month, line: "raised", BranchId: null, CategoryId: 4, PriorityId: null }, d))
      .toEqual({ Metric: "raised", FromDate: "2026-12-01", ToDate: "2026-12-31", BranchId: null, CategoryId: 4, PriorityId: null, GroupBy: "register" });
  });
  it("clearDrill keeps the register's own filters", () => {
    const p = clearDrill(new URLSearchParams("line=open&g=team&person=9&rollup=1&lbl=N&status=open&BranchId=2&preset=any"));
    expect(Object.fromEntries(p)).toEqual({ line: "open", status: "open", BranchId: "2", preset: "any" });
  });
});

describe("drillWords", () => {
  const d = (q) => readDrill(new URLSearchParams(q));
  it("names who and what", () => {
    expect(drillWords(d(""))).toBeNull();
    expect(drillWords(d("g=team&person=9&rollup=1&flag=overdue"), { personName: "Neha" })).toBe("Team report · Neha's team · overdue");
    expect(drillWords(d("g=team&person=9"), { label: "Neha" })).toBe("Team report · Neha");
    expect(drillWords(d("g=team&unassigned=1"))).toBe("Team report · Unassigned complaints");
    expect(drillWords(d("g=priority&key=2&age=15p"), { label: "High" })).toBe("Ageing · High · 15+ days old");
    expect(drillWords(d("g=category&keynull=1"))).toBe("By category · None set");
    expect(drillWords(d("g=product&key=4&flag=late"))).toBe("By product · #4 · resolved late");
    expect(drillWords(d("person=3"))).toBe("#3");
  });
});

describe("support columns", () => {
  it("formats minutes", () => {
    expect(formatMins(null)).toBe("—");
    expect(formatMins(40)).toBe("40m");
    expect(formatMins(60)).toBe("1h");
    expect(formatMins(320)).toBe("5h 20m");
    expect(formatMins(1440)).toBe("1d");
    expect(formatMins(4560)).toBe("3d 4h");
  });
  it("derives on time % and average time from the counts", () => {
    expect(SUPPORT_COLUMNS.onTimePct.value({ OnTime: 3, Late: 1 })).toBe(75);
    expect(SUPPORT_COLUMNS.onTimePct.value({})).toBeNull();
    expect(SUPPORT_COLUMNS.avgResolve.value({ Resolved: 2, ResolveMinsSum: 300 })).toBe(150);
    expect(SUPPORT_COLUMNS.avgResolve.value({ Resolved: 0 })).toBeNull();
    expect(SUPPORT_COLUMNS.raised.value({})).toBe(0);
  });
  it("every report column exists and every drill names a register family", () => {
    const families = SUPPORT_REPORTS.register.lines.map((l) => l.value);
    for (const r of Object.values(SUPPORT_REPORTS)) for (const k of r.columns ?? []) expect(SUPPORT_COLUMNS[k]).toBeDefined();
    for (const c of Object.values(SUPPORT_COLUMNS)) if (c.drill) expect(families).toContain(c.drill.metric);
  });
});
