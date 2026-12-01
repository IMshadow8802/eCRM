jest.mock("../../../src/config/database", () => ({ executeStoredProcedure: jest.fn() }));
jest.mock("../../../src/realtime/events", () => ({ emitToUser: jest.fn() }));

const database = require("../../../src/config/database");
const { emitToUser } = require("../../../src/realtime/events");
const ds = require("../../../src/services/dailySummary");
const { at } = require("../../../src/utils/workCalendar");

const DAY = "2026-12-01";
const full = {
  totals: { Footfall: 120, WalkIns: 95, Bills: 22, Revenue: 945300, AvgBill: 42968.18, ConversionPct: 18.3, CapturedPct: null, Stores: 29, StoresWithoutWalkIns: 3 },
  stores: [
    { BranchName: "Rohini", Revenue: 210000, Bills: 1, WalkIns: 20 },
    { BranchName: "Dwarka", Revenue: 0, Bills: 0, WalkIns: 1 },
    { BranchName: "Narela", Revenue: 0, Bills: 0, WalkIns: 0 },
  ],
  leads: [{ SourceName: "Walk-in", Leads: 12 }, { SourceName: null, Leads: 2 }, { SourceName: "Web", Leads: 0 }],
  complaints: { OpenComplaints: 14, PastSla: 3, LiveEscalations: 2, OpenedTodayStillOpen: 4 },
  stockOut: [{ Code: "UA55", StockOutModels: 25 }, { Code: "UA65", StockOutModels: 25 }],
};
const calls = (n) => database.executeStoredProcedure.mock.calls.filter((c) => c[0] === n).map((c) => c[1]);
const ist = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return at(DAY, h * 60 + m); };

beforeEach(() => jest.clearAllMocks());

describe("format", () => {
  it("formats ₹ in lakhs and writes every section with data", () => {
    const text = ds.format(full, DAY);
    expect(text).toContain("*Daily summary - 1 Dec 2026*");
    expect(text).toContain("Revenue ₹9,45,300 · Avg bill ₹42,968");
    expect(text).toContain("Conversion 18.3% · Captured —");
    expect(text).toContain("No walk-ins logged: 3 of 29 showrooms");
    expect(text).toContain("1. Rohini - ₹2,10,000 (1 bill, 20 walk-ins)");
    expect(text).toContain("2. Dwarka - ₹0 (0 bills, 1 walk-in)");
    expect(text).not.toContain("Narela");
    expect(text).toContain("*New leads* (14)\nWalk-in: 12\nNo source: 2");
    expect(text).not.toContain("Web");
    expect(text).toContain("Open 14 · Past SLA 3 · Escalated 2 · Opened today 4");
    expect(text).toContain("*Out of stock* (25 models)\nUA55, UA65, …");
  });

  it("omits a section with no rows", () => {
    const text = ds.format({ ...full, leads: [], stockOut: [], complaints: { OpenComplaints: 0, PastSla: 0, LiveEscalations: 0, OpenedTodayStillOpen: 0 } }, DAY);
    expect(text).not.toMatch(/New leads|Out of stock|Complaints/);
    expect(text).toContain("*Showrooms*");
  });

  it("with nothing at all says so; no bills hides the average", () => {
    expect(ds.format({}, DAY)).toBe("*Daily summary - 1 Dec 2026*\n\nNothing to report today.");
    const text = ds.format({ totals: { Stores: 2, Bills: 0, Revenue: 0, CapturedPct: 50, StoresWithoutWalkIns: 0 } }, DAY);
    expect(text).not.toContain("Avg bill");
    expect(text).toContain("Captured 50.0%");
    expect(text).not.toContain("No walk-ins logged");
  });

  it("one stock-out model is singular and has no ellipsis", () => {
    expect(ds.format({ stockOut: [{ Name: "Fridge", StockOutModels: 1 }] }, DAY)).toContain("(1 model)\nFridge");
  });
});

describe("headline (167: the bell preview, no WhatsApp asterisks)", () => {
  it("is the showroom figures and revenue on one line", () => {
    expect(ds.headline(full)).toBe("Footfall 120 · Walk-ins 95 · Bills 22 · ₹9,45,300");
  });
  it("without showrooms it falls back to new leads and open complaints, else says nothing to report", () => {
    expect(ds.headline({ leads: full.leads, complaints: full.complaints })).toBe("New leads 14 · Open complaints 14");
    expect(ds.headline({})).toBe("Nothing to report today");
  });
});

describe("figures", () => {
  it("maps the five sets; missing sets are empty", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Stores: 1 }], [{ BranchId: 1 }]] });
    expect(await ds.figures(1, DAY, 7)).toEqual({ totals: { Stores: 1 }, stores: [{ BranchId: 1 }], leads: [], complaints: null, stockOut: [] });
    expect(calls("sp_DailySummaryFigures")[0]).toEqual({ CompId: 1, Day: DAY, UserId: 7 });
    database.executeStoredProcedure.mockResolvedValueOnce(undefined);
    expect((await ds.figures(1, DAY)).totals).toBeNull();
  });
});

describe("summaryStep", () => {
  const saved = (row, rs2 = []) => ({ recordsets: [[row], rs2] });
  const impl = (save) => database.executeStoredProcedure.mockImplementation(async (n) => {
    if (n === "sp_FetchDailySummary") return { recordsets: [[]] };
    if (n === "sp_DailySummaryFigures") return { recordsets: [[full.totals], full.stores, full.leads, [full.complaints], full.stockOut] };
    if (n === "sp_SaveDailySummary") return save;
    return { recordsets: [[]] };
  });

  it("summaryStep does nothing before the hour, or when off", async () => {
    expect(await ds.summaryStep(1, ist("21:29"), 1290)).toBe(false);
    expect(await ds.summaryStep(1, ist("23:00"), null)).toBe(false);
    expect(database.executeStoredProcedure).not.toHaveBeenCalled();
  });

  it("at the hour it saves today's text + figures and emits once per notified user", async () => {
    impl(saved({ Id: 3, ResponseCode: 200, Created: true }, [{ UserId: 9 }, { UserId: 9 }, { UserId: 4 }]));
    expect(await ds.summaryStep(1, ist("21:30"), 1290)).toBe(true);
    const p = calls("sp_SaveDailySummary")[0];
    expect(p).toMatchObject({ CompId: 1, Day: DAY });
    expect(p.Body).toContain("1 Dec 2026");
    expect(p.NotifyBody).toBe("Footfall 120 · Walk-ins 95 · Bills 22 · ₹9,45,300");   // 167: not "*Daily summary - …"
    expect(JSON.parse(p.FiguresJson).totals.Stores).toBe(29);
    expect(calls("sp_DailySummaryFigures")[0].UserId).toBeNull();
    expect(emitToUser.mock.calls).toEqual([[9, "notifications"], [4, "notifications"]]);
  });

  it("a second tick writes no second row", async () => {
    database.executeStoredProcedure.mockResolvedValueOnce({ recordsets: [[{ Id: 3 }]] });
    expect(await ds.summaryStep(1, ist("22:00"), 1290)).toBe(false);
    expect(calls("sp_DailySummaryFigures")).toHaveLength(0);
    expect(calls("sp_SaveDailySummary")).toHaveLength(0);
  });

  it("a lost race (already saved) is not an error and notifies nobody", async () => {
    impl(saved({ Id: 3, ResponseCode: 200, Created: false, Notified: 0 }));
    expect(await ds.summaryStep(1, ist("22:00"), 1290)).toBe(false);
    expect(emitToUser).not.toHaveBeenCalled();
  });

  it("a refused save throws so the sweep logs it", async () => {
    impl(saved({ ResponseCode: 500, ResponseMess: "boom" }));
    await expect(ds.summaryStep(1, ist("22:00"), 1290)).rejects.toThrow("boom");
    impl({ recordsets: [[]] });
    await expect(ds.summaryStep(1, ist("22:00"), 1290)).rejects.toThrow("summary not saved");
  });
});
