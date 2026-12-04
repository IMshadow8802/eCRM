import { brandFacts } from "./brandFacts";
import type { TicketBrand } from "../../types/api";

const b = (over: Partial<TicketBrand> = {}): TicketBrand => ({
  TicketId: 1, StatusCode: "open", ProductName: null, ProductCode: null, BrandId: 90, BrandName: "Samsung",
  DeskEmail: "care@s.test", SlaHours: 48, BrandTicketNo: null, BrandSentAt: null, BrandDueAt: null, IsPastBrandSla: false, ...over,
});

describe("brandFacts", () => {
  it("nothing without a brand or a send (other companies)", () => {
    expect(brandFacts(null)).toEqual([]);
    expect(brandFacts(b({ BrandId: null }))).toEqual([]);
  });
  it("not sent yet / no desk email", () => {
    expect(brandFacts(b())).toEqual([{ label: "Brand", value: "Samsung" }, { label: "Sent to brand", value: "Not yet" }]);
    expect(brandFacts(b({ DeskEmail: null }))[1]).toEqual({ label: "Sent to brand", value: "No desk email set" });
  });
  it("sent, with the brand's number and a past promise in danger", () => {
    const f = brandFacts(b({ BrandSentAt: "2026-12-01T10:00:00", BrandTicketNo: "SS-1", BrandDueAt: "2026-12-01T12:00:00", IsPastBrandSla: true }));
    expect(f.map((x) => x.label)).toEqual(["Brand", "Sent to brand", "Brand complaint no.", "Brand promise"]);
    expect(f[3]).toMatchObject({ tone: "danger", value: expect.stringMatching(/^Past · was due/) });
    expect(brandFacts(b({ BrandSentAt: "2026-12-01T10:00:00", BrandDueAt: "2026-12-03T10:00:00" }))[2]).toMatchObject({ value: expect.stringMatching(/^By /) });
  });
});
