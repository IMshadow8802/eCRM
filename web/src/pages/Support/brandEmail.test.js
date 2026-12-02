import { describe, it, expect } from "vitest";
import { modelText, buildBrandEmail, mailtoHref } from "./brandEmail";

const row = {
  TicketNo: "TKT-000042", Category: "Repair", Subject: "No cooling", Description: "Stopped cooling on Sunday",
  CustomerName: "Harjeet Kaur", ContactPerson: null, Mobile: "9810823710", AltMobile: null,
  Address: "12 Sector 7", City: "Rohini", Pincode: "110085", ProductName: "Samsung 1.5T AC", ProductCode: "AR18",
  SerialNo: "SN123", PurchaseDate: "2026-06-01T00:00:00", BrandName: "Samsung", DeskEmail: " care@s.test , cc@s.test",
};

describe("buildBrandEmail", () => {
  it("addresses the desk and carries the facts the brand asks for", () => {
    const e = buildBrandEmail(row);
    expect(e.to).toBe("care@s.test,cc@s.test");
    expect(e.subject).toBe("Service complaint TKT-000042 - AR18 - Harjeet Kaur");
    for (const t of ["Dear Samsung service team,", "Our reference: TKT-000042", "Mobile: 9810823710", "Address: 12 Sector 7, Rohini, 110085",
      "Product: Samsung 1.5T AC (model AR18)", "Serial number: SN123", "Purchase date: 01-06-2026", "Problem: No cooling", "Stopped cooling on Sunday"]) {
      expect(e.body).toContain(t);
    }
  });

  it("a name that already carries the model code says it once (regression: 'Samsung TV UA43 (model UA43)')", () => {
    const e = buildBrandEmail({ ...row, ProductName: "Samsung TV UA43F5600FUXXL", ProductCode: "ua43f5600fuxxl" });
    expect(e.body).toContain("Product: Samsung TV UA43F5600FUXXL\n");
    expect(modelText({ ProductName: null, ProductCode: "AR18" }, () => "x")).toBe("AR18");
    expect(modelText({ ProductName: null, ProductCode: null }, () => "x")).toBeNull();
  });

  it("no product: no model line and no model in the subject; blank facts leave no empty lines", () => {
    const e = buildBrandEmail({ ...row, ProductName: null, ProductCode: null, SerialNo: null, PurchaseDate: null, Description: null });
    expect(e.subject).toBe("Service complaint TKT-000042 - Harjeet Kaur");
    expect(e.body).not.toMatch(/Product:|Serial number:|Purchase date:|: \n/);
  });

  it("mailtoHref encodes subject and body", () => {
    expect(mailtoHref({ to: "a@b.c", subject: "x & y", body: "l1\nl2" })).toBe("mailto:a@b.c?subject=x%20%26%20y&body=l1%0Al2");
  });
});
