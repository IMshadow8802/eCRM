const { cleanRows, cleanCode, cleanMoney, cleanStock, MAX_CHUNK } = require("../../../src/utils/productImport");

describe("cleanCode", () => {
  it("trims and upper-cases", () => expect(cleanCode("  ua55du7700 ")).toEqual({ code: "UA55DU7700" }));
  it("refuses 9.82E+09 as a code", () => {
    expect(cleanCode("9.82E+09")).toEqual({ reason: "bad_code" });
    expect(cleanCode("8.8e12")).toEqual({ reason: "bad_code" });
  });
  it("drops the .0 Excel adds to a whole-number code", () => expect(cleanCode("8806094.0")).toEqual({ code: "8806094" }));
  it("blank is no_code, over 50 characters is bad_code", () => {
    expect(cleanCode(null)).toEqual({ reason: "no_code" });
    expect(cleanCode("  ")).toEqual({ reason: "no_code" });
    expect(cleanCode("A".repeat(51))).toEqual({ reason: "bad_code" });
  });
});

describe("cleanMoney", () => {
  it("left out stays undefined; numbers and ₹/comma strings parse", () => {
    expect(cleanMoney(undefined)).toBeUndefined();
    expect(cleanMoney("")).toBeUndefined();
    expect(cleanMoney(41990)).toBe(41990);
    expect(cleanMoney("₹ 41,990.505")).toBe(41990.51);
    expect(cleanMoney(0)).toBe(0);
  });
  it("negative or unreadable is NaN", () => {
    expect(cleanMoney(-1)).toBeNaN();
    expect(cleanMoney("abc")).toBeNaN();
  });
});

describe("cleanStock", () => {
  it("upper-cases keys, drops blanks, keeps a bad cell as text for the procedure", () => {
    expect(cleanStock({ " rohini ": "3", godown1: 40, narela: "", dwarka: null, karnal: "2.5" }))
      .toEqual({ ROHINI: 3, GODOWN1: 40, KARNAL: "2.5" });
  });
  it("non-objects and empty maps are null", () => {
    expect(cleanStock(null)).toBeNull();
    expect(cleanStock([1])).toBeNull();
    expect(cleanStock({ a: "" })).toBeNull();
  });
  it("caps the number of columns", () => {
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`S${i}`, 1]));
    expect(Object.keys(cleanStock(many))).toHaveLength(200);
  });
});

describe("cleanRows", () => {
  it("negative price is dropped with a reason", () => {
    expect(cleanRows([{ RowNo: 4, Code: "ua55", Price: -5 }])).toEqual({ rows: [], skipped: [{ RowNo: 4, Code: "UA55", Reason: "bad_number" }] });
  });
  it("keeps only given money fields, defaults RowNo to position + 1", () => {
    expect(cleanRows([{ Code: "a", Name: " TV ", MRP: "100" }, { Code: "b", Incentive: 0, Stock: { x: 1 } }]).rows).toEqual([
      { RowNo: 1, Code: "A", Name: "TV", MRP: 100 },
      { RowNo: 2, Code: "B", Name: null, Incentive: 0, Stock: { X: 1 } },
    ]);
  });
  it("167: Brand and Category travel trimmed (200 chars) only when the cell has text", () => {
    expect(cleanRows([{ Code: "a", Brand: " LG ", Category: " TV " }, { Code: "b", Brand: "  ", Category: null }, { Code: "c", Brand: 5, Category: "x".repeat(250) }]).rows).toEqual([
      { RowNo: 1, Code: "A", Name: null, Brand: "LG", Category: "TV" },
      { RowNo: 2, Code: "B", Name: null },
      { RowNo: 3, Code: "C", Name: null, Brand: "5", Category: "x".repeat(200) },
    ]);
  });
  it("a missing code is no_code", () => {
    expect(cleanRows([{ RowNo: 2 }]).skipped).toEqual([{ RowNo: 2, Code: null, Reason: "no_code" }]);
  });
  it("defaults to no rows and exports the chunk size", () => {
    expect(cleanRows()).toEqual({ rows: [], skipped: [] });
    expect(MAX_CHUNK).toBe(500);
  });
});
