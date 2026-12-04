import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import dayjs from "dayjs";

vi.mock("../../components/ui/DateField", () => import("../../test/DateFieldStub"));
import LeadCreateModal from "./LeadCreateModal";
import { uploadAttachment } from "../../api/attachmentQueries";
import useAuthStore from "../../stores/useAuthStore";
import { server } from "../../test/mocks/server";
import { pickTime } from "../../test/pickTime";
import renderWithProviders from "../../test/renderWithProviders";

vi.mock("../../api/attachmentQueries", async (importOriginal) => ({
  ...(await importOriginal()),
  uploadAttachment: vi.fn(),
}));

// The assignable roster, not every user — the owner picker must only offer
// people leadController.save will accept (it 403s anyone outside this list).
const USERS = [
  { Id: 1, FullName: "Alice", BranchId: 2, BranchName: "Pune" },
  { Id: 2, FullName: "Bob", BranchId: 2, BranchName: "Pune" },
];
let rosterCalls = 0;
let lastRoster = null;
const SOURCES = [
  { Id: 5, Value: "Website" },
  { Id: 6, Value: "Referral" },
];
// Statuses carry Code + SortOrder — the form defaults to the first 'open' one.
const STATUSES = [
  { Id: 12, Value: "Contacted", Code: "open", SortOrder: 2 },
  { Id: 11, Value: "New", Code: "open", SortOrder: 1 },
  { Id: 13, Value: "Junk", Code: "junk", SortOrder: 3 },
];
const PARTNERS = [
  { Id: 3, Name: "Sharma Traders", City: "Surat", CommType: "pct", CommValue: 10 },
  { Id: 4, Name: "Verma Agency", City: null, CommType: null, CommValue: null },
];
const PRODUCTS = [{ Id: 2, Name: "TV 43in" }];

const json = (data) =>
  HttpResponse.json({ success: true, message: "ok", responseCode: 200, data });

const mockReads = (customFields = []) =>
  server.use(
    http.post("*/api/users/fetchAssignableUsers", async ({ request }) => {
      rosterCalls += 1;
      lastRoster = await request.json();
      return json({ users: USERS });
    }),
    http.post("*/api/config/fetchLookups", async ({ request }) => {
      const { Kind } = await request.json();
      return json({ lookups: Kind === "lead_status" ? STATUSES : SOURCES });
    }),
    http.post("*/api/products/fetchProducts", async () =>
      json({
        products: PRODUCTS,
        pagination: { currentPage: 1, pageSize: 200, totalRecords: 1, totalPages: 1 },
      }),
    ),
    http.post("*/api/config/fetchCustomFields", async () =>
      json({ customFields }),
    ),
    http.post("*/api/partners/fetchPartners", async () => json({ partners: PARTNERS })),
  );

const mockSave = (capture, message = "Lead created") =>
  server.use(
    http.post("*/api/leads/saveLeads", async ({ request }) => {
      capture?.(await request.json());
      return HttpResponse.json({ success: true, message, responseCode: 200, data: { Id: 42, ResponseCode: 200, ResponseMess: "Lead created" } });
    }),
  );

const pick = async (user, testId, optionName) => {
  await user.click(screen.getByTestId(`${testId}-input`));
  await user.click(await screen.findByRole("option", { name: optionName }));
};

afterEach(() => vi.useRealTimers());

describe("LeadCreateModal", () => {
  beforeEach(() => {
    useAuthStore.setState({
      isAuthenticated: true,
      token: null,
      user: { UserId: 1 },
      UserId: 1,
      API_BASE_URL: "https://prdinfotech.in/CRM",
    });
    rosterCalls = 0;
    mockReads();
  });

  it("creates with address, product, remarks and a first follow-up, no pipeline", async () => {
    let captured;
    mockSave((body) => {
      captured = body;
    });
    const onClose = vi.fn();
    renderWithProviders(<LeadCreateModal open onClose={onClose} />, { router: false });
    const user = userEvent.setup();

    await user.type(screen.getByTestId("lead-name"), "Sharma");
    await user.type(screen.getByTestId("lead-mobile"), "9820012345");
    await user.type(screen.getByTestId("lead-company"), "Sharma Traders");
    await user.type(screen.getByTestId("lead-city"), "Pune");
    await user.type(screen.getByTestId("lead-pincode"), "411001");
    await pick(user, "lead-product", "TV 43in");
    await pick(user, "lead-owner", /^Bob/);
    await user.type(screen.getByTestId("lead-remarks"), "Walk-in, wants delivery Friday");
    await user.click(screen.getByTestId("lead-create-submit"));

    await waitFor(() => expect(captured).toBeTruthy());
    expect(captured).toMatchObject({
      Id: 0,
      Name: "Sharma",
      MobileNo: "9820012345",
      Company: "Sharma Traders",
      City: "Pune",
      Pincode: "411001",
      ProductId: 2,
      OwnerId: 2,
      Remarks: "Walk-in, wants delivery Friday",
      StatusId: 11, // the default 'open' status, lowest SortOrder
      FirstFollowupAt: dayjs().format("YYYY-MM-DD"), // today
    });
    expect(captured).not.toHaveProperty("PipelineId");
    expect(captured).not.toHaveProperty("StageId");
    expect(captured.CustomJSON).toBe("[]");
    expect(onClose).toHaveBeenCalled();
  }, 20000);

  describe("177: the phone-enquiry form on the shop floor", () => {
    const SHOP_FLOOR = [{ menuid: 9, parentid: 0, description: "Walk-ins", route: "/sales/walk-ins", permissions: { canView: true } }];
    const PHONE_SOURCES = [...SOURCES, { Id: 13, Value: "Phone", Code: "phone" }];
    beforeEach(() => {
      useAuthStore.setState({ menuRights: SHOP_FLOOR, user: { UserId: 1, BranchId: 1 } });
      server.use(
        http.post("*/api/config/fetchLookups", async ({ request }) => {
          const { Kind } = await request.json();
          return json({ lookups: Kind === "lead_status" ? STATUSES : PHONE_SOURCES });
        }),
        http.post("*/api/routing/nearest", async () => json({ stores: [
          { BranchId: 25, BranchName: "EP Rohini", MatchLen: 6, DistanceKm: 0 },
          { BranchId: 21, BranchName: "EP Pitampura", MatchLen: 5, DistanceKm: 1.9 },
        ] })),
        http.post("*/api/products/lookup", async () => json({ models: [{ ProductId: 7, Code: "UA55DU7700", Name: "Samsung 55", Price: 41990, BrandId: 90 }] })),
        http.post("*/api/leads/fetchLeads", async () => json({ leads: [], pagination: {} })),
        http.post("*/api/customers/fetchCustomers", async () => json({ customers: [], pagination: {} })),
      );
    });
    afterEach(() => useAuthStore.setState({ menuRights: [] }));

    it("starts on Phone, searches models, hides the rare fields, logs the call and sends to the picked showroom", async () => {
      let captured;
      mockSave((b) => { captured = b; });
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getByTestId("lead-source-input")).toHaveValue("Phone"));
      expect(screen.queryByTestId("lead-company")).toBeNull();
      expect(screen.queryByTestId("lead-email")).toBeNull();
      expect(screen.queryByTestId("lead-partner-input")).toBeNull();
      expect(screen.getByTestId("lead-log-call")).toBeInTheDocument();
      await user.type(screen.getByTestId("lead-name"), "Caller");
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      await user.type(screen.getByTestId("lead-pincode"), "110085");
      expect(await screen.findByTestId("lead-pin-hint")).toHaveTextContent("Nearest showroom: EP Rohini (same PIN)");
      expect(screen.getByTestId("lead-pin-hint-use")).toHaveTextContent("Send to EP Rohini");
      fireEvent.click(screen.getByTestId("lead-pin-hint-use"));
      expect(screen.queryByTestId("lead-pin-hint-use")).toBeNull();
      expect(await screen.findByTestId("lead-send-to")).toHaveTextContent("Goes to EP Rohini · unassigned there");
      await user.type(screen.getByTestId("lead-model-input"), "ua55");
      await user.click(await screen.findByTestId("model-option-7"));
      await user.click(screen.getByTestId("lead-more"));
      await user.type(screen.getByTestId("lead-company"), "Home");
      await user.click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(captured).toBeTruthy());
      expect(captured).toMatchObject({ Name: "Caller", MobileNo: "9820012345", Pincode: "110085", SourceId: 13, ProductId: 7, Company: "Home", InboundCall: true, BranchId: 25 });
    }, 20000);

    it("undo keeps the caller's office; unticking the call sends InboundCall false", async () => {
      let captured;
      mockSave((b) => { captured = b; });
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await user.type(screen.getByTestId("lead-name"), "Caller");
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      await user.type(screen.getByTestId("lead-pincode"), "110085");
      fireEvent.click(await screen.findByTestId("lead-pin-hint-use-21"));
      expect(await screen.findByTestId("lead-send-to")).toHaveTextContent("EP Pitampura");
      fireEvent.click(screen.getByTestId("lead-send-to-undo"));
      expect(screen.queryByTestId("lead-send-to")).toBeNull();
      fireEvent.click(screen.getByLabelText("Log this call (incoming) on the lead"));
      await user.click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(captured).toBeTruthy());
      expect(captured.InboundCall).toBe(false);
      expect(captured).not.toHaveProperty("BranchId");
    }, 20000);

    it("Send to clears an owner from another office (it landed at the owner's office), Assign to then lists that showroom's people, Undo restores", async () => {
      server.use(http.post("*/api/users/fetchAssignableUsers", async () =>
        json({ users: [...USERS, { Id: 7, FullName: "Rohini Ravi", BranchId: 25, BranchName: "EP Rohini" }] })));
      let captured;
      mockSave((b) => { captured = b; });
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await user.type(screen.getByTestId("lead-name"), "Caller");
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      await pick(user, "lead-owner", /^Bob/);
      await user.type(screen.getByTestId("lead-pincode"), "110085");
      fireEvent.click(await screen.findByTestId("lead-pin-hint-use"));
      expect(await screen.findByTestId("lead-send-to")).toHaveTextContent("Goes to EP Rohini · unassigned there");
      expect(screen.getByTestId("lead-owner-input")).toHaveValue("");
      await user.click(screen.getByTestId("lead-owner-input"));
      expect(await screen.findByRole("option", { name: /^Rohini Ravi/ })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /^Bob/ })).toBeNull();
      await user.keyboard("{Escape}");
      fireEvent.click(screen.getByTestId("lead-send-to-undo"));
      expect(screen.getByTestId("lead-owner-input")).toHaveValue("Bob");
      fireEvent.click(await screen.findByTestId("lead-pin-hint-use"));
      await user.click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(captured).toBeTruthy());
      expect(captured).toMatchObject({ BranchId: 25, OwnerId: null });
    }, 20000);

    it("Send to keeps an owner who works at that showroom", async () => {
      server.use(http.post("*/api/users/fetchAssignableUsers", async () =>
        json({ users: [...USERS, { Id: 7, FullName: "Rohini Ravi", BranchId: 25, BranchName: "EP Rohini" }] })));
      let captured;
      mockSave((b) => { captured = b; });
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await user.type(screen.getByTestId("lead-name"), "Caller");
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      await pick(user, "lead-owner", /^Rohini Ravi/);
      await user.type(screen.getByTestId("lead-pincode"), "110085");
      fireEvent.click(await screen.findByTestId("lead-pin-hint-use"));
      expect(await screen.findByTestId("lead-send-to")).toHaveTextContent("Goes to EP Rohini");
      await user.click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(captured).toBeTruthy());
      expect(captured).toMatchObject({ BranchId: 25, OwnerId: 7 });
    }, 20000);

    it("a follow-up day with no time gets the floor's time, not midnight (final pass: stored at 00:00)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 2, 14, 10));
      let captured;
      mockSave((b) => { captured = b; });
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await user.type(screen.getByTestId("lead-name"), "Caller");
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      fireEvent.change(screen.getByTestId("lead-followup-date"), { target: { value: "2026-12-05" } });
      await user.click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(captured).toBeTruthy());
      expect(captured.FirstFollowupAt).toBe("2026-12-05T14:30");
    }, 20000);

    it("names a known lead and customer for the typed number, exact matches only", async () => {
      server.use(
        http.post("*/api/leads/fetchLeads", async () => json({ leads: [
          { Id: 872, Name: "Harjeet", MobileNo: "9820012345", StatusName: "Open", OwnerName: "Rohit", BranchName: "EP Rohini" },
          { Id: 873, Name: "Other", MobileNo: "9820012399", AltMobile: null },
        ] })),
        http.post("*/api/customers/fetchCustomers", async () => json({ customers: [{ Id: 252, Name: "Harjeet K", Mobile: "9820012345", BranchName: "EP Rohini" }] })),
      );
      const onClose = vi.fn();
      renderWithProviders(<LeadCreateModal open onClose={onClose} />);
      const user = userEvent.setup();
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      const strip = await screen.findByTestId("lead-known");
      expect(strip).toHaveTextContent("Lead: Harjeet · Open · with Rohit · EP Rohini");
      expect(strip).toHaveTextContent("Customer: Harjeet K · EP Rohini");
      expect(strip).not.toHaveTextContent("Other");
      await user.click(screen.getByTestId("lead-known-open-872"));
      expect(onClose).toHaveBeenCalled();
    }, 20000);

    it("edit keeps the full form and sends neither the call nor an office", async () => {
      let captured;
      mockSave((b) => { captured = b; });
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} lead={{ Id: 9, Name: "A", MobileNo: "9820012345", SourceId: 5 }} />, { router: false });
      expect(await screen.findByTestId("lead-company")).toBeInTheDocument();
      expect(screen.queryByTestId("lead-log-call")).toBeNull();
      await userEvent.setup().click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(captured).toBeTruthy());
      expect(captured).not.toHaveProperty("InboundCall");
      expect(captured.SourceId).toBe(5);
    });
  });

  it("'Assign to' asks the leads roster and the create toast is the server's sentence", async () => {
    // The server names the person (leadController.assignedMessage); the page
    // shows its words, not a sentence rebuilt from the pick.
    mockSave(null, "Lead saved and assigned to Bob Kumar");
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();
    expect(screen.getByText("Assign to")).toBeInTheDocument();
    expect(screen.queryByText("Owner")).toBeNull();
    await user.type(screen.getByTestId("lead-name"), "Sharma");
    await user.type(screen.getByTestId("lead-mobile"), "9820012345");
    await pick(user, "lead-owner", /^Bob/);
    expect(lastRoster).toEqual({ Module: "leads" });
    await user.click(screen.getByTestId("lead-create-submit"));
    expect(await screen.findByText("Lead saved and assigned to Bob Kumar")).toBeInTheDocument();
  }, 20000);

  // Final review I1 (FR-I1): a lead created onto a colleague with files staged.
  // The server accepts the logger's uploads for 15 minutes; a real failure must
  // not send the logger to a record they can no longer open.
  describe("staged files on a lead created for someone else", () => {
    beforeEach(() => {
      URL.createObjectURL = vi.fn(() => "blob:staged");   // jsdom has neither
      URL.revokeObjectURL = vi.fn();
    });
    const createWithFile = async (owner) => {
      mockSave();
      renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
      const user = userEvent.setup();
      await user.type(screen.getByTestId("lead-name"), "Sharma");
      await user.type(screen.getByTestId("lead-mobile"), "9820012345");
      if (owner) await pick(user, "lead-owner", owner);
      await user.upload(screen.getByTestId("attachment-input"), new File(["x"], "site.png", { type: "image/png" }));
      await user.click(screen.getByTestId("lead-create-submit"));
    };

    it("uploads them to the new lead and says nothing about failures", async () => {
      vi.mocked(uploadAttachment).mockReset().mockResolvedValue({ success: true });
      await createWithFile(/^Bob/);
      await waitFor(() => expect(uploadAttachment).toHaveBeenCalledWith(
        expect.objectContaining({ Entity: "lead", EntityId: 42 })));
      expect(screen.queryByText(/failed to upload/)).toBeNull();
    }, 20000);

    // REGRESSION: the warning used to say "add them from the record".
    it("a real failure says to send the files to the assignee", async () => {
      vi.mocked(uploadAttachment).mockReset().mockRejectedValue(new Error("boom"));
      await createWithFile(/^Bob/);
      expect(await screen.findByText("1 file(s) failed to upload — send them to the person it is assigned to")).toBeInTheDocument();
    }, 20000);

    it("kept by the logger, a failure still says to add them from the record", async () => {
      vi.mocked(uploadAttachment).mockReset().mockRejectedValue(new Error("boom"));
      await createWithFile(/^Alice/);   // Alice = me (UserId 1)
      expect(await screen.findByText("1 file(s) failed to upload — add them from the record")).toBeInTheDocument();
    }, 20000);
  });

  it("a save the server answers with success false shows its message and keeps the form open", async () => {
    server.use(http.post("*/api/leads/saveLeads", async () =>
      HttpResponse.json({ success: false, message: "That mobile is already a lead", responseCode: 200 })));
    const onClose = vi.fn();
    renderWithProviders(<LeadCreateModal open onClose={onClose} />, { router: false });
    const user = userEvent.setup();
    await user.type(screen.getByTestId("lead-name"), "Sharma");
    await user.type(screen.getByTestId("lead-mobile"), "9820012345");
    await user.click(screen.getByTestId("lead-create-submit"));
    expect(await screen.findByText("That mobile is already a lead")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  }, 20000);

  it("a create with nobody assigned shows the server's own sentence", async () => {
    mockSave();
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();
    await user.type(screen.getByTestId("lead-name"), "Sharma");
    await user.type(screen.getByTestId("lead-mobile"), "9820012345");
    await user.click(screen.getByTestId("lead-create-submit"));
    expect(await screen.findByText("Lead created")).toBeInTheDocument();
  }, 20000);

  const fillBasics = async (user) => {
    await user.type(screen.getByTestId("lead-name"), "Sharma");
    await user.type(screen.getByTestId("lead-mobile"), "9820012345");
  };

  it("sends the first follow-up with its time", async () => {
    let captured;
    mockSave((b) => { captured = b; });
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();
    await fillBasics(user);
    fireEvent.change(screen.getByTestId("lead-followup-date"), { target: { value: "2099-01-05" } });
    await pickTime(user, "lead-followup-time", "11:00");
    await user.click(screen.getByTestId("lead-create-submit"));
    await waitFor(() => expect(captured).toBeTruthy());
    expect(captured.FirstFollowupAt).toBe("2099-01-05T11:00");
    expect(captured).not.toHaveProperty("FirstFollowupTime");
  }, 20000);

  it("sends null when the first follow-up date is cleared", async () => {
    let captured;
    mockSave((b) => { captured = b; });
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();
    await fillBasics(user);
    fireEvent.change(screen.getByTestId("lead-followup-date"), { target: { value: "" } });
    await user.click(screen.getByTestId("lead-create-submit"));
    await waitFor(() => expect(captured).toBeTruthy());
    expect(captured.FirstFollowupAt).toBeNull();
  }, 20000);

  it("blocks today plus a past time", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date().setHours(14, 10, 0, 0) }); // 14:10 of the real day (DEFAULTS read today() at import)
    let captured;
    mockSave((b) => { captured = b; });
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();
    await fillBasics(user);
    await pickTime(user, "lead-followup-time", "09:00");
    await user.click(screen.getByTestId("lead-create-submit"));
    expect((await screen.findAllByText("Pick a time from now on")).length).toBeGreaterThan(0);
    expect(captured).toBeUndefined();
  }, 20000);

  it("serialises configured custom fields into CustomJSON", async () => {
    let captured;
    mockReads([{ Id: 71, Label: "Region", Type: "text", IsRequired: false }]);
    mockSave((body) => {
      captured = body;
    });
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();

    await user.type(screen.getByTestId("lead-name"), "Beta");
    await user.type(screen.getByTestId("lead-mobile"), "8887776665");
    await pick(user, "lead-source", "Referral");
    await pick(user, "lead-owner", /^Bob/);
    await user.type(screen.getByLabelText("Region"), "West");

    await user.click(screen.getByTestId("lead-create-submit"));

    await waitFor(() => expect(captured).toBeTruthy());
    expect(JSON.parse(captured.CustomJSON)).toEqual([
      { fieldId: 71, type: "text", value: "West" },
    ]);
    expect(captured).toMatchObject({ OwnerId: 2, SourceId: 6, StatusId: 11 });
  }, 20000);

  it("edit mode: prefills the richer form and posts its Id with null CustomJSON", async () => {
    const LEAD = {
      Id: 55,
      Name: "Acme Corp",
      Company: "Acme Pvt Ltd",
      MobileNo: "9990001111",
      AltMobile: "8880002222",
      Email: "acme@example.com",
      Address: "12 MG Road",
      City: "Pune",
      State: "MH",
      Pincode: "411001",
      SourceId: 5,
      ProductId: 2,
      OwnerId: 1,
      EstValue: 15000,
      Remarks: "Prefers evening calls",
    };
    let captured;
    // Custom fields ARE configured — edit mode must still not touch them.
    mockReads([{ Id: 71, Label: "Region", Type: "text", IsRequired: false }]);
    mockSave((body) => {
      captured = body;
    });
    const onClose = vi.fn();
    renderWithProviders(<LeadCreateModal open lead={LEAD} onClose={onClose} />, {
      router: false,
    });
    const user = userEvent.setup();

    expect(screen.getByText("Edit Lead")).toBeInTheDocument();
    expect(screen.getByTestId("lead-name")).toHaveValue("Acme Corp");
    expect(screen.getByTestId("lead-company")).toHaveValue("Acme Pvt Ltd");
    expect(screen.getByTestId("lead-mobile")).toHaveValue("9990001111");
    expect(screen.getByTestId("lead-alt-mobile")).toHaveValue("8880002222");
    expect(screen.getByTestId("lead-email")).toHaveValue("acme@example.com");
    expect(screen.getByTestId("lead-address")).toHaveValue("12 MG Road");
    expect(screen.getByTestId("lead-city")).toHaveValue("Pune");
    expect(screen.getByTestId("lead-state")).toHaveValue("MH");
    expect(screen.getByTestId("lead-pincode")).toHaveValue("411001");
    expect(screen.getByTestId("lead-remarks")).toHaveValue("Prefers evening calls");
    // Custom fields and attachments belong to the detail page in edit mode.
    expect(screen.queryByText("Custom fields")).not.toBeInTheDocument();
    expect(screen.queryByText("Attachments")).not.toBeInTheDocument();

    await user.clear(screen.getByTestId("lead-name"));
    await user.type(screen.getByTestId("lead-name"), "Acme Renamed");
    await user.click(screen.getByTestId("lead-create-submit"));

    await waitFor(() => expect(captured).toBeTruthy());
    expect(captured).toMatchObject({
      Id: 55,
      Name: "Acme Renamed",
      Company: "Acme Pvt Ltd",
      MobileNo: "9990001111",
      Address: "12 MG Road",
      City: "Pune",
      State: "MH",
      Pincode: "411001",
      SourceId: 5,
      ProductId: 2,
      EstValue: 15000,
      Remarks: "Prefers evening calls",
    });
    expect(captured).not.toHaveProperty("PipelineId");
    expect(captured).not.toHaveProperty("StageId");
    // null CustomJSON = sp_SaveLead skips the merge, stored values survive.
    expect(captured.CustomJSON).toBeNull();
    expect(onClose).toHaveBeenCalled();
  }, 20000);

  it("edit hides Assign to and Status and sends neither", async () => {
    let captured;
    mockSave((body) => {
      captured = body;
    });
    renderWithProviders(
      <LeadCreateModal
        open
        lead={{ Id: 9, Name: "Acme", MobileNo: "9998887776", City: "Pune" }}
        onClose={() => {}}
      />,
      { router: false },
    );
    expect(screen.queryByTestId("lead-owner-input")).toBeNull();
    expect(screen.queryByTestId("lead-status-input")).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByTestId("lead-create-submit"));
    await waitFor(() => expect(captured).toBeTruthy());
    expect(captured).toMatchObject({ Id: 9, City: "Pune", MobileNo: "9998887776", CustomJSON: null });
    expect(captured.OwnerId).toBeUndefined();
    expect(captured.StatusId).toBeUndefined();
    expect(captured.FirstFollowupAt).toBeUndefined();
    // Edit never shows the owner picker, so it must never pull the roster.
    expect(rosterCalls).toBe(0);
  }, 20000);

  it("blocks submit and skips saveLeads when required fields are empty or the email is malformed", async () => {
    const saveSpy = vi.fn();
    mockSave(saveSpy);
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();

    await user.type(screen.getByTestId("lead-email"), "not-an-email");
    await user.click(screen.getByTestId("lead-create-submit"));

    expect(await screen.findByText("Name is required")).toBeInTheDocument();
    expect(screen.getByText("Mobile number is required")).toBeInTheDocument();
    expect(screen.getByText("Invalid email")).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  }, 20000);

  it("rejects a mobile that isn't ten digits and posts nothing", async () => {
    const saveSpy = vi.fn();
    mockSave(saveSpy);
    renderWithProviders(<LeadCreateModal open onClose={() => {}} />, { router: false });
    const user = userEvent.setup();

    await user.type(screen.getByTestId("lead-name"), "Sharma");
    await user.type(screen.getByTestId("lead-mobile"), "12345");
    await user.click(screen.getByTestId("lead-create-submit"));

    expect(await screen.findByText("Mobile number must be 10 digits")).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  }, 20000);

  describe("partner", () => {
    const asViewer = () =>
      useAuthStore.setState({ access: { isAdmin: false, modules: { partners: { view: true } } } });
    const fillRequired = async (user) => {
      await user.type(screen.getByTestId("lead-name"), "Acme");
      await user.type(screen.getByTestId("lead-mobile"), "9990001111");
    };
    const submit = async (user) => {
      let body;
      mockSave((b) => { body = b; });
      await user.click(screen.getByTestId("lead-create-submit"));
      await waitFor(() => expect(body).toBeTruthy());
      return body;
    };

    beforeEach(() => useAuthStore.setState({ access: null }));

    it("sends the chosen PartnerId and shows no commission fields without partners view", async () => {
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await fillRequired(user);
      await pick(user, "lead-partner", "Sharma Traders · Surat");
      expect(screen.queryByTestId("lead-comm-type-input")).toBeNull();
      const body = await submit(user);
      expect(body.PartnerId).toBe(3);
      expect(body).not.toHaveProperty("CommType");
      expect(body).not.toHaveProperty("CommValue");
    });

    it("with partners view fills the usual rule, and sends edited terms", async () => {
      asViewer();
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await fillRequired(user);
      await pick(user, "lead-partner", "Sharma Traders · Surat");
      expect(screen.getByTestId("lead-comm-type-input")).toHaveValue("Percent of deal value");
      expect(screen.getByTestId("lead-comm-value")).toHaveValue("10");
      await pick(user, "lead-comm-type", "Fixed amount");
      await user.clear(screen.getByTestId("lead-comm-value"));
      await user.type(screen.getByTestId("lead-comm-value"), "5000");
      const body = await submit(user);
      expect(body).toMatchObject({ PartnerId: 3, CommType: "fixed", CommValue: 5000 });
    });

    it("a partner with no usual rule starts at No commission and sends nulls", async () => {
      asViewer();
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await fillRequired(user);
      await pick(user, "lead-partner", "Verma Agency");
      expect(screen.queryByTestId("lead-comm-value")).toBeNull();
      const body = await submit(user);
      expect(body).toMatchObject({ PartnerId: 4, CommType: null, CommValue: null });
    });

    it("refuses a percentage over 100 and posts nothing", async () => {
      asViewer();
      let called = false;
      server.use(http.post("*/api/leads/saveLeads", async () => { called = true; return json({ Id: 1 }); }));
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await fillRequired(user);
      await pick(user, "lead-partner", "Sharma Traders · Surat");
      await user.clear(screen.getByTestId("lead-comm-value"));
      await user.type(screen.getByTestId("lead-comm-value"), "150");
      await user.click(screen.getByTestId("lead-create-submit"));
      expect(await screen.findByText("A percentage cannot be over 100")).toBeInTheDocument();
      expect(called).toBe(false);
    });

    it("clearing the partner sends PartnerId null and hides the commission fields", async () => {
      asViewer();
      renderWithProviders(
        <LeadCreateModal open lead={{ Id: 8, Name: "Acme", MobileNo: "9990001111", PartnerId: 3, CommType: "pct", CommValue: 10 }} onClose={vi.fn()} />,
        { router: false },
      );
      const user = userEvent.setup();
      expect(screen.getByTestId("lead-comm-value")).toHaveValue("10");
      await waitFor(() => expect(screen.getByTestId("lead-partner-input")).toHaveValue("Sharma Traders · Surat"));
      fireEvent.click(screen.getByTestId("lead-partner-input").closest(".MuiAutocomplete-root").querySelector('[aria-label="Clear"]'));
      expect(screen.queryByTestId("lead-comm-type-input")).toBeNull();
      const body = await submit(user);
      expect(body).toMatchObject({ PartnerId: null, CommType: null, CommValue: null });
    });

    it("picking another partner then going back to the lead's own restores its agreed terms", async () => {
      asViewer();
      renderWithProviders(
        <LeadCreateModal open lead={{ Id: 8, Name: "Acme", MobileNo: "9990001111", PartnerId: 3, CommType: "fixed", CommValue: 2500 }} onClose={vi.fn()} />,
        { router: false },
      );
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getByTestId("lead-partner-input")).toHaveValue("Sharma Traders · Surat"));
      await pick(user, "lead-partner", "Verma Agency");
      expect(screen.queryByTestId("lead-comm-value")).toBeNull();
      await pick(user, "lead-partner", "Sharma Traders · Surat");
      expect(screen.getByTestId("lead-comm-value")).toHaveValue("2500");
      const body = await submit(user);
      expect(body).toMatchObject({ PartnerId: 3, CommType: "fixed", CommValue: 2500 });
    });

    it("list row (no terms): pick another partner then back sends no terms", async () => {
      asViewer();
      renderWithProviders(
        <LeadCreateModal open lead={{ Id: 8, Name: "Acme", MobileNo: "9990001111", PartnerId: 3, PartnerName: "Sharma Traders" }} onClose={vi.fn()} />,
        { router: false },
      );
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getByTestId("lead-partner-input")).toHaveValue("Sharma Traders · Surat"));
      await pick(user, "lead-partner", "Verma Agency");
      await pick(user, "lead-partner", "Sharma Traders · Surat");
      const body = await submit(user);
      expect(body.PartnerId).toBe(3);
      expect(body).not.toHaveProperty("CommType");
      expect(body).not.toHaveProperty("CommValue");
    });

    it("edit from the lead page prefills partner and terms", async () => {
      asViewer();
      renderWithProviders(
        <LeadCreateModal open lead={{ Id: 8, Name: "Acme", MobileNo: "9990001111", PartnerId: 3, CommType: "fixed", CommValue: 2500 }} onClose={vi.fn()} />,
        { router: false },
      );
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getByTestId("lead-partner-input")).toHaveValue("Sharma Traders · Surat"));
      expect(screen.getByTestId("lead-comm-type-input")).toHaveValue("Fixed amount");
      expect(screen.getByTestId("lead-comm-value")).toHaveValue("2500");
      const body = await submit(user);
      expect(body).toMatchObject({ PartnerId: 3, CommType: "fixed", CommValue: 2500 });
    });

    it("edit from the list (row has no terms) prefills partner only and never sends terms", async () => {
      asViewer();
      renderWithProviders(
        <LeadCreateModal open lead={{ Id: 8, Name: "Acme", MobileNo: "9990001111", PartnerId: 3, PartnerName: "Sharma Traders" }} onClose={vi.fn()} />,
        { router: false },
      );
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getByTestId("lead-partner-input")).toHaveValue("Sharma Traders · Surat"));
      expect(screen.queryByTestId("lead-comm-type-input")).toBeNull();
      const body = await submit(user);
      expect(body.PartnerId).toBe(3);
      expect(body).not.toHaveProperty("CommType");
    });

    it("a deactivated partner still shows on edit and re-saves unchanged", async () => {
      renderWithProviders(
        <LeadCreateModal open lead={{ Id: 8, Name: "Acme", MobileNo: "9990001111", PartnerId: 99, PartnerName: "Old Agency" }} onClose={vi.fn()} />,
        { router: false },
      );
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getByTestId("lead-partner-input")).toHaveValue("Old Agency (inactive)"));
      const body = await submit(user);
      expect(body.PartnerId).toBe(99);
    });

    it("a whitespace-only commission is refused, not sent as 0%", async () => {
      asViewer();
      let called = false;
      server.use(http.post("*/api/leads/saveLeads", async () => { called = true; return json({ Id: 1 }); }));
      renderWithProviders(<LeadCreateModal open onClose={vi.fn()} />, { router: false });
      const user = userEvent.setup();
      await fillRequired(user);
      await pick(user, "lead-partner", "Sharma Traders · Surat");
      await user.clear(screen.getByTestId("lead-comm-value"));
      await user.type(screen.getByTestId("lead-comm-value"), "  ");
      await user.click(screen.getByTestId("lead-create-submit"));
      expect(await screen.findByText("Enter the commission")).toBeInTheDocument();
      expect(called).toBe(false);
    });
  });
});
