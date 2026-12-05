import { describe, it, expect } from "vitest";
import { HELP_GUIDES } from "./helpGuides";

// Every hi/en string of a guide, steps and sections alike.
const texts = (g) => JSON.stringify(g);

describe("help guides use the access-model words (§4)", () => {
  it.each(["leads", "tickets"])("%s has no Transfer, Owner, Assignee or Branch", (key) => {
    expect(texts(HELP_GUIDES[key])).not.toMatch(/Transfer|Owner|Assignee|Branch|ट्रांसफर/);
  });

  it.each(["leads", "tickets"])("%s explains Reassign, Send back, Can see / Can assign to and Away today in both languages", (key) => {
    for (const step of ["Reassign", "Send back", "Can see", "Can assign to", "Away today"]) {
      const hits = HELP_GUIDES[key].steps.filter((s) => s.en.includes(step) && s.hi.includes(step));
      expect(hits.length, step).toBeGreaterThan(0);
    }
  });

  it("the complaints guide explains Logged by me in both languages", () => {
    expect(HELP_GUIDES.tickets.steps.some((s) => s.en.includes("Logged by me") && s.hi.includes("Logged by me"))).toBe(true);
  });
});

describe("calling guides let a client work the pages alone", () => {
  const KEYS = ["callingLists", "callingListOverview", "callingListContacts", "callingListCallers", "callingListSettings", "callingListUpload", "doNotCall"];
  const en = (key) => HELP_GUIDES[key].sections.flatMap((s) => s.steps.map((x) => x.en)).join(" ");

  it.each(KEYS)("%s is bilingual in every heading and step, Hindi in Devanagari", (key) => {
    const g = HELP_GUIDES[key];
    expect(g.titleEn && /[ऀ-ॿ]/.test(g.titleHi)).toBe(true);
    for (const s of g.sections) {
      expect(Boolean(s.headingEn) && Boolean(s.headingHi)).toBe(true);
      for (const step of s.steps) {
        expect(step.en.length).toBeGreaterThan(10);
        expect(step.hi).toMatch(/[ऀ-ॿ]/);
      }
    }
  });

  it("the common cases are answered where they happen", () => {
    expect(en("callingListCallers")).toMatch(/finished their batch.*Give.*hits 0, during calling hours/);
    // 184: a caller's numbers wait for them on leave; only the manager's pull back moves them
    expect(en("callingListCallers")).toMatch(/on leave: their numbers wait for them.*Give to another caller.*Free for anyone.*Remove/);
    expect(en("callingListCallers")).toMatch(/belongs to the caller who saved a result.*never to anyone else.*Waiting retries.*do not count against/);
    expect(en("callingListContacts")).toMatch(/Wrong number.*Edit/i);
    expect(en("callingLists")).toMatch(/wrong sheet.*Delete list.*Archive/i);
    expect(en("callingLists")).toMatch(/Pause keeps contacts with callers.*Archive returns/);
    expect(en("callingListSettings")).toMatch(/10–20/);
    expect(en("callingLists")).toMatch(/9am to 9pm/);
    expect(en("callingListUpload")).toMatch(/Only Mobile is required.*heading row/);
    expect(en("callingListUpload")).toMatch(/repeated.*bad number.*already in the pool.*lead.*customer.*do-not-call/);
    expect(en("callingLists")).toMatch(/only on the phone app.*only the numbers they hold/);
  });
});

describe("calling report guides (159)", () => {
  const KEYS = ["salesCalling", "salesCallingRows", "salesCallingCaller"];
  const en = (key) => HELP_GUIDES[key].sections.flatMap((s) => s.steps.map((x) => x.en)).join(" ");

  it.each(KEYS)("%s is bilingual in every heading and step, Hindi in Devanagari", (key) => {
    const g = HELP_GUIDES[key];
    expect(g.titleEn && /[ऀ-ॿ]/.test(g.titleHi)).toBe(true);
    for (const s of g.sections) {
      expect(Boolean(s.headingEn) && /[ऀ-ॿ]/.test(s.headingHi)).toBe(true);
      for (const step of s.steps) {
        expect(step.en.length).toBeGreaterThan(10);
        expect(step.hi).toMatch(/[ऀ-ॿ]/);
      }
    }
  });

  it("says what to do about an idle caller, saving without calling, overdue call backs and already-a-lead taps, and how to read colours", () => {
    expect(en("salesCalling")).toMatch(/Last call is amber.*Saved without calling is high.*Overdue call backs.*Pull back.*Already a lead taps/s);
    expect(en("salesCalling")).toMatch(/hand-out log started/);
    expect(en("salesCallingRows")).toMatch(/Green = the lead is won.*Red = lost.*Indigo.*Amber = call back.*dark amber.*Red outline = wrong number/s);
    expect(en("salesCallingCaller")).toMatch(/no calls for 1 h 12 min/);
  });
});

describe("shop-floor guides (162–166)", () => {
  const KEYS = ["walkIns", "footfall", "footfallRows", "dailySummary", "priceChanges"];
  it.each(KEYS)("%s is bilingual in every step, Hindi in Devanagari", (key) => {
    const g = HELP_GUIDES[key];
    expect(g.titleEn && /[ऀ-ॿ]/.test(g.titleHi)).toBe(true);
    for (const step of g.steps) {
      expect(step.en.length).toBeGreaterThan(10);
      expect(step.hi).toMatch(/[ऀ-ॿ]/);
    }
  });

  it("never promises an export or a download (owner ruling 4)", () => {
    for (const key of KEYS) expect(JSON.stringify(HELP_GUIDES[key])).not.toMatch(/export|download/i);
  });
});
