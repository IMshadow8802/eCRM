import { NAV_ITEMS, railTabsFor, screensFor, tabsFor } from "./tabs";

const can = (tasks: boolean, complaints: boolean, leads: boolean) => ({ tasks, complaints, leads });

it.each([
  ["all", can(true, true, true), ["Home", "Tasks", "Complaints", "Leads", "More"]],
  ["complaints-only", can(false, true, false), ["Home", "Complaints", "More"]],
  ["leads-only", can(false, false, true), ["Home", "Leads", "FollowUps", "More"]],
  ["tasks-only", can(true, false, false), ["Home", "Tasks", "More"]],
] as const)("bar for %s", (_, c, tabs) => expect(tabsFor(c)).toEqual(tabs));

it.each([
  ["all", can(true, true, true), ["Home", "Tasks", "Complaints", "Leads", "FollowUps", "Inbox", "More"]],
  ["complaints-only", can(false, true, false), ["Home", "Complaints", "Inbox", "More"]],
  ["leads-only", can(false, false, true), ["Home", "Leads", "FollowUps", "Inbox", "More"]],
  ["tasks-only", can(true, false, false), ["Home", "Tasks", "Inbox", "More"]],
  ["nothing", can(false, false, false), ["Home", "Inbox", "More"]],
] as const)("rail for %s: Follow-ups always with leads, Inbox always, More last", (_, c, items) =>
  expect(railTabsFor(c)).toEqual(items));

it("E's labels and module tones", () => {
  expect(NAV_ITEMS.Home).toMatchObject({ label: "Today", module: "home" });
  expect(NAV_ITEMS.FollowUps).toMatchObject({ label: "Follow-ups", module: "followups" });
  expect(NAV_ITEMS.More).toMatchObject({ label: "More", module: "more" });
});

describe("the shop floor (walkthrough F17): Walk-ins and Follow-ups are tabs", () => {
  const floor = (tasks: boolean, complaints: boolean) => ({ ...can(tasks, complaints, true), walkIns: true });

  it.each([
    ["a salesperson with every module", floor(true, true)],
    ["a salesperson without tasks", floor(false, true)],
    ["leads only", floor(false, false)],
  ] as const)("bar for %s: Today · Walk-ins · Follow-ups · Leads · More", (_, c) =>
    expect(tabsFor(c)).toEqual(["Home", "WalkIns", "FollowUps", "Leads", "More"]));

  it("walk-ins without the leads grant is not the shop floor (the card needs leads too)", () =>
    expect(tabsFor({ ...can(true, true, false), walkIns: true })).toEqual(["Home", "Tasks", "Complaints", "More"]));

  it("everyone else keeps today's bar", () =>
    expect(tabsFor({ ...can(true, true, true), walkIns: false })).toEqual(["Home", "Tasks", "Complaints", "Leads", "More"]));

  it("the rail carries the floor items first, then the role's other modules", () => {
    expect(railTabsFor(floor(true, true))).toEqual(["Home", "WalkIns", "FollowUps", "Leads", "Tasks", "Complaints", "Inbox", "More"]);
    expect(railTabsFor(floor(false, false))).toEqual(["Home", "WalkIns", "FollowUps", "Leads", "Inbox", "More"]);
  });

  it("Tasks and Complaints still mount off the bar, so More and Home's links land on them", () => {
    expect(screensFor(floor(true, true))).toEqual(["Home", "WalkIns", "Tasks", "Complaints", "Leads", "FollowUps", "More"]);
    expect(screensFor(floor(false, false))).toEqual(["Home", "WalkIns", "Leads", "FollowUps", "More"]);
    // Off the floor the screens are the bar.
    expect(screensFor(can(true, true, true))).toEqual(["Home", "Tasks", "Complaints", "Leads", "More"]);
  });

  it("labels the tab Walk-ins in the leads tone", () =>
    expect(NAV_ITEMS.WalkIns).toMatchObject({ label: "Walk-ins", module: "leads" }));
});
