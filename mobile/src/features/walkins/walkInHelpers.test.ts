import { amount, outcomeOf } from "./walkInHelpers";

it("outcomeOf finds a known outcome and is null otherwise", () => {
  expect(outcomeOf("purchased")?.label).toBe("Purchased");
  expect(outcomeOf(null)).toBeNull();
});

it("amount: grouped rupees, blank, and text", () => {
  expect(amount("1,20,000")).toBe(120000);
  expect(amount("  ")).toBeNull();
  expect(amount("abc")).toBeNaN();
});
