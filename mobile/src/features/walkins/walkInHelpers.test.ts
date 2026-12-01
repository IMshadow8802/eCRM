import { amount, outcomeOf, quickWhen } from "./walkInHelpers";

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
