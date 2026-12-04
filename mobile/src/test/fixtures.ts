// Typed response fixtures. A mocked fetcher's resolved value goes through
// these instead of `as never`, so a fixture that drifts from the fetcher's
// real return type fails `pnpm typecheck`.
import { AxiosError, type AxiosResponse } from "axios";

import type {
  Access,
  ApiEnvelope,
  CallContact,
  CallDone,
  Customer,
  FollowUp,
  Lead,
  LoginData,
  ModelHit,
  MyCallList,
  Pagination,
  Task,
  TaskComment,
  Ticket,
  Workspace,
} from "../types/api";

export function envelope<T>(data: T, extra: Partial<ApiEnvelope<T>> = {}): ApiEnvelope<T> {
  return {
    success: true,
    message: "OK",
    responseCode: 200,
    data,
    timestamp: "2026-11-02T00:00:00.000Z",
    ...extra,
  };
}

export const pagination = (totalRecords: number, extra: Partial<Pagination> = {}): Pagination => {
  const pageSize = extra.pageSize ?? 50;
  return {
    currentPage: 1,
    pageSize,
    totalRecords,
    totalPages: Math.max(1, Math.ceil(totalRecords / pageSize)),
    ...extra,
  };
};

/** A sp_FetchTask row with every column present; `patch` sets what a test cares about. */
export const makeTask = (patch: Partial<Task> = {}): Task => ({
  Id: 1,
  Title: "Fix the inverter",
  Description: null,
  WorkspaceId: 10,
  ColumnId: 100,
  ColumnTitle: "To do",
  IsCompleted: false,
  ProjectId: null,
  ParentTaskId: null,
  AssignedToUserId: null,
  CreatedByUserId: 1,
  TeamId: null,
  Priority: null,
  Type: "task",
  DueDate: null,
  EstimatedHours: null,
  LoggedHours: null,
  Progress: null,
  IsBlocked: null,
  Labels: null,
  Watchers: null,
  CompletedDate: null,
  CompletedByUserId: null,
  UpdatedDate: null,
  BranchId: 1,
  ProjectName: null,
  WorkspaceName: "Ops board",
  AssigneeName: null,
  CreatorName: null,
  TeamName: null,
  SubTaskCount: null,
  BlockerCount: null,
  ChecklistTotal: null,
  ChecklistDone: null,
  AssigneesJson: null,
  AssigneeCount: null,
  ...patch,
});

/** AssigneesJson for these people, as sp_FetchTask serialises it. */
export const assigneesJson = (...people: [number, string][]) =>
  JSON.stringify(people.map(([UserId, FullName]) => ({ UserId, FullName, Avatar: null })));

export const makeWorkspace = (patch: Partial<Workspace> = {}): Workspace => ({
  Id: 10,
  Name: "Ops board",
  Type: "shared",
  OwnerUserId: 1,
  TeamId: null,
  ProjectId: null,
  IsArchived: false,
  Color: null,
  Icon: null,
  CompId: 1,
  BranchId: 1,
  CreatedDate: "2026-10-01T10:00:00",
  UpdatedDate: null,
  MyRole: "owner",
  MyInviteStatus: "active",
  MemberCount: 2,
  ...patch,
});

export const makeComment = (patch: Partial<TaskComment> = {}): TaskComment => ({
  Id: 1,
  TaskId: 1,
  Comment: "A comment",
  UserId: 7,
  UserName: "Asha Rao",
  Avatar: null,
  ParentCommentId: null,
  IsPinned: false,
  IsDeleted: false,
  IsEdited: false,
  CreatedDate: "2026-10-01T10:00:00",
  UpdatedDate: null,
  ...patch,
});

/** Local "YYYY-MM-DD" `offset` days from today — how a SQL `date` arrives. */
export function localDay(offset = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** What axios rejects with when the API refuses: the envelope's message is the reason. */
/** `code` as the server sends it: a 404 is the record's own NOT_FOUND unless a test says otherwise. */
export const serverError = (status: number, message: string, code = status === 404 ? "NOT_FOUND" : "SP_ERROR") =>
  new AxiosError(`Request failed with status code ${status}`, "ERR_BAD_REQUEST", undefined, null, {
    status,
    data: envelope(null, { success: false, message, code, responseCode: status }),
    // ponytail: only `status` and `data` are real; headers/config/request are
    // absent. Add them if code under test ever reads them.
  } as AxiosResponse);

/** A non-admin role with no module grants; `patch` overrides any part. */
export const access = (patch: Partial<Access> = {}): Access => ({
  isAdmin: false,
  canSeeSensitive: false,
  primaryBranchId: 4,
  modules: {},
  ...patch,
});

/** What /api/auth/loginUser answers for Asha (user 9, company 3, branch 4). */
export const loginData = (patch: Partial<LoginData> = {}): LoginData => ({
  token: "tok-1",
  user: {
    Id: 9,
    Username: "asha",
    FullName: "Asha",
    Email: null,
    Mobile: null,
    Avatar: null,
    JobTitle: null,
    HourlyRate: null,
    BranchId: 4,
    CompId: 3,
    IsAdmin: false,
    IsActive: true,
  },
  company: {
    CompId: 3,
    CompName: "Test CRM",
    CompAddress: null,
    CompPhone: null,
    CompState: null,
    CompStateCode: null,
    CompEmail: null,
    CompWebSite: null,
    CompGSTIN: null,
  },
  permissions: { menuItems: [], rawPermissions: [], totalMenuItems: 0, hasAdminAccess: false },
  access: access(),
  ...patch,
});

/** An open, unassigned complaint with every column filled; override what a test reads. */
export const ticket = (overrides: Partial<Ticket> = {}): Ticket => ({
  Id: 7,
  CompId: 1,
  BranchId: 1,
  BranchName: "Head Office",
  TicketNo: "T-7",
  Subject: "Inverter keeps tripping",
  CustomerId: 3,
  CustomerName: "Sharma Traders",
  CustomerMobile: "9825012345",
  ContactPerson: null,
  Contact: null,
  ChannelId: null,
  ChannelName: null,
  CategoryId: null,
  CategoryName: null,
  Priority: null,
  PriorityName: null,
  ProductId: null,
  ProductName: null,
  StatusId: 1,
  StatusName: "Open",
  StatusCode: "open",
  AssignedTo: null,
  AssigneeName: null,
  AssigneeAvatar: null,
  AssignedAt: null,
  DueAt: null,
  IsOverdue: false,
  AgeHours: null,
  EscalatedTo: null,
  EscalatedToName: null,
  EscalatedAt: null,
  LinkedLeadId: null,
  ResolvedAt: null,
  ClosedAt: null,
  ResolutionId: null,
  ResolutionName: null,
  Description: null,
  CreatedBy: null,
  CreatedAt: "2026-11-01T10:00:00",
  UpdatedAt: null,
  ...overrides,
});

/** An active customer at office 1 with one open complaint; override what a test reads. */
export const customer = (overrides: Partial<Customer> = {}): Customer => ({
  Id: 3,
  CompId: 1,
  BranchId: 1,
  BranchName: "Head Office",
  Name: "Sharma Traders",
  ContactPerson: "Mr Sharma",
  Mobile: "9825012345",
  AltMobile: null,
  Email: null,
  Address: null,
  City: "Surat",
  State: null,
  Pincode: null,
  Remarks: null,
  IsActive: true,
  OpenTickets: 1,
  TotalTickets: 3,
  LastTicketAt: null,
  CreatedAt: "2026-10-01T00:00:00",
  UpdatedAt: null,
  ...overrides,
});

/** An open, owned lead with every column filled; override what a test reads. */
export const lead = (overrides: Partial<Lead> = {}): Lead => ({
  Id: 11,
  BranchId: 1,
  BranchName: "Head Office",
  Name: "Ravi Patel",
  Company: "Patel Solar",
  MobileNo: "9825012345",
  AltMobile: null,
  Email: null,
  Address: null,
  City: null,
  State: null,
  Pincode: null,
  SourceId: null,
  SourceName: null,
  PartnerId: null,
  PartnerName: null,
  ProductId: null,
  ProductName: null,
  StatusId: 1,
  StatusName: "Open",
  StatusCode: "open",
  OwnerId: 42,
  OwnerName: "Priya Shah",
  OwnerAvatar: null,
  EstValue: null,
  Remarks: null,
  NextFollowupDate: null,
  IsOverdue: false,
  LostReasonId: null,
  WonAt: null,
  WonValue: null,
  CustomerId: null,
  LostAt: null,
  AssignedAt: null,
  CreatedBy: 42,
  CreatedAt: "2026-11-01T10:00:00",
  UpdatedAt: null,
  ...overrides,
});

/** An open call due today at 10:00 on lead 21, with the queue's lead columns; override what a test reads. */
export const followUp = (overrides: Partial<FollowUp> = {}): FollowUp => ({
  Id: 11,
  LeadId: 21,
  Type: "call",
  DueAt: `${localDay()}T10:00:00`,
  Status: "open",
  AssignedTo: null,
  AssignedToName: null,
  DoneAt: null,
  DoneBy: null,
  DoneByName: null,
  OutcomeId: null,
  Outcome: null,
  Remarks: null,
  Direction: null,
  Duration: null,
  IsOverdue: false,
  CreatedBy: null,
  CreatedAt: "2026-11-01T10:00:00",
  LeadName: "Ramesh Patel",
  LeadCompany: "Patel Solar",
  LeadMobile: "9825012345",
  OwnerName: null,
  LeadStatus: null,
  LeadStatusCode: null,
  ...overrides,
});

/** A contact the caller holds (sp_FetchMyCallList RS2/RS3). */
export const callContact = (p: Partial<CallContact> = {}): CallContact => ({
  Id: 9, CallListId: 1, ListName: "MLSS Delhi", Name: "First Trader", Company: null, City: "New Delhi", State: null,
  Mobile: "9825012345", AltMobile: null, extras: [{ label: "Ref No.", value: "MLSS-0001" }], Attempts: 0, LastResult: null,
  LastCalledAt: null, CallbackAt: null, PhoneMark: null, PhoneMarkNote: null, ...p,
});

/** A finished call (RS4): a record, no number. */
export const callDone = (p: Partial<CallDone> = {}): CallDone => ({
  // An instant, as the API serialises a DATETIME ("…Z"): 4:31 pm today on the phone.
  AttemptId: 41, ContactId: 9, Name: "First Trader", Result: "no_answer", CalledAt: (() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate(), 16, 31).toISOString(); })(), LeadId: null, CanUndo: true, ...p,
});

/** The calling screen's reply: First Trader (9) and Second Trader (10) to call, 5 called today. */
export const myCallList = (p: Partial<Omit<MyCallList, "head">> & { head?: Partial<MyCallList["head"]> } = {}): MyCallList => ({
  toCall: [callContact(), callContact({ Id: 10, Name: "Second Trader", Mobile: "9898011111", City: "Saket", extras: [] })],
  callbacks: [],
  done: [],
  lists: [{ CallListId: 1, Name: "MLSS Delhi", Script: "Namaste ji" }],
  ...p,
  head: { ToCall: 2, Callbacks: 0, CalledToday: 5, Given: 0, OutsideHours: false, Active: true, EmptyReason: null, CallbackCap: 20, ...p.head },
});

/** 163: one /api/products/lookup model. */
export const modelHit = (p: Partial<ModelHit> = {}): ModelHit => ({
  ProductId: 1, Code: "UA55DU7700", Name: "Samsung 55\" Crystal 4K", Price: 47990, MRP: 64900, Incentive: 500,
  BrandId: 2, BrandName: "Samsung", CategoryId: 7, CategoryName: "TV", HomeBranchId: 4, HomeQty: 3, TotalStock: 20,
  StockAsOf: "2026-12-01T21:30:00", nearest: [], ...p,
});
