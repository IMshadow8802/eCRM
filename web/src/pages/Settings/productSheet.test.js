import { describe, expect, it } from "vitest";

import { BASE_TARGETS, REASONS, buildRows, cleanMoney, cleanQty, guessMapping, targetsFor } from "./productSheet";

const OFFICES = [
  { Id: 25, BranchName: "Rohini", StockCode: "ROHINI" },
  { Id: 40, BranchName: "Bawana WH", StockCode: "godown1" },
  { Id: 2, BranchName: "Delhi region", StockCode: null },
];

describe("productSheet", () => {
  it("offers the fixed targets, then one stock target per office with a stock code", () => {
    expect(targetsFor(OFFICES).map((t) => t.value)).toEqual([...BASE_TARGETS.map((t) => t.value), "stock:ROHINI", "stock:GODOWN1"]);
    expect(targetsFor(OFFICES).at(-1).label).toBe("Stock at Bawana WH");
    expect(targetsFor()).toEqual(BASE_TARGETS);
  });

  it("guesses headings, a stock code heading is that office's stock, each target once", () => {
    expect(guessMapping(["Model No.", "Product Name", "DP", "M.R.P", "Incentive", "Rohini", "GODOWN1", "Remarks", "Model code"], OFFICES))
      .toEqual(["Code", "Name", "Price", "MRP", "Incentive", "stock:ROHINI", "stock:GODOWN1", "ignore", "ignore"]);
    expect(guessMapping(["SKU", "Selling price", "Description"])).toEqual(["Code", "Price", "Name"]);
  });

  it("167: guesses Brand from brand / make and Category from category / type", () => {
    expect(guessMapping(["Model", "Brand", "Product Category", "Price"])).toEqual(["Code", "Brand", "Category", "Price"]);
    expect(guessMapping(["Model", "Make", "Type", "Product name"])).toEqual(["Code", "Brand", "Category", "Name"]);
  });

  it("167: Brand and Category travel as trimmed text, blank left out", () => {
    expect(buildRows([["a1", " LG ", " TV "], ["a2", "", ""]], ["Code", "Brand", "Category"])).toEqual([
      { RowNo: 1, Code: "A1", Brand: "LG", Category: "TV" },
      { RowNo: 2, Code: "A2" },
    ]);
  });

  it("cleans money and stock cells", () => {
    expect([cleanMoney("₹ 41,990.00"), cleanMoney(""), cleanMoney("Rs. 500"), cleanMoney("abc")]).toEqual(["41990.00", null, "500", "abc"]);
    expect([cleanQty("3"), cleanQty("1,200"), cleanQty("4.0"), cleanQty(""), cleanQty("2.5"), cleanQty("-1")]).toEqual([3, 1200, 4, undefined, "2.5", "-1"]);
  });

  it("builds rows: code upper-cased, blank money left out, stock by code, blank rows dropped, RowNo kept", () => {
    const mapping = ["Code", "Name", "Price", "MRP", "ignore", "stock:ROHINI", "stock:GODOWN1"];
    const rows = [
      [" ua55du7700 ", "Crystal 55", "41,990", "", "x", "3", ""],
      ["", "", "", "", "", "", ""],
      ["QA65", "", "", "60000", "", "", "2.5"],
    ];
    expect(buildRows(rows, mapping)).toEqual([
      { RowNo: 1, Code: "UA55DU7700", Name: "Crystal 55", Price: "41990", Stock: { ROHINI: 3 } },
      { RowNo: 3, Code: "QA65", Name: null, MRP: "60000", Stock: { GODOWN1: "2.5" } },
    ]);
  });

  it("names every reason the server sends", () => {
    for (const r of ["no_code", "bad_code", "bad_number", "repeated", "name_taken", "bad_stock"]) expect(REASONS[r]).toBeTruthy();
  });
});
