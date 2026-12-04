import { describe, expect, it } from "vitest";
import dayjs from "dayjs";

import { byRegion, drillHref, heatStep, hourSpan, pct, readDrill, readFilters, sumLines, toBody, trend, trendData, writeFilters } from "./footfall";

const TODAY = dayjs("2026-12-01");
const P = (s) => new URLSearchParams(s);

describe("trendData (W7: the last point sits on the last tick)", () => {
  it("is the 14 days ending on `to`, in order, one point per day, zero-filled", () => {
    const rows = [
      { Day: "2026-12-02T00:00:00.000Z", Footfall: 0, WalkIns: 0, Bills: 0 },
      { Day: "2026-11-25", Footfall: 251, WalkIns: 61, Bills: 13 },
      { Day: "2026-12-01", Footfall: 226, WalkIns: 55, Bills: 18 },
    ];
    const data = trendData(rows, "2026-12-02");
    expect(data.map((d) => d.key)).toEqual(Array.from({ length: 14 }, (_, i) => dayjs("2026-11-19").add(i, "day").format("YYYY-MM-DD")));
    expect(data[0].day).toBe("19 Nov");
    expect(data.at(-1)).toEqual({ key: "2026-12-02", day: "2 Dec", Footfall: 0, "Walk-ins": 0, Bills: 0 });
    expect(data.at(-2)).toMatchObject({ day: "1 Dec", Footfall: 226, "Walk-ins": 55, Bills: 18 });
    expect(data[6]).toMatchObject({ day: "25 Nov", Footfall: 251 });
    expect(data[1]).toMatchObject({ Footfall: 0, "Walk-ins": 0, Bills: 0 });
  });
});

describe("footfall", () => {
  it("reads and writes the filters: today by default, ids only when set, bad ids dropped", () => {
    const f = readFilters(P("BranchId=25&ParentId=x"), TODAY);
    expect(f).toMatchObject({ preset: "today", from: "2026-12-01", to: "2026-12-01", BranchId: 25, ParentId: null, error: null });
    expect(writeFilters(f)).toEqual({ BranchId: "25" });
    const c = readFilters(P("preset=custom&from=2026-11-01&to=2026-11-30&ParentId=2"), TODAY);
    expect(writeFilters(c)).toEqual({ preset: "custom", from: "2026-11-01", to: "2026-11-30", ParentId: "2" });
    expect(toBody(c)).toEqual({ FromDate: "2026-11-01", ToDate: "2026-11-30", BranchId: null, ParentId: 2 });
  });

  it("reads the drill keys, refusing what the proc would not take", () => {
    expect(readDrill(P("Kind=bill&PersonId=17&Hour=14&Outcome=browsing&Day=2026-11-30"))).toEqual({ Kind: "bill", PersonId: 17, Hour: 14, Outcome: "browsing", Day: "2026-11-30" });
    expect(readDrill(P("Kind=door&Hour=24&Outcome=lost&Day=today&PersonId=0"))).toEqual({ Kind: "walkin" });
  });

  it("drill links carry the report filters plus the number's keys; a region line drops the showroom", () => {
    const f = readFilters(P("preset=yesterday&BranchId=25"), TODAY);
    expect(drillHref(f, { Kind: "bill" })).toBe("/reports/sales/footfall/rows?preset=yesterday&BranchId=25&Kind=bill");
    expect(drillHref(f, { ParentId: 2, BranchId: null, Outcome: "considering" })).toBe("/reports/sales/footfall/rows?preset=yesterday&BranchId=25&ParentId=2&Outcome=considering");
    expect(drillHref(readFilters(P(""), TODAY), { BranchId: 21, Hour: 0 })).toBe("/reports/sales/footfall/rows?BranchId=21&Hour=0");
  });

  it("rolls showrooms up by summing, then recomputes the ratios; no door count anywhere = no captured", () => {
    const a = { BranchId: 25, ParentId: 2, ParentName: "Delhi", Footfall: 40, DoorCount: 40, WalkIns: 30, CapturedWalkIns: 30, Bills: 6, Revenue: 240000 };
    const b = { BranchId: 21, ParentId: 2, ParentName: "Delhi", Footfall: 10, DoorCount: null, WalkIns: 10, CapturedWalkIns: 0, Bills: 4, Revenue: 60000 };
    const c = { BranchId: 35, ParentId: null, ParentName: null, Footfall: 0, DoorCount: null, WalkIns: 0, CapturedWalkIns: 0, Bills: 0, Revenue: 0 };
    const groups = byRegion([a, b, c]);
    expect(groups.map((g) => [g.ParentId, g.ParentName, g.lines.length])).toEqual([[2, "Delhi", 2], [0, "No region", 1]]);
    expect(groups[0].total).toMatchObject({ Footfall: 50, DoorCount: 40, WalkIns: 40, CapturedPct: 75, Bills: 10, ConversionPct: 20, AvgBill: 30000 });
    expect(groups[1].total).toMatchObject({ DoorCount: null, CapturedPct: null, ConversionPct: null, AvgBill: null });
    expect(sumLines([])).toMatchObject({ Footfall: 0, DoorCount: null });
    expect([pct(1, 3), pct(1, 0)]).toEqual([33.3, null]);
  });

  it("trend: up, down, same, new, nothing", () => {
    expect(trend(12, 10)).toEqual({ dir: "up", text: "+20%" });
    expect(trend(5, 10)).toEqual({ dir: "down", text: "-50%" });
    expect(trend(10, 10)).toEqual({ dir: "same", text: "0%" });
    expect(trend(3, 0)).toEqual({ dir: "none", text: "none before" });   // neutral: no arrow against nothing
    expect(trend(0, null)).toBeNull();
  });

  it("hours run continuously from the first to the last; heat has three steps", () => {
    expect(hourSpan([{ Hour: 12 }, { Hour: 10 }, { Hour: 14 }])).toEqual([10, 11, 12, 13, 14]);
    expect(hourSpan()).toEqual([]);
    expect([heatStep(0, 9), heatStep(3, 9), heatStep(4, 9), heatStep(9, 9), heatStep(1, 0)]).toEqual([0, 1, 2, 3, 0]);
  });
});
