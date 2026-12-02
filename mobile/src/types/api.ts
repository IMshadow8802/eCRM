// src/types/api.ts
//
// Hand-written from the live schema and the stored procedures — not guessed.
// Entity fields come from INFORMATION_SCHEMA; the extra columns on Task
// (ColumnTitle, ChecklistTotal, AssigneesJson, …) come from sp_FetchTask's
// SELECT list, which returns more than tblTasks holds.
//
// These types are a COPY of the backend contract, not a shared source of
// truth. If a controller or SP changes shape, this file must change with it —
// nothing enforces that automatically. Keeping every fetcher in src/api/ is
// what makes that a single-file edit rather than a hunt.
//
// SQL -> TS mapping used throughout:
//   bit               -> boolean   (mssql returns true/false, not 1/0)
//   date / datetime   -> string    (ISO, serialised by JSON)
//   decimal           -> number
//   NULLable column   -> `| null`

// ---------------------------------------------------------------- envelope

/** Every endpoint answers with this shape. See backend/src/utils/responseHelper.js */
export interface ApiEnvelope<T = unknown> {
  success: boolean;
  message: string;
  responseCode: number;
  data: T | null;
  timestamp: string;
  code?: string;
}

export interface Pagination {
  currentPage: number;
  pageSize: number;
  totalRecords: number;
  totalPages: number;
}

// ------------------------------------------------------------------ enums

export type WorkspaceType = "personal" | "shared" | "project";

/** tblWorkspaceMembers.Role — task authority derives from this. */
export type WorkspaceRole = "owner" | "manager" | "member" | "viewer";

/** Pending and declined are NOT members. Filter before offering as assignee. */
export type InviteStatus = "active" | "pending" | "declined" | "removed";

export type TaskPriority = "low" | "medium" | "high" | "urgent";

export type AttachmentEntity = "task" | "ticket" | "lead";

/** The config engine's discriminator. One set of tables serves both modules. */
export type ConfigEntity = "lead" | "ticket";

export type CustomFieldType =
  | "text"
  | "number"
  | "date"
  | "dropdown"
  | "checkbox";

// ------------------------------------------------------------------- auth

export interface AuthUser {
  Id: number;
  Username: string;
  FullName: string;
  Email: string | null;
  Mobile: string | null;
  Avatar: string | null;
  JobTitle: string | null;
  HourlyRate: number | null;
  BranchId: number;
  CompId: number;
  IsAdmin: boolean;
  IsActive: boolean;
}

export interface Company {
  CompId: number;
  CompName: string;
  CompAddress: string | null;
  CompPhone: string | null;
  CompState: string | null;
  CompStateCode: string | null;
  CompEmail: string | null;
  CompWebSite: string | null;
  CompGSTIN: string | null;
}

/**
 * A menu-rights row. NOTE the lower-case keys: authController.mapMenuRow
 * rewrites the SP's PascalCase columns into this shape, so this is the only
 * payload in the API that is not PascalCase. Do not "correct" it.
 */
export interface MenuItem {
  menuid: number;
  parentid: number;
  description: string;
  image: string | null;
  route: string | null;
  formname: string | null;
  formclass: string | null;
  openStyle: number | null;
  permissions: {
    canView: boolean;
    canAdd: boolean;
    canEdit: boolean;
    canDelete: boolean;
  };
  groupName: string | null;
  children?: MenuItem[];
}

export interface Permissions {
  menuItems: MenuItem[];
  rawPermissions: MenuItem[];
  totalMenuItems: number;
  hasAdminAccess: boolean;
}

/** What Central hands back for a company code — see api/centralQueries.ts. */
export interface ClientConfig {
  baseURL: string;
  compCode: string;
  companyName: string | null;
  logoURL: string | null;
}

export type ModuleKey =
  | "leads" | "sales_reports" | "complaints" | "support_reports" | "customers"
  | "people" | "tasks" | "teams" | "projects" | "roles" | "offices"
  | "settings" | "dashboard" | "attendance" | "partners" | "cards"
  /** 149: managing calling lists. The phone's calling screen needs leads add, not this. */
  | "calling";
export type Reach = "Own" | "Team" | "Office" | "OfficeTree" | "Company";
/** "Can assign to" on a role's leads/complaints grant (130). NULL reads as Team on the server. */
export type AssignReach = "Team" | "Office" | "OfficeTree" | "Company";

/** Role module grants (backend publicAccess). Hiding a control is a courtesy; the server decides. */
export interface Access {
  isAdmin: boolean;
  canSeeSensitive: boolean;
  primaryBranchId: number | null;
  modules: Partial<
    Record<
    ModuleKey,
    {
      view: boolean;
      add: boolean;
      edit: boolean;
      delete: boolean;
      reach: Reach | null;
      /** leads/complaints only; null elsewhere, absent on an older server. */
      assignReach?: AssignReach | null;
    }
    >
  >;
}

export interface LoginData {
  token: string;
  user: AuthUser;
  company: Company;
  permissions: Permissions;
  access?: Access;
  sessionExpiresAt?: string;
  presenceNotice?: boolean;
}

// ------------------------------------------------------------------- task

/** One entry of Task.AssigneesJson once parsed. */
export interface TaskAssignee {
  UserId: number;
  FullName: string;
  Avatar: string | null;
}

/**
 * A row from sp_FetchTask. Wider than tblTasks — the SP joins names and
 * aggregates counts.
 *
 * Completion is derived from the checklist; there is no IsDone column and one
 * must never be reintroduced. `IsCompleted` is computed, not stored intent.
 *
 * `AssignedToUserId` is a NON-AUTHORITATIVE mirror of the first assignee, kept
 * only so the SP can LEFT JOIN one user row per task. Never read it to decide
 * who is assigned — parse `AssigneesJson`, or a co-assignee silently vanishes.
 */
export interface Task {
  Id: number;
  Title: string;
  Description: string | null;
  WorkspaceId: number | null;
  ColumnId: number | null;
  ColumnTitle: string | null;
  IsCompleted: boolean;
  ProjectId: number | null;
  ParentTaskId: number | null;
  AssignedToUserId: number | null;
  CreatedByUserId: number;
  TeamId: number | null;
  Priority: TaskPriority | null;
  Type: string | null;
  DueDate: string | null;
  EstimatedHours: number | null;
  LoggedHours: number | null;
  Progress: number | null;
  IsBlocked: boolean | null;
  Labels: string | null;
  Watchers: string | null;
  CompletedDate: string | null;
  CompletedByUserId: number | null;
  UpdatedDate: string | null;
  BranchId: number | null;
  ProjectName: string | null;
  WorkspaceName: string | null;
  AssigneeName: string | null;
  CreatorName: string | null;
  TeamName: string | null;
  SubTaskCount: number | null;
  BlockerCount: number | null;
  ChecklistTotal: number | null;
  ChecklistDone: number | null;
  /** JSON array of TaskAssignee. Null when the task has no assignees. */
  AssigneesJson: string | null;
  AssigneeCount: number | null;
  /** 'HH:mm' text (IST wall clock). */
  DueTime?: string | null;
  TatMinutes?: number | null;
  TatDueAt?: string | null;
  TatWarnAt?: string | null;
  TatBreachedAt?: string | null;
  TatHeldSince?: string | null;
  TatHoldReason?: string | null;
  TatOpenClocks?: number | null;
}

/** One assignee's clock, from sp_FetchTaskTat (+ CanJudge, unused on mobile). */
export interface TaskTatClock {
  Id: number;
  UserId: number;
  FullName: string | null;
  AssignedAt: string | null;
  FirstSeenAt: string | null;
  AcknowledgedAt: string | null;
  DueAt: string | null;
  ClosedAt: string | null;
  CloseReason: string | null;
  BreachedAt: string | null;
  BreachReasonId: number | null;
  BreachReason: string | null;
  BreachRemarks: string | null;
  ReasonAt: string | null;
  Verdict: string | null;
  VerdictByName: string | null;
  VerdictRemarks: string | null;
  VerdictAt: string | null;
  /** Added by tatController.fetchTaskTat: the caller may rule on this clock (never their own). */
  CanJudge: boolean;
}

export interface TaskTatHold {
  HoldId: number;
  TatId: number;
  UserId: number;
  StartedBy: number | null;
  Kind: "manual" | "blocked";
  Reason: string | null;
  Remarks: string | null;
  StartedAt: string;
  EndedAt: string | null;
}

export interface TaskTatEvent {
  Id: number;
  Kind: string;
  OldValue: string | null;
  NewValue: string | null;
  At: string;
  ActorName: string | null;
}

export interface TaskTat {
  clocks: TaskTatClock[];
  holds: TaskTatHold[];
  events: TaskTatEvent[];
}

/** describeTask's flags (backend/src/utils/dayBuckets.js). Live ones are false on a past day. */
export interface DayTaskFlags {
  given: boolean;
  done: boolean;
  doneLate: boolean;
  open: boolean;
  working: boolean;
  notStarted: boolean;
  dueToday: boolean;
  overdue: boolean;
  atRisk: boolean;
  onHold: boolean;
  reasonOwed: boolean;
  toRule: boolean;
}

/** One task on a Today row, from describeTask. */
export interface DayTask {
  TaskId: number;
  TatId: number | null;
  Title: string;
  WorkspaceId: number;
  WorkspaceName: string | null;
  AssignedByName: string | null;
  Priority: string | null;
  StepsTotal: number;
  StepsDone: number;
  HoldReason: string | null;
  CompletedDate: string | null;
  BreachedAt: string | null;
  due: string | null;
  timer: "clock" | "none";
  /** Working minutes to the deadline (negative = past it); null when finished or no deadline. */
  timeLeftMin: number | null;
  flags: DayTaskFlags;
}

/**
 * POST /api/today/mine (todayController.mine). `me` also carries the caller's
 * presence fields (shift, sessions, counts); mobile reads only `tasks`.
 */
export interface MyDay {
  day: { key: string; live: boolean };
  /**
   * The caller's presence row (todayData.loadDay → presenceController.withStatus):
   * ShiftStart/ShiftEnd are ISO datetimes, null on a day off (G21: "On shift until …").
   */
  me: {
    UserId: number;
    FullName: string | null;
    ShiftStart?: string | null;
    ShiftEnd?: string | null;
    /**
     * presenceController.presenceStatus: `late` ("Late by 12 min") and `half`
     * (the leave half) when they apply. `online` exists only on the
     * "not_tracked" status todayData gives an exempt person.
     */
    status?: { code: string; label: string; late?: string; half?: string; online?: boolean } | null;
    tasks: DayTask[];
  } | null;
}

export interface TaskChecklistItem {
  Id: number;
  TaskId: number;
  ItemText: string;
  IsCompleted: boolean;
  SortOrder: number | null;
}

export interface TaskComment {
  Id: number;
  TaskId: number;
  Comment: string;
  UserId: number;
  UserName: string | null;
  Avatar: string | null;
  ParentCommentId: number | null;
  IsPinned: boolean | null;
  /** sp_FetchTaskComment sends deleted rows too, with Comment = "[deleted]". */
  IsDeleted: boolean | null;
  IsEdited: boolean | null;
  CreatedDate: string;
  UpdatedDate: string | null;
}

export interface TaskTimeEntry {
  Id: number;
  TaskId: number;
  TaskTitle: string | null;
  UserId: number;
  UserName: string | null;
  Hours: number;
  Description: string | null;
  WorkDate: string | null;
  CreatedDate: string;
}

/** A row of tblActivityLog, as returned by sp_FetchTaskActivity. */
export interface TaskActivityEntry {
  Id: number;
  TaskId: number;
  UserId: number | null;
  UserName: string | null;
  Action: string;
  OldValue: string | null;
  NewValue: string | null;
  Description: string | null;
  CreatedDate: string;
}

/**
 * One end of a dependency edge, as returned by sp_FetchTaskDependencies.
 *
 * `TaskId` here is the OTHER task — the blocker's id in a `blockers` row, the
 * dependent's id in a `dependents` row. The task you asked about is not
 * repeated on the row.
 */
export interface TaskDependency {
  Direction: "blocker" | "dependent";
  TaskId: number;
  Title: string | null;
  ColumnTitle: string | null;
  IsCompleted: boolean;
  Type: string;
}

// -------------------------------------------------------------- workspace

export interface Workspace {
  Id: number;
  Name: string;
  Type: WorkspaceType;
  OwnerUserId: number;
  TeamId: number | null;
  ProjectId: number | null;
  IsArchived: boolean;
  Color: string | null;
  Icon: string | null;
  CompId: number;
  BranchId: number;
  CreatedDate: string;
  UpdatedDate: string | null;
  /** The caller's own role in this workspace, resolved by sp_FetchWorkspaces. */
  MyRole: WorkspaceRole | null;
  MyInviteStatus: InviteStatus | null;
  MemberCount: number | null;
}

// NOTE: sp_FetchWorkspaces returns exactly the columns above. It does NOT
// return a task count or the owner's name — do not add them here without
// adding them to the procedure first.

export interface WorkspaceMember {
  Id: number;
  WorkspaceId: number;
  UserId: number;
  Role: WorkspaceRole;
  AddedByUserId: number | null;
  JoinedDate: string;
  IsActive: boolean;
  InviteStatus: InviteStatus;
  InvitedDate: string | null;
  RespondedDate: string | null;
  FullName: string | null;
  Username: string | null;
  Avatar: string | null;
  Email: string | null;
}

export interface KanbanColumn {
  Id: number;
  WorkspaceId: number | null;
  Title: string;
  Color: string | null;
  SortOrder: number | null;
  MaxTasks: number | null;
  IsActive: boolean | null;
  CompId: number;
  BranchId: number;
  CreatedDate: string | null;
  IsCompanyWide: boolean;
}

// ---------------------------------------------------------- config engine

/**
 * A row of tblLookup. `Kind` is the list it belongs to — `ticket_category`,
 * `ticket_status`, `ticket_channel`, `priority`, `resolution`, `call_outcome`,
 * `transfer_reason`, `lead_source`, `lost_reason`.
 *
 * `Code` is the stable key on the kinds that branch on one (`lead_status`,
 * `ticket_status`). Labels are the company's and editable, so nothing in this
 * app matches on `Value`. `TatHours` is meaningful on `priority` only — hours
 * from logging to a complaint's due time; NULL means "no clock".
 *
 * Note that a ticket's Priority is a lookup **Id**, not the string enum tasks
 * use. The two modules genuinely differ here; do not unify them.
 */
export interface Lookup {
  Id: number;
  CompId: number;
  Kind: string;
  Value: string;
  SortOrder: number | null;
  IsActive: boolean;
  Code: string | null;
  TatHours?: number | null;
}

/**
 * A typed-EAV field definition. `Options` is a JSON string for `dropdown`
 * fields — either `["a","b"]` or `[{"value":"a","label":"A"}]`, both seen in
 * the wild, so parse defensively.
 */
export interface CustomFieldDef {
  Id: number;
  CompId: number;
  Entity: ConfigEntity;
  FieldKey: string;
  Label: string;
  Type: CustomFieldType;
  Options: string | null;
  IsRequired: boolean;
  SortOrder: number | null;
  IsActive: boolean;
  CreatedBy: number | null;
  CreatedAt: string | null;
}

/** A stored value, as returned inside sp_FetchTicketDetail's second result set. */
export interface CustomFieldValue {
  FieldId: number;
  FieldKey: string;
  Label: string;
  Type: CustomFieldType;
  ValueText: string | null;
  ValueNumber: number | null;
  ValueDate: string | null;
}

// ----------------------------------------------------------------- ticket

/**
 * tblLookup Kind='ticket_status' codes — the ONLY key the lifecycle branches
 * on. Active = open | onhold. Terminal = resolved | closed | rejected.
 */
export type TicketStatusCode = "open" | "onhold" | "resolved" | "closed" | "rejected";

/**
 * A row of sp_FetchTickets RS1 — wider than tblTicket. Since 086 the SP joins
 * every name a screen shows (status, priority, category, channel, product,
 * customer, assignee, escalation target, branch), so a row renders on its own;
 * the lookups are fetched only to fill pickers.
 *
 * `IsOverdue` is computed by the SP (`Code IN ('open','onhold') AND DueAt <
 * GETDATE()`) and never stored. `ResolvedAt` / `ClosedAt` / `ResolutionId` and
 * the reopen `DueAt` are written only by sp_SetTicketStatus — the client never
 * sends them, and `saveTicket` is never used to change a status.
 */
export interface Ticket {
  Id: number;
  CompId: number;
  BranchId: number;
  BranchName: string | null;
  TicketNo: string;
  Subject: string;
  CustomerId: number;
  CustomerName: string | null;
  CustomerMobile: string | null;
  /** "Reported by" — optional, prefilled from the customer on create. */
  ContactPerson: string | null;
  Contact: string | null;
  ChannelId: number | null;
  ChannelName: string | null;
  CategoryId: number | null;
  CategoryName: string | null;
  /** A tblLookup id (Kind = 'priority'). */
  Priority: number | null;
  PriorityName: string | null;
  ProductId: number | null;
  ProductName: string | null;
  StatusId: number;
  StatusName: string | null;
  StatusCode: TicketStatusCode;
  AssignedTo: number | null;
  AssigneeName: string | null;
  AssigneeAvatar: string | null;
  AssignedAt: string | null;
  /** NULL when the priority carries no TAT — such a ticket is never overdue. */
  DueAt: string | null;
  IsOverdue: boolean;
  AgeHours: number | null;
  EscalatedTo: number | null;
  EscalatedToName: string | null;
  EscalatedAt: string | null;
  LinkedLeadId: number | null;
  ResolvedAt: string | null;
  ClosedAt: string | null;
  ResolutionId: number | null;
  ResolutionName: string | null;
  Description: string | null;
  CreatedBy: number | null;
  CreatedAt: string;
  UpdatedAt: string | null;
  /** Detail only — sp_FetchTicketDetail RS1 adds these; the list SP does not. */
  EditBy?: number | null;
  CustomerContactPerson?: string | null;
  CustomerEmail?: string | null;
  CustomerCity?: string | null;
  CustomerAddress?: string | null;
  /** How many other complaints this customer has raised. */
  PreviousTickets?: number | null;
  /** Detail only (132) — the server's verdict on what the caller may do. Hints; the server re-checks. */
  CanEdit?: boolean;
  CanReassign?: boolean;
  CanReopen?: boolean;
  /** Who "Send back" returns it to; null when there is no one to send it back to. */
  SendBackToId?: number | null;
  SendBackToName?: string | null;
  /** 149 (sp_FetchTicketDetail): a do-not-call or caution mark on the customer's or the ticket's number. */
  PhoneMark?: PhoneMark | null;
  PhoneMarkNote?: string | null;
  PhoneMarkBy?: string | null;
  PhoneMarkAt?: string | null;
}

/** A row of tblTicketActivity (sp_FetchTicketDetail RS3), author joined. */
export interface TicketActivityEntry {
  Id: number;
  TicketId: number;
  UserId: number | null;
  UserName: string | null;
  UserAvatar: string | null;
  /** created · updated · status · resolved · closed · rejected · reopened · assigned · escalated · call */
  Type: string;
  Summary: string | null;
  MetaJSON: string | null;
  CreatedAt: string;
}

/** A row of tblTicketAssignment (RS4) — one per transfer, names joined. */
export interface TicketAssignment {
  Id: number;
  FromUserId: number | null;
  FromUserName: string | null;
  ToUserId: number | null;
  ToUserName: string | null;
  FromBranchId: number | null;
  FromBranchName: string | null;
  ToBranchId: number | null;
  ToBranchName: string | null;
  ReasonId: number | null;
  Reason: string | null;
  Remarks: string;
  AssignedBy: number | null;
  AssignedByName: string | null;
  AssignedAt: string;
}

/**
 * A row of tblCall. Exactly one of LeadId / TicketId is set.
 *
 * `Direction` is the SP's own two-value vocabulary — 'in' or 'out'. It rejects
 * anything else, so do not send "Inbound".
 */
export interface Call {
  Id: number;
  CompId: number;
  LeadId: number | null;
  TicketId: number | null;
  UserId: number;
  Direction: "in" | "out";
  OutcomeId: number | null;
  Notes: string | null;
  /** Minutes. */
  Duration: number | null;
  CalledAt: string;
  CreatedBy: number | null;
  CreatedAt: string;
}

/** The lead a ticket was raised from, when there is one (RS5). */
export interface LinkedLead {
  Id: number;
  Name: string | null;
  MobileNo: string | null;
  Email: string | null;
  StatusId: number | null;
}

/** sp_FetchTicketDetail returns five result sets; the controller names them. */
export interface TicketDetail {
  ticket: Ticket | null;
  fields: CustomFieldValue[];
  activity: TicketActivityEntry[];
  assignments: TicketAssignment[];
  linkedLead: LinkedLead | null;
}

// ------------------------------------------------------------------- lead

/**
 * tblLookup Kind='lead_status' codes. Active = open | qualified. `converted`
 * (Won) is written only by sp_ConvertLead; sp_SetLeadStatus refuses it.
 */
export type LeadStatusCode = "open" | "qualified" | "converted" | "lost" | "junk";

/** A row of sp_FetchLeads (and RS1 of sp_FetchLeadDetail) — names joined. */
export interface Lead {
  Id: number;
  BranchId: number | null;
  BranchName: string | null;
  Name: string;
  Company: string | null;
  MobileNo: string | null;
  AltMobile: string | null;
  Email: string | null;
  Address: string | null;
  City: string | null;
  State: string | null;
  Pincode: string | null;
  SourceId: number | null;
  SourceName: string | null;
  PartnerId: number | null;
  PartnerName: string | null;
  ProductId: number | null;
  ProductName: string | null;
  StatusId: number;
  StatusName: string | null;
  StatusCode: LeadStatusCode | null;
  OwnerId: number | null;
  OwnerName: string | null;
  OwnerAvatar: string | null;
  EstValue: number | null;
  Remarks: string | null;
  NextFollowupDate: string | null;
  /**
   * sp_FetchLeads (119): the Type of the earliest open follow-up, the same row
   * NextFollowupDate is the date of. Absent on a DB without 119 and on detail.
   */
  NextFollowupType?: FollowUpType | null;
  /** Computed by the SP: next follow-up before today on an active lead. */
  IsOverdue: boolean;
  LostReasonId: number | null;
  /** Detail only. */
  LostReason?: string | null;
  WonAt: string | null;
  WonValue: number | null;
  CustomerId: number | null;
  /** Detail only. */
  CustomerName?: string | null;
  LostAt: string | null;
  AssignedAt: string | null;
  CreatedBy: number | null;
  CreatedAt: string;
  UpdatedAt: string | null;
  /** sp_FetchLeads (122): the latest activity. The phone does not show it yet. */
  LastActivityAt?: string | null;
  /** Detail only (132) — the server's verdict on what the caller may do. Hints; the server re-checks. */
  CanEdit?: boolean;
  CanReassign?: boolean;
  /** 139: may move a closed (lost / junk / won) lead back to an active status. */
  CanReopen?: boolean;
  /** Who "Send back" returns it to; null when there is no one to send it back to. */
  SendBackToId?: number | null;
  SendBackToName?: string | null;
  /** 149: a do-not-call or caution mark on one of the lead's numbers. */
  PhoneMark?: PhoneMark | null;
  PhoneMarkNote?: string | null;
  PhoneMarkBy?: string | null;
  PhoneMarkAt?: string | null;
}

/** A row of tblLeadActivity (sp_FetchLeadDetail RS3), author joined. */
export interface LeadActivityEntry {
  Id: number;
  LeadId: number;
  UserId: number | null;
  UserName: string | null;
  Type: string;
  Summary: string | null;
  CreatedAt: string;
}

/** A row of tblLeadAssignment (RS5) — same shape as a ticket transfer. */
export type LeadAssignment = TicketAssignment;

/** A logged call or follow-up's direction (tblCall, tblFollowUp). */
export type CallDirection = "in" | "out";

export type FollowUpType = "call" | "visit" | "meeting" | "other";
/** `cancelled` (119): closed by the lead being won / lost / junked — neither open nor done. */
export type FollowUpStatus = "open" | "done" | "skipped" | "cancelled";

/**
 * A row of tblFollowUp. The queue (sp_FetchFollowUps without a LeadId) adds
 * the lead's name, company, mobile and status; the per-lead list does not.
 */
export interface FollowUp {
  Id: number;
  LeadId: number;
  Type: FollowUpType;
  DueAt: string;
  Status: FollowUpStatus;
  AssignedTo: number | null;
  AssignedToName: string | null;
  DoneAt: string | null;
  DoneBy: number | null;
  DoneByName: string | null;
  OutcomeId: number | null;
  Outcome: string | null;
  Remarks: string | null;
  Direction: CallDirection | null;
  /** Minutes. */
  Duration: number | null;
  /** Computed by the SP: open and due before today. */
  IsOverdue: boolean;
  CreatedBy: number | null;
  CreatedAt: string;
  LeadName?: string | null;
  LeadCompany?: string | null;
  LeadMobile?: string | null;
  OwnerName?: string | null;
  LeadStatus?: string | null;
  LeadStatusCode?: LeadStatusCode | null;
  /**
   * Why the caller sees it (fn_VisibleFollowUps): 1 = through the lead,
   * 2 = assigned to them (open only), 3 = view-only (e.g. logged by them).
   */
  Via?: 1 | 2 | 3;
  /** The server lets the caller complete/skip/delete it (403 otherwise). */
  CanAct?: boolean;
}

/**
 * sp_FetchLeadDetail's result sets, named by the controller. `commissions`
 * is web-only (partners) and dropped.
 */
export interface LeadDetail {
  lead: Lead | null;
  fields: CustomFieldValue[];
  activity: LeadActivityEntry[];
  followups: FollowUp[];
  assignments: LeadAssignment[];
}

/** A row of sp_FetchCustomers RS1 — tblCustomer plus branch name and counts. */
export interface Customer {
  Id: number;
  CompId: number;
  BranchId: number;
  BranchName: string | null;
  /** The business or the person. */
  Name: string;
  ContactPerson: string | null;
  Mobile: string | null;
  AltMobile: string | null;
  Email: string | null;
  Address: string | null;
  City: string | null;
  State: string | null;
  Pincode: string | null;
  Remarks: string | null;
  IsActive: boolean;
  OpenTickets: number;
  TotalTickets: number;
  LastTicketAt: string | null;
  CreatedAt: string;
  UpdatedAt: string | null;
}

/** sp_FetchCustomerDetail RS2 row — the columns the customer's history shows. */
export type CustomerTicket = Pick<
  Ticket,
  | "Id" | "TicketNo" | "Subject" | "StatusName" | "StatusCode" | "PriorityName"
  | "DueAt" | "IsOverdue" | "AssigneeName" | "CreatedAt"
>;

/** /api/customers/fetchCustomerDetail — RS1 the customer, RS2 their complaints. */
export interface CustomerDetail {
  customer: Customer;
  tickets: CustomerTicket[];
}

/** A row of sp_FetchBranches (the fields the office pick-list reads). */
export interface Branch {
  Id: number;
  BranchName: string;
  IsActive?: boolean;
  /** 162: a showroom is `store`; walk-ins are logged only at one. */
  Kind?: "office" | "store" | "godown";
  /** 162/174: the office's PIN; the walk-in form's default PIN (176). */
  Pincode?: string | null;
}

/** sp_FetchEscalationTargets — the chain of command above a user, nearest first. */
export interface EscalationTarget {
  Id: number;
  FullName: string;
  JobTitle: string | null;
  BranchId: number | null;
  BranchName: string | null;
  /** 1 = direct manager. */
  Depth: number;
}

// ------------------------------------------------------- misc collections

export interface Attachment {
  Id: number;
  Entity: AttachmentEntity;
  EntityId: number;
  FileName: string;
  StoredName: string;
  FileSize: number;
  MimeType: string | null;
  UploadedBy: number;
  UploaderName: string | null;
  CreatedDate: string;
}

/** A row of sp_FetchNotifications. EntityType casing is per-SP ('task','ticket','Workspace'). */
export interface AppNotification {
  Id: number;
  UserId: number;
  /** task_assigned · task_completed · task_reopened · task_unblocked · comment_added · reply · ticket_assigned · ticket_escalated · workspace_* */
  Type: string;
  EntityType: string;
  EntityId: number;
  ActorUserId: number | null;
  ActorName: string | null;
  Title: string;
  Body: string | null;
  IsRead: boolean;
  ReadAt: string | null;
  CreatedDate: string;
}

/** /api/users/directory — the non-admin-safe name lookup. */
export interface DirectoryUser {
  Id: number;
  FullName: string;
  Username: string | null;
  Avatar: string | null;
  JobTitle: string | null;
}

/** /api/users/fetchAssignableUsers — who the caller may hand a record to. */
export interface AssignableUser {
  Id: number;
  FullName: string;
  Avatar: string | null;
  JobTitle: string | null;
  BranchId: number | null;
  BranchName: string | null;
  ReportsTo: number | null;
  /**
   * 1 = me, my manager, my people, whoever gave me the record · 2 = my
   * offices · 3 = everyone else. The server sorts by GroupRank, FullName.
   * Optional here only so a missing field never crashes a screen.
   */
  GroupRank?: 1 | 2 | 3;
  /** The person who handed the caller this record (RecordId given). */
  IsGiver?: boolean;
  /** Full-day leave or a holiday at their office today. */
  AwayToday?: boolean;
}

/** A row of /api/tickets/fetchLoggedByMe — complaints the caller logged, wherever they went. */
export interface LoggedByMeRow {
  /** null when the caller can no longer open it (CanOpen false). */
  Id: number | null;
  TicketNo: string;
  CreatedAt: string;
  CustomerName: string;
  Subject: string;
  StatusName: string;
  StatusCode: string;
  AssignedToName: string | null;
  DueAt: string | null;
  IsOverdue: boolean;
  ClosedOn: string | null;
  CanOpen: boolean;
}

/** A row of sp_FetchProducts RS1 (tblProduct + category name). */
export interface Product {
  Id: number;
  CompId: number;
  Name: string;
  Code: string | null;
  CategoryId: number | null;
  CategoryName: string | null;
  UnitPrice: number | null;
  MarginPct: number | null;
  IsActive: boolean;
}

// ---------------------------------------------------------------- calling (149)

/** What a caller may save through saveResult; "interested" goes through convert. */
export type CallResult = "no_answer" | "busy" | "not_interested" | "wrong_number" | "callback" | "dnc";
export type PhoneMark = "dnc" | "caution";

/** RS2 / RS3 of sp_FetchMyCallList: a contact the caller holds right now. `extras` = the sheet's kept columns. */
export interface CallContact {
  Id: number;
  CallListId: number;
  ListName: string;
  Name: string | null;
  Company: string | null;
  City: string | null;
  State: string | null;
  /** 158: the address mapped on upload; an older backend omits it. */
  Address?: string | null;
  Mobile: string;
  AltMobile: string | null;
  extras: { label: string; value: string }[];
  Attempts: number;
  LastResult: CallResult | "interested" | null;
  LastCalledAt: string | null;
  CallbackAt: string | null;
  PhoneMark: PhoneMark | null;
  PhoneMarkNote: string | null;
}

/** RS4: a finished call. A record, not a contact: no number, nothing to dial. */
export interface CallDone {
  AttemptId: number;
  ContactId: number;
  Name: string | null;
  Result: CallResult | "interested";
  CalledAt: string;
  LeadId: number | null;
  CanUndo: boolean;
}

/** callingService.shapeMyList — the whole phone screen in one reply. */
export interface MyCallList {
  head: {
    ToCall: number;
    Callbacks: number;
    CalledToday: number;
    Given: number;
    OutsideHours: boolean;
    Active: boolean;
    EmptyReason: "hours" | "paused" | "finished" | "manual" | null;
    CallbackCap: number;
  };
  toCall: CallContact[];
  callbacks: CallContact[];
  done: CallDone[];
  lists: { CallListId: number; Name: string; Script: string | null }[];
}

// ------------------------------------------------------ shop floor (162-165)

/** /api/products/lookup: one model (sp_LookupModel RS1) with up to 3 other offices holding it. */
export interface ModelHit {
  ProductId: number;
  Code: string | null;
  Name: string;
  Price: number | null;
  MRP: number | null;
  Incentive: number | null;
  BrandId: number | null;
  BrandName: string | null;
  CategoryId: number | null;
  CategoryName: string | null;
  HomeBranchId: number | null;
  /** Stock at the caller's home office (0 when none). */
  HomeQty: number;
  TotalStock: number;
  /** The last price-list import; every stock number is "as of" it. Null = never imported. */
  StockAsOf: string | null;
  nearest: { ProductId: number; BranchId: number; BranchName: string; Kind: string; Qty: number; DistanceKm: number | null; Rnk: number }[];
}

export type WalkInOutcome = "purchased" | "considering" | "followup" | "browsing";

/** sp_FetchWalkIns RS1 (the columns the phone reads). */
export interface WalkIn {
  Id: number;
  BranchId: number;
  BranchName: string | null;
  VisitAt: string;
  /** 176: null on a browsing walk-in logged with no details ("+1 browser"); Name may be null on any browsing one. */
  Mobile: string | null;
  Name: string | null;
  Pincode: string | null;
  ProductName: string | null;
  BrandName: string | null;
  Budget: number | null;
  Outcome: WalkInOutcome;
  SoldProductName: string | null;
  BillAmount: number | null;
  ServedBy: number;
  ServedByName: string | null;
  LeadId: number | null;
  CustomerId: number | null;
  CanEdit: boolean;
}

/** sp_WalkInReturning RS1: what this number has done before. */
export interface WalkInReturning {
  Mobile: string;
  Visits: number;
  LastVisitAt: string | null;
  LastVisitBranchName: string | null;
  LastOutcome: WalkInOutcome | null;
  LastServedByName: string | null;
  OpenLeadId: number | null;
  OpenLeadName: string | null;
  OpenLeadStatus: string | null;
  OpenLeadOwnerName: string | null;
  /** An open lead exists here that the caller cannot see. */
  OpenLeadHidden: boolean;
  CustomerId: number | null;
  CustomerName: string | null;
  PhoneMark: string | null;
  PhoneMarkNote: string | null;
  /** 167 §8: the name and PIN of this number's latest walk-in; absent before 167. */
  LastName?: string | null;
  LastPincode?: string | null;
}

/** sp_WalkInToday RS1 — today (Prev* = same weekday last week). */
export interface WalkInTotals {
  Day: string;
  Footfall: number;
  WalkIns: number;
  CapturedPct: number | null;
  Bills: number;
  Revenue: number;
  ConversionPct: number | null;
  Stores: number;
}

/** sp_WalkInToday RS2 — one store today. */
export interface WalkInStoreToday {
  BranchId: number;
  BranchName: string;
  WalkIns: number;
  /** The door count the figures use: the larger of the typed count and the walk-ins (173_c). */
  DoorCount: number | null;
  /** The door count as typed (173_c; absent before it). The edit control shows this. */
  DoorEntered?: number | null;
  /** The same weekday last week's door count (sp_WalkInToday RS2). */
  PrevDoorCount?: number | null;
  Bills: number;
  Revenue: number;
}

/** /api/reports/dailySummary. */
export interface DailySummary {
  day: string;
  /** WhatsApp-ready text (`*bold*` headings). */
  body: string;
  /** True = the stored nightly text; false = built now for the caller. */
  stored: boolean;
  createdAt: string | null;
}

// ---------------------------------------------------------------- floor help (171)
/** tblFloorAlert.Reason — the only branching key. */
export type FloorReason = "price" | "stock" | "customer" | "other";

/** sp_FetchFloorAlerts row. Level: 1 manager told · 2 one level up · 3 admins. */
export interface FloorAlert {
  Id: number;
  BranchId: number;
  BranchName: string | null;
  RaisedBy: number;
  RaisedByName: string | null;
  RaisedAt: string;
  Reason: FloorReason;
  Note: string | null;
  WalkInId: number | null;
  WalkInName: string | null;
  L1UserId: number | null;
  L1Name: string | null;
  L2UserId: number | null;
  L2Name: string | null;
  L2At: string | null;
  L3At: string | null;
  AckBy: number | null;
  AckByName: string | null;
  AckAt: string | null;
  ResolvedBy: number | null;
  ResolvedByName: string | null;
  ResolvedAt: string | null;
  ResolveNote: string | null;
  Level: 1 | 2 | 3;
  CanAct: boolean;
  Mine: boolean;
  WaitingOnMe: boolean;
  AgeMin: number;
}

// ---------------------------------------------------------------- brand desk (172)
/** sp_FetchTicketBrand row (read-only on the phone). */
export interface TicketBrand {
  TicketId: number;
  StatusCode: string | null;
  ProductName: string | null;
  ProductCode: string | null;
  BrandId: number | null;
  BrandName: string | null;
  DeskEmail: string | null;
  SlaHours: number | null;
  BrandTicketNo: string | null;
  BrandSentAt: string | null;
  BrandDueAt: string | null;
  IsPastBrandSla: boolean;
}

/** 168: one staff commission row (sp_FetchCommissions, PayeeKind 'staff') — a salesperson's commission per unit on a showroom sale. */
export interface StaffCommission {
  Id: number;
  UserId: number;
  PayeeName: string | null;
  WalkInId: number;
  VisitAt: string | null;
  BranchName: string | null;
  ProductCode: string | null;
  BaseValue: number | null;
  CommValue: number;
  Amount: number;
  Status: "earned" | "due" | "paid" | "cancelled";
  Reverted: boolean;
  EarnedAt: string;
  PaidAt: string | null;
}
