import { describe, it, expect } from "vitest";
import dayjs from "dayjs";
import { dueAt, floorDue, isPastDue } from "./followUpDue";

describe("dueAt", () => {
  it("joins date and time", () => expect(dueAt("2026-11-17", "12:30")).toBe("2026-11-17T12:30"));
  it("day only", () => expect(dueAt("2026-11-17", "")).toBe("2026-11-17"));
  it("no date, no value", () => expect(dueAt("", "12:30")).toBe(""));
});

describe("isPastDue", () => {
  const now = dayjs("2026-11-16T14:00");
  it("today day-only is not past", () => expect(isPastDue("2026-11-16", "", now)).toBe(false));
  it("earlier time today is past", () => expect(isPastDue("2026-11-16", "09:00", now)).toBe(true));
  it("the current minute is not past", () => expect(isPastDue("2026-11-16", "14:00", dayjs("2026-11-16T14:00:30"))).toBe(false));
  it("yesterday is past", () => expect(isPastDue("2026-11-15", "", now)).toBe(true));
  it("no date is not past", () => expect(isPastDue("", "09:00", now)).toBe(false));
  it("defaults now to the clock", () => expect(isPastDue("2000-01-01")).toBe(true));
});

describe("floorDue (a bare day on the shop floor is never midnight)", () => {
  const at = (t) => dayjs(`2026-12-02T${t}`);
  it("a timed due is left alone", () => expect(floorDue("2026-12-05", "09:00", at("14:10"))).toBe("2026-12-05T09:00"));
  it("no day, no value", () => expect(floorDue("", "", at("14:10"))).toBe(""));
  it("takes now rounded up to the next half hour", () => expect(floorDue("2026-12-05", "", at("14:10"))).toBe("2026-12-05T14:30"));
  it("before opening it is 10:00", () => expect(floorDue("2026-12-05", "", at("07:05"))).toBe("2026-12-05T10:00"));
  it("late, another day is 20:00", () => expect(floorDue("2026-12-05", "", at("21:40"))).toBe("2026-12-05T20:00"));
  it("today after 20:00 becomes tomorrow at 11:00", () => expect(floorDue("2026-12-02", "", at("20:10"))).toBe("2026-12-03T11:00"));
  it("today before close keeps today", () => expect(floorDue("2026-12-02", "", at("19:20"))).toBe("2026-12-02T19:30"));
});
