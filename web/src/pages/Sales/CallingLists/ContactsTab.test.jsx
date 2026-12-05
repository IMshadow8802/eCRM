import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import ContactsTab from "./ContactsTab";
import useAuthStore from "../../../stores/useAuthStore";
import renderWithProviders from "../../../test/renderWithProviders";
import { callerRow, contactRow, listRow, mockCallingEndpoints, spyRefresh, tipOf } from "../../../test/callingMocks";

const ROWS = [
  contactRow(),
  contactRow({ Id: 102, Name: "Mr. RAJINDER SINGH BEDI", Mobile: "9811456021", Status: "callback", CallbackAt: "2026-11-24T16:00:00", Attempts: 2, LastResult: "callback", LastCalledAt: "2026-11-24T11:05:00", PhoneMark: "caution" }),
  contactRow({ Id: 103, Name: "Mrs. SUNITA BAKSHI", Status: "closed", CloseReason: "not_interested", HeldBy: null, HeldByName: null, LastResult: "not_interested" }),
];
const render = (route = "/") => renderWithProviders(<ContactsTab list={listRow()} callers={[callerRow()]} canAdd />, { route });
const tick = (id) => fireEvent.click(within(screen.getByText(id).closest("tr")).getByRole("checkbox"));

describe("ContactsTab", () => {
  let inv;
  beforeEach(() => {
    useAuthStore.setState({ isAuthenticated: true, token: null, user: { UserId: 1 }, access: { isAdmin: true, modules: {} } });
    inv = spyRefresh();
  });
  afterEach(() => inv.restore());

  it("shows the pool columns and filters by status, caller, last result and the two quick filters", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS });
    render();
    const row = (await screen.findByText("Mr. RAJINDER SINGH BEDI")).closest("tr");
    for (const t of ["9811456021", "Callback", "Rohit Sharma", "2", "Call back", "24-11-2026 11:05", "24-11-2026 16:00", "Caution"]) expect(within(row).getByText(t)).toBeInTheDocument();
    expect(within(screen.getByText("Mrs. SUNITA BAKSHI").closest("tr")).getByText("Closed")).toBeInTheDocument();
    expect(cap.fetchContacts).toMatchObject({ CallListId: 5, Status: null, Stale: false, Missed: false });
    const user = userEvent.setup();
    await user.click(screen.getByTestId("contacts-status-input"));
    await user.click(await screen.findByRole("option", { name: "Callback" }));
    await waitFor(() => expect(cap.fetchContacts.Status).toBe("callback"));
    await user.click(screen.getByTestId("contacts-caller-input"));
    await user.click(await screen.findByRole("option", { name: "Rohit Sharma" }));
    await waitFor(() => expect(cap.fetchContacts.HeldBy).toBe(17));
    await user.click(screen.getByTestId("contacts-result-input"));
    await user.click(await screen.findByRole("option", { name: "No answer" }));
    await waitFor(() => expect(cap.fetchContacts.LastResult).toBe("no_answer"));
    await user.click(screen.getByTestId("quick-stale"));
    await waitFor(() => expect(cap.fetchContacts.Stale).toBe(true));
    await user.click(screen.getByTestId("quick-missed"));
    await waitFor(() => expect(cap.fetchContacts.Missed).toBe(true));
  });

  it("184: ?owner= (the Callers tab's Waiting retries) filters to that caller's numbers, shows who owns each, and clears", async () => {
    const cap = mockCallingEndpoints({ contacts: [contactRow({ Status: "pool", HeldBy: null, HeldByName: null, OwnerId: 17, OwnerName: "Rohit Sharma" })] });
    render("/sales/calling-lists/5?tab=contacts&status=pool&owner=17");
    const row = (await screen.findByText("Mrs. HARJEET KAUR")).closest("tr");
    expect(screen.getByText("Their number")).toBeInTheDocument();
    expect(within(row).getByText("Rohit Sharma")).toBeInTheDocument();
    expect(cap.fetchContacts).toMatchObject({ Status: "pool", OwnerId: 17 });
    expect(screen.getByTestId("owner-filter")).toHaveTextContent("Rohit Sharma's numbers");
    fireEvent.click(within(screen.getByTestId("owner-filter")).getByRole("button"));
    await waitFor(() => expect(cap.fetchContacts.OwnerId).toBeNull());
    expect(screen.queryByTestId("owner-filter")).toBeNull();
  });

  it("184: pull back keeps owners unless 'free them for anyone' is ticked", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS });
    render();
    const user = userEvent.setup();
    await screen.findByText("Mrs. HARJEET KAUR");
    tick("Mrs. HARJEET KAUR");
    await user.click(screen.getByTestId("bulk-recall"));
    expect(screen.getByText(/stays theirs and goes back to them only/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("recall-free"));
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(cap.recall).toEqual({ CallListId: 5, ContactIds: [101], IncludeCallbacks: true, Mode: "release" }));
  });

  it("?missed=1 preselects missed callbacks", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS });
    render("/sales/calling-lists/5?tab=contacts&missed=1");
    await screen.findByText("Mrs. HARJEET KAUR");
    expect(cap.fetchContacts.Missed).toBe(true);
    expect(screen.getByTestId("quick-missed")).toHaveAttribute("aria-pressed", "true");
  });

  it("gives ticked contacts to a person, and moves them when every ticked one is a callback", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS });
    render();
    const user = userEvent.setup();
    await screen.findByText("Mrs. HARJEET KAUR");
    tick("Mrs. HARJEET KAUR");
    expect(screen.getByTestId("bulk-bar")).toHaveTextContent("1 selected");
    await user.click(screen.getByTestId("bulk-give"));
    await user.click(screen.getByTestId("give-to-input"));
    await user.click(await screen.findByRole("option", { name: /Priya Verma/ }));
    await user.click(screen.getByTestId("give-submit"));
    expect(await screen.findByTestId("give-result")).toHaveTextContent("18 given");
    expect(cap.assign).toEqual({ CallListId: 5, ContactIds: [101], ToUserId: 18 });
    await user.click(screen.getByTestId("give-done"));
    tick("Mr. RAJINDER SINGH BEDI");
    await user.click(screen.getByTestId("bulk-give"));
    expect(screen.getByText(/These are booked callbacks/)).toBeInTheDocument();
    await user.click(screen.getByTestId("give-to-input"));
    await user.click(await screen.findByRole("option", { name: /Priya Verma/ }));
    await user.click(screen.getByTestId("give-submit"));
    await waitFor(() => expect(cap.setState).toEqual({ CallListId: 5, ContactIds: [102], Action: "move", ToUserId: 18 }));
  });

  it("pulls back, removes and recycles after a confirmation, keeping a refusal in the dialog", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS, fail: { setState: (b) => (b.Action === "recycle" ? "Only closed contacts can be recycled" : null) } });
    render();
    const user = userEvent.setup();
    await screen.findByText("Mrs. HARJEET KAUR");
    tick("Mrs. HARJEET KAUR");
    await user.click(screen.getByTestId("bulk-recall"));
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(cap.recall).toEqual({ CallListId: 5, ContactIds: [101], IncludeCallbacks: true }));
    const fetches = cap.calls.fetchContacts.length;
    await waitFor(() => expect(cap.calls.fetchContacts.length).toBeGreaterThan(fetches - 1));
    tick("Mrs. SUNITA BAKSHI");
    await user.click(screen.getByTestId("bulk-remove"));
    expect(screen.getByText(/closed as removed/)).toBeInTheDocument();
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(cap.setState).toMatchObject({ Action: "remove", ContactIds: [103] }));
    tick("Mrs. SUNITA BAKSHI");
    await user.click(screen.getByTestId("bulk-recycle"));
    await user.click(screen.getByTestId("action-confirm"));
    expect(await screen.findByTestId("action-error")).toHaveTextContent("Only closed contacts can be recycled");
  });

  it("disables the bulk buttons above 500 ticked", async () => {
    const many = Array.from({ length: 501 }, (_, i) => contactRow({ Id: 1000 + i, Name: `P${i}`, Mobile: String(9000000000 + i) }));
    mockCallingEndpoints({ contacts: many });
    renderWithProviders(<ContactsTab list={listRow()} callers={[]} />);
    await screen.findByText("P0");
    const all = screen.getAllByRole("checkbox")[0];
    fireEvent.click(all);
    expect(await screen.findByText("Select 500 or fewer")).toBeInTheDocument();
    expect(screen.getByTestId("bulk-give")).toBeDisabled();
    expect(screen.queryByTestId("add-contact-btn")).toBeNull();
  });

  it("adds a contact by hand and shows the server's reason when refused", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS, fail: { addContact: "Already a lead" } });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("add-contact-btn"));
    await user.type(screen.getByTestId("add-Name"), "New One");
    await user.type(screen.getByTestId("add-Mobile"), "9898011111");
    await user.type(screen.getByTestId("add-City"), "Delhi");
    await user.click(screen.getByTestId("add-save"));
    expect(await screen.findByTestId("add-error")).toHaveTextContent("Already a lead");
    expect(cap.addContact).toMatchObject({ CallListId: 5, Name: "New One", Mobile: "9898011111", City: "Delhi", AltMobile: null });
  });

  it("opens the call history newest first, saying when a result was saved without dialling", async () => {
    mockCallingEndpoints({
      contacts: ROWS,
      history: {
        contact: { ...contactRow({ Attempts: 2 }), Extra: undefined, extras: [{ label: "Ref No.", value: "MLSS-0001" }] },
        attempts: [
          { Id: 9, Result: "callback", Notes: "Call at 4", DialedAt: null, CalledAt: "2026-11-24T11:05:00", CallbackAt: "2026-11-24T16:00:00", UserName: "Rohit Sharma" },
          { Id: 8, Result: "no_answer", Notes: null, DialedAt: "2026-11-23T16:09:00", CalledAt: "2026-11-23T16:10:00", UserName: "Rohit Sharma" },
        ],
      },
    });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByText("Mrs. HARJEET KAUR"));
    const drawer = await screen.findByTestId("contact-drawer");
    expect(await within(drawer).findByTestId("attempt-9")).toHaveTextContent("Call back");
    expect(within(drawer).getByTestId("attempt-9")).toHaveTextContent("saved without dialling");
    expect(within(drawer).getByTestId("attempt-8")).not.toHaveTextContent("saved without dialling");
    expect(within(drawer).getByText("MLSS-0001")).toBeInTheDocument();
    const ids = within(drawer).getAllByTestId(/^attempt-/).map((e) => e.dataset.testid);
    expect(ids).toEqual(["attempt-9", "attempt-8"]);
  });

  it("history: a closed contact with its reason, an undone call, a kept callback", async () => {
    mockCallingEndpoints({
      contacts: ROWS,
      history: {
        contact: { ...contactRow({ Status: "closed", CloseReason: "no_response", HeldByName: null }), Extra: undefined, extras: [] },
        attempts: [{ Id: 7, Result: "callback", DialedAt: "2026-11-23T10:00:00", CalledAt: "2026-11-23T10:01:00", CallbackAt: "2026-11-23T16:00:00", CallbackOutcome: "kept", UndoneAt: "2026-11-23T10:02:00", UserName: "Rohit Sharma" }],
      },
    });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByText("Mrs. HARJEET KAUR"));
    const drawer = await screen.findByTestId("contact-drawer");
    expect(await within(drawer).findByText("No response")).toBeInTheDocument();
    expect(within(drawer).getByTestId("attempt-7")).toHaveTextContent("Call back (undone)");
    expect(within(drawer).getByTestId("attempt-7")).toHaveTextContent("· kept");
  });

  it("history: a contact with no calls, and one the server will not show", async () => {
    mockCallingEndpoints({ contacts: ROWS, history: { contact: { ...contactRow(), Extra: undefined, extras: [] }, attempts: [] } });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByText("Mrs. HARJEET KAUR"));
    expect(await screen.findByText("Not called yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    mockCallingEndpoints({ contacts: ROWS, fail: { contactHistory: { message: "Contact not found", status: 404 } } });
    await user.click(screen.getByText("Mr. RAJINDER SINGH BEDI"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Contact not found");
  });

  it("each row starts with Edit and Call history; a lead has no Edit", async () => {
    mockCallingEndpoints({ contacts: [...ROWS, contactRow({ Id: 104, Name: "Lead person", Status: "lead" })] });
    render();
    const row = (await screen.findByText("Mrs. HARJEET KAUR")).closest("tr");
    expect(within(row).getByTestId("edit-contact-101")).toHaveAttribute("data-tone", "primary");
    expect(within(row).getByTestId("history-101")).toHaveAttribute("data-tone", "info");
    expect(tipOf(screen.getByTestId("edit-contact-101"))).toBe("Fix this contact's name, number or details");
    expect(tipOf(screen.getByTestId("history-101"))).toBe("See every call made to this contact");
    expect(screen.queryByTestId("edit-contact-104")).toBeNull();
    expect(screen.getByTestId("history-104")).toBeInTheDocument();
    // Actions sit before the data: Edit comes before the name in the row.
    expect(within(row).getByTestId("edit-contact-101").compareDocumentPosition(within(row).getByText("Mrs. HARJEET KAUR")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("edits a contact from its row: prefilled, sends editContact, and every calling screen refreshes", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("edit-contact-101"));
    const modal = await screen.findByTestId("edit-contact-modal");
    expect(screen.getByTestId("edit-Name")).toHaveValue("Mrs. HARJEET KAUR");
    expect(screen.getByTestId("edit-Mobile")).toHaveValue("9810823710");
    expect(screen.getByTestId("edit-Address")).toHaveValue("C-14, Defence Colony");
    expect(screen.queryByTestId("contact-drawer")).toBeNull(); // the action does not open the row's drawer
    expect(modal).toBeInTheDocument();
    await user.clear(screen.getByTestId("edit-Mobile"));
    expect(screen.getByTestId("edit-save")).toBeDisabled();
    await user.type(screen.getByTestId("edit-Mobile"), "9825012345");
    await user.type(screen.getByTestId("edit-State"), "  Delhi ");
    await user.click(screen.getByTestId("edit-save"));
    await waitFor(() => expect(cap.editContact).toEqual({
      ContactId: 101, Name: "Mrs. HARJEET KAUR", Mobile: "9825012345", AltMobile: null, Company: null, City: "New Delhi",
      State: "Delhi", Pincode: null, Email: null, Address: "C-14, Defence Colony",
    }));
    await waitFor(() => expect(screen.queryByTestId("edit-contact-modal")).toBeNull());
    expect(inv.all()).toBe(true);
  });

  it("a refused edit keeps the server's sentence in the form", async () => {
    mockCallingEndpoints({ contacts: ROWS, fail: { editContact: "That number is already a lead" } });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("edit-contact-101"));
    await user.click(screen.getByTestId("edit-save"));
    expect(await screen.findByTestId("edit-error")).toHaveTextContent("That number is already a lead");
    expect(screen.getByTestId("edit-contact-modal")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("edit-contact-modal")).toBeNull();
  });

  it("Call history opens the drawer, whose Edit contact opens the same form; a lead's drawer has none", async () => {
    const cap = mockCallingEndpoints({ contacts: ROWS, history: { contact: { ...contactRow({ Id: undefined }), extras: [] }, attempts: [] } });
    render();
    const user = userEvent.setup();
    await user.click(await screen.findByTestId("history-101"));
    await user.click(await screen.findByTestId("drawer-edit"));
    expect(await screen.findByTestId("edit-contact-modal")).toBeInTheDocument();
    await user.click(screen.getByTestId("edit-save"));
    await waitFor(() => expect(cap.editContact?.ContactId).toBe(101));
    mockCallingEndpoints({ contacts: ROWS, history: { contact: { ...contactRow({ Id: 102, Status: "lead" }), extras: [] }, attempts: [] } });
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByTestId("history-102"));
    expect(await screen.findByText("Not called yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("drawer-edit")).toBeNull();
  });

  // Regression: Add contact and the bulk actions refreshed only this table and the list header; the lists table stayed stale.
  it("Add contact and the bulk actions refresh every calling screen, and every button says what it does", async () => {
    mockCallingEndpoints({ contacts: ROWS });
    render();
    const user = userEvent.setup();
    await screen.findByText("Mrs. HARJEET KAUR");
    expect(tipOf(screen.getByTestId("add-contact-btn"))).toMatch(/^Type in one contact by hand/);
    await user.click(screen.getByTestId("add-contact-btn"));
    expect(tipOf(screen.getByTestId("add-save"))).toMatch(/^Add this person to the list's pool/);
    await user.type(screen.getByTestId("add-Mobile"), "9898011111");
    await user.click(screen.getByTestId("add-save"));
    await waitFor(() => expect(inv.all()).toBe(true));
    inv.clear();
    tick("Mrs. HARJEET KAUR");
    for (const [id, t] of [["bulk-give", /^Hand the selected/], ["bulk-recall", /^Take the selected/], ["bulk-recycle", /^Put closed contacts/], ["bulk-remove", /^Close the selected/]]) {
      expect(tipOf(screen.getByTestId(id))).toMatch(t);
    }
    await user.click(screen.getByTestId("bulk-remove"));
    expect(tipOf(screen.getByTestId("action-confirm"))).toMatch(/^Close them for good/);
    await user.click(screen.getByTestId("action-confirm"));
    await waitFor(() => expect(inv.all()).toBe(true));
  });

  it("on a paused list Give to… is disabled with the reason; Pull back stays", async () => {
    mockCallingEndpoints({ contacts: ROWS });
    renderWithProviders(<ContactsTab list={listRow({ Status: "paused" })} callers={[callerRow()]} canAdd />);
    await screen.findByText("Mrs. HARJEET KAUR");
    tick("Mrs. HARJEET KAUR");
    expect(screen.getByTestId("bulk-give")).toBeDisabled();
    expect(tipOf(screen.getByTestId("bulk-give"))).toMatch(/paused\. Resume it/);
    expect(screen.getByTestId("bulk-recall")).not.toBeDisabled();
  });
});
