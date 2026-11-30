import { describe, it, expect } from "vitest";
import dayjs from "dayjs";

import {
  ageMinutes, ageText, contactState, durText, gapsOf, hourStrip, inHours, isIdle, lastCallText, leadState, notCalled, per100, resultOf, rowKey, rowLabel,
} from "./calling";

const NOW = dayjs("2026-11-28T18:05:00");
const call = (o) => ({ Metric: "dial", Detail1: "no_answer", Detail2: null, StatusCode: null, ...o });
const contact = (o) => ({ Metric: "contact", Detail1: "held", Detail2: null, HeldAt: "2026-11-28T17:00:00", LastCalledAt: null, ...o });

describe("row colour: the lead's status wins over the result", () => {
  it.each([
    [call({ Detail1: "interested", StatusCode: "converted" }), { k: "won" }],
    [call({ Detail1: "interested", StatusCode: "junk" }), { k: "lost" }],
    [call({ Detail1: "interested", StatusCode: "open" }), { k: "new" }],
    [call({ Detail1: "interested", Detail2: "duplicate" }), { k: "stock", notInt: false }],
    [call({ Detail1: "callback", Detail2: "booked", CallbackAt: "2026-11-29T10:00:00" }), { k: "late" }],
    [call({ Detail1: "callback", Detail2: "booked", CallbackAt: "2026-11-28T12:00:00" }), { k: "idle" }],
    [call({ Detail1: "callback", Detail2: "kept", CallbackAt: "2026-11-28T12:00:00" }), { k: "late" }],
    [call({ Detail1: "busy" }), { k: "stock", notInt: false }],
    [call({ Detail1: "not_interested" }), { k: "stock", notInt: true }],
    [call({ Detail1: "wrong_number" }), { k: "lost", outlined: true }],
    [call({ Detail1: "dnc" }), { k: "lost", outlined: true }],
    [contact({ Detail1: "callback", CallbackAt: "2026-11-28T18:00:00" }), { k: "idle" }],
    [contact({ Detail1: "callback", CallbackAt: "2026-11-29T12:30:00" }), { k: "late" }],
    [contact({ Detail1: "lead", StatusCode: "qualified" }), { k: "new" }],
    [contact({ Detail1: "closed", Detail2: "dnc" }), { k: "lost", outlined: true }],
    [contact({ Detail1: "closed", Detail2: "not_interested" }), { k: "stock", notInt: true }],
    [contact(), { k: "stock", notInt: false }],
  ])("%#", (r, key) => expect(rowKey(r, NOW)).toEqual(key));
});

describe("what a row is", () => {
  it("an Interested tap on a number already a lead is its own result", () => {
    expect(resultOf(call({ Detail1: "interested", Detail2: "duplicate" }))).toBe("duplicate");
    expect(resultOf(call({ Detail1: "interested" }))).toBe("interested");
    expect(rowLabel(call({ Detail1: "interested", Detail2: "duplicate" }), NOW)).toBe("Already a lead");
    expect(rowLabel(call({ Detail1: "interested" }), NOW)).toBe("Lead");
    expect(rowLabel(call({ Detail1: "weird" }), NOW)).toBe("weird");
  });
  it("held splits by not called yet; callback by overdue; closed shows its reason", () => {
    expect(notCalled(contact())).toBe(true);
    expect(notCalled(contact({ LastCalledAt: "2026-11-27T10:00:00" }))).toBe(true);
    expect(notCalled(contact({ LastCalledAt: "2026-11-28T17:30:00" }))).toBe(false);
    expect(contactState(contact({ LastCalledAt: "2026-11-28T17:30:00" }), NOW)).toBe("held");
    expect(contactState(contact({ Detail1: "callback", CallbackAt: null }), NOW)).toBe("callback");
    expect(contactState(contact({ Detail1: "pool" }), NOW)).toBe("pool");
    expect(rowLabel(contact(), NOW)).toBe("Not called yet");
    expect(rowLabel(contact({ Detail1: "closed", Detail2: "wrong_number" }), NOW)).toBe("Wrong number");
    expect(rowLabel(contact({ Detail1: "closed", Detail2: null }), NOW)).toBe("Closed");
  });
  it("a lead's state now", () => {
    expect(leadState({ StatusCode: "converted" })).toBe("won");
    expect(leadState({ StatusCode: "lost" })).toBe("lost");
    expect(leadState({ StatusCode: "junk" })).toBe("lost");
    expect(leadState({ StatusCode: "open" })).toBe("open");
  });
});

describe("times", () => {
  it("durations and ages, short", () => {
    expect(durText(45)).toBe("45 min");
    expect(durText(72)).toBe("1 h 12 min");
    expect(durText(180)).toBe("3 h");
    expect(ageText("2026-11-28T18:01:00", NOW)).toBe("4 min");
    expect(ageText("2026-11-28T15:00:00", NOW)).toBe("3 h");
    expect(ageText("2026-11-26T09:00:00", NOW)).toBe("2 d");
    expect(ageMinutes(null, NOW)).toBeNull();
    expect(ageMinutes("2026-11-28T17:05:00", NOW)).toBe(60);
  });
  it("Last call reads as a time on one day, with the date on more", () => {
    expect(lastCallText("2026-11-28T17:50:00", true)).toBe("17:50");
    expect(lastCallText("2026-11-28T17:50:00", false)).toBe("28 Nov 17:50");
  });
  it("Last call is amber: no calls, or over 30 min quiet during calling hours today", () => {
    const hours = { start: 540, end: 1260 };
    expect(isIdle(null, { now: NOW, hours })).toBe(true);
    expect(isIdle("2026-11-28T17:22:00", { now: NOW, hours, today: true })).toBe(true);
    expect(isIdle("2026-11-28T17:50:00", { now: NOW, hours, today: true })).toBe(false);
    expect(isIdle("2026-11-28T17:22:00", { now: NOW, hours, today: false })).toBe(false);
    expect(isIdle("2026-11-28T17:22:00", { now: dayjs("2026-11-28T21:30:00"), hours, today: true })).toBe(false);
    expect(inHours(dayjs("2026-11-28T08:59:00"))).toBe(false);
  });
  it("Leads per 100 calls", () => {
    expect(per100({ Dials: 175, DialLeads: 1 })).toBeCloseTo(0.571);
    expect(per100({ Dials: 0 })).toBeNull();
  });
});

describe("caller page counts", () => {
  const rows = ["17:50", "17:47", "16:10", "12:00", "08:30"].map((t, i) => ({ RefId: i + 1, EventAt: `2026-11-28T${t}:00` }));
  it("gaps over 30 min inside calling hours, keyed by the later call", () => {
    expect(gapsOf(rows)).toEqual({ 2: 97, 3: 250 });
    expect(gapsOf([{ RefId: 1, EventAt: "2026-11-28T10:00:00" }, { RefId: 2, EventAt: "2026-11-27T17:00:00" }])).toEqual({});
  });
  it("one block per hour of calling hours on a single day, empty hours included", () => {
    const blocks = hourStrip(rows, { from: "2026-11-28", to: "2026-11-28" }, { start: 540, end: 1260 });
    expect(blocks.map((b) => b.key)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(blocks.find((b) => b.key === 17).count).toBe(2);
    expect(blocks.find((b) => b.key === 12).count).toBe(1);
    expect(blocks.find((b) => b.key === 9).label).toBe("09:00");
  });
  it("one block per day over several days; none for days to come; the rows' span for Any time", () => {
    const multi = [{ EventAt: "2026-11-02T10:00:00" }, { EventAt: "2026-11-02T11:00:00" }, { EventAt: "2026-11-04T10:00:00" }];
    const blocks = hourStrip(multi, { from: "2026-11-01", to: "2026-11-05" });
    expect(blocks.map((b) => [b.key, b.count])).toEqual([["2026-11-01", 0], ["2026-11-02", 2], ["2026-11-03", 0], ["2026-11-04", 1], ["2026-11-05", 0]]);
    expect(hourStrip(multi, { from: null, to: null }).map((b) => b.key)).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
    expect(hourStrip([], { from: null, to: null })).toEqual([]);
    const future = hourStrip([{ EventAt: dayjs().format("YYYY-MM-DDT10:00:00") }], { from: dayjs().subtract(1, "day").format("YYYY-MM-DD"), to: dayjs().add(5, "day").format("YYYY-MM-DD") });
    expect(future).toHaveLength(2);
  });
});
