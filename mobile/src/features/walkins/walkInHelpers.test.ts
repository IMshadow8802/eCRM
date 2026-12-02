import { amount, doorCountProblem, outcomeOf, quickWhen } from "./walkInHelpers";

it("outcomeOf finds a known outcome and is null otherwise", () => {
  expect(outcomeOf("purchased")?.label).toBe("Purchased");
  expect(outcomeOf(null)).toBeNull();
});

it("amount: grouped rupees, blank, and text", () => {
  expect(amount("1,20,000")).toBe(120000);
  expect(amount("  ")).toBeNull();
  expect(amount("abc")).toBeNaN();
});

it("[M12] quickWhen: next half hour, kept within 10:00–20:00; Today past 20:00 is tomorrow 11:00", () => {
  const at = (h: number, m: number) => new Date(2026, 11, 2, h, m);
  expect(quickWhen("today", at(14, 10))).toEqual({ chip: "today", time: "14:30" });
  expect(quickWhen("today", at(14, 30))).toEqual({ chip: "today", time: "15:00" });
  expect(quickWhen("today", at(7, 0))).toEqual({ chip: "today", time: "10:00" });
  expect(quickWhen("today", at(19, 40))).toEqual({ chip: "today", time: "20:00" });
  expect(quickWhen("today", at(20, 0))).toEqual({ chip: "tomorrow", time: "11:00" });
  expect(quickWhen("tomorrow", at(22, 15))).toEqual({ chip: "tomorrow", time: "20:00" });
  expect(quickWhen("3days", at(8, 59))).toEqual({ chip: "3days", time: "10:00" });
});

it("doorCountProblem: below today's walk-ins, or an absurd jump, is refused in plain words", () => {
  expect(doorCountProblem(140, { walkIns: 114, previous: 25 })).toBeNull();
  expect(doorCountProblem(114, { walkIns: 114 })).toBeNull();
  expect(doorCountProblem(100, { walkIns: 114 })).toBe("114 walk-ins are already logged today, so the door count cannot be lower. Check the number.");
  // The walkthrough's 25 → 25,140 (typing 140 after the old 25).
  expect(doorCountProblem(25140, { walkIns: 114, previous: 25 })).toBe("25,140 is far more than this showroom sees (over 1,140). Check the number.");
  // Early in the day there is a floor: 10 × 50.
  expect(doorCountProblem(500, { walkIns: 0 })).toBeNull();
  expect(doorCountProblem(501, { walkIns: 0 })).toMatch(/over 500/);
  // Same weekday last week raises the limit too.
  expect(doorCountProblem(900, { walkIns: 10, lastWeek: 100 })).toBeNull();
});
