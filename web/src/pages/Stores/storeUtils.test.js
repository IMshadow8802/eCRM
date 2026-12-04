import { describe, it, expect } from "vitest";
import { ALL, filterStores, mapsUrl, pinText, regionTabs } from "./storeUtils";

const S = [
  { BranchId: 25, BranchName: "EP Rohini", ParentName: "Delhi", Address: "Rohini, Delhi", Pincode: "110085" },
  { BranchId: 35, BranchName: "EP Karnal", ParentName: "Haryana", Address: "Kunjpura Road", Pincode: "132001" },
  { BranchId: 26, BranchName: "EP Rajouri", ParentName: "Delhi", Address: null, Pincode: null },
  { BranchId: 99, BranchName: "Loose", ParentName: null, Address: "x", Pincode: "999999" },
];

describe("stores helpers", () => {
  it("regionTabs counts stores per parent office, All first, then by name", () => {
    expect(regionTabs(S)).toEqual([
      { value: ALL, label: "All", badge: 4 },
      { value: "Delhi", label: "Delhi", badge: 2 },
      { value: "Haryana", label: "Haryana", badge: 1 },
      { value: "No region", label: "No region", badge: 1 },
    ]);
    expect(regionTabs([])).toEqual([{ value: ALL, label: "All", badge: 0 }]);
  });

  it("filterStores searches name, address and PIN, then narrows to the region", () => {
    const ids = (o) => filterStores(S, o).map((s) => s.BranchId);
    expect(ids()).toEqual([25, 35, 26, 99]);
    expect(ids({ q: "  ROHINI " })).toEqual([25]);
    expect(ids({ q: "kunjpura" })).toEqual([35]);
    expect(ids({ q: "1320" })).toEqual([35]);
    expect(ids({ region: "Delhi" })).toEqual([25, 26]);
    expect(ids({ region: "Delhi", q: "karnal" })).toEqual([]);
    expect(ids({ region: "No region" })).toEqual([99]);
  });

  it("mapsUrl / pinText need both coordinates", () => {
    expect(mapsUrl(28.69911, "77.11866")).toBe("https://www.google.com/maps/search/?api=1&query=28.69911,77.11866");
    expect(pinText("28.5", 77)).toBe("28.5, 77");
    expect(mapsUrl(null, 77)).toBeNull();
    expect(mapsUrl(28, "")).toBeNull();
    expect(pinText(undefined, undefined)).toBeNull();
  });
});
