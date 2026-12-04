// src/pages/Master/AuditLog.jsx — /audit-log (EPCRM phase 2, F6). Admin only:
// the route is requireAdmin and the menu row (170) carries Module 'roles'.
// Rows come from tblActivityLog through sp_FetchActivityLog. Read-only, so the
// table has no Actions column. Lead and complaint edits are on each record's
// own timeline; this log holds sign-ins, deletes, customer changes, imports and
// the admin screens (users, roles, offices).
import { useMemo, useState } from "react";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { MaterialReactTable } from "material-react-table";
import dayjs from "dayjs";

import { Combobox, DateField, PageHeader } from "../../components/ui";
import HelpGuide from "../../components/HelpGuide";
import { HELP_GUIDES } from "../../data/helpGuides";
import useServerTable from "../../hooks/useServerTable";
import { useUserDirectory } from "../../hooks/useUserDirectory";
import { formatDateTime } from "../../utils/format";

export const AUDIT_ENDPOINT = "/api/audit/fetch";

// The action words the backend writes (utils/activityLogger ACTIONS).
export const ACTION_LABELS = {
  Created: "Added", Updated: "Edited", Deleted: "Deleted", Restored: "Restored", Purged: "Deleted forever",
  StatusChanged: "Status changed", Assigned: "Assigned", Transferred: "Transferred", Commented: "Commented",
  Login: "Signed in", LoginFailed: "Sign-in refused", Logout: "Signed out",
  PermissionChanged: "Permissions changed", PasswordReset: "Password reset", Imported: "Imported",
};
export const ENTITY_LABELS = {
  User: "Person", UserGroup: "Role", Branch: "Office", UserBranchAccess: "Office access", Customer: "Customer",
  Lead: "Lead", Complaint: "Complaint", Quotation: "Quotation", WalkIn: "Walk-in", PriceImport: "Price list",
  CallContact: "Calling contact", Task: "Task", Workspace: "Workspace", Project: "Project", Team: "Team",
  KanbanColumn: "Board column", Attachment: "Attachment",
};
const toOptions = (labels) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const ACTIONS = toOptions(ACTION_LABELS);
const ENTITIES = toOptions(ENTITY_LABELS);

const fs = (px) => `calc(${px}rem / 15)`;
const filterBox = (child) => <Box sx={{ width: fs(170) }}>{child}</Box>;
const dash = ({ cell }) => cell.getValue() || "—";

export default function AuditLog() {
  const [person, setPerson] = useState(null);
  const [action, setAction] = useState(null);
  const [entity, setEntity] = useState(null);
  const [from, setFrom] = useState(dayjs().subtract(6, "day").format("YYYY-MM-DD"));
  const [to, setTo] = useState(dayjs().format("YYYY-MM-DD"));

  const directory = useUserDirectory();
  const people = useMemo(() => [...directory.values()]
    .map((u) => ({ value: u.Id, label: u.FullName }))
    .sort((a, b) => String(a.label).localeCompare(String(b.label))), [directory]);

  const columns = useMemo(() => [
    { accessorKey: "CreatedDate", header: "When", enableSorting: false, size: 140, Cell: ({ cell }) => formatDateTime(cell.getValue()) },
    { accessorKey: "UserName", header: "Who", enableSorting: false, size: 150, Cell: dash },
    { accessorKey: "Action", header: "What", enableSorting: false, size: 140, Cell: ({ cell }) => ACTION_LABELS[cell.getValue()] ?? cell.getValue() },
    { id: "record", header: "Record", enableSorting: false, size: 140,
      accessorFn: (r) => `${ENTITY_LABELS[r.EntityType] ?? r.EntityType}${r.EntityId ? ` #${r.EntityId}` : ""}` },
    { accessorKey: "Description", header: "Details", enableSorting: false, size: 320, Cell: dash },
    { accessorKey: "IpAddress", header: "IP", enableSorting: false, size: 110, Cell: dash },
  ], []);

  const { table } = useServerTable({
    columns, queryKey: "audit-log", endpoint: AUDIT_ENDPOINT, dataKey: "entries",
    extraParams: { PersonId: person, Action: action, EntityType: entity, FromDate: from || null, ToDate: to || null },
    getRowId: (r) => String(r.Id),
    renderTopToolbarCustomActions: () => (
      <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
        {filterBox(<Combobox size="sm" label="Person" placeholder="Everyone" options={people} value={people.find((o) => o.value === person) ?? null} onChange={(o) => setPerson(o?.value ?? null)} data-testid="audit-person" />)}
        {filterBox(<Combobox size="sm" label="What" placeholder="Every action" options={ACTIONS} value={ACTIONS.find((o) => o.value === action) ?? null} onChange={(o) => setAction(o?.value ?? null)} data-testid="audit-action" />)}
        {filterBox(<Combobox size="sm" label="Record" placeholder="Every record" options={ENTITIES} value={ENTITIES.find((o) => o.value === entity) ?? null} onChange={(o) => setEntity(o?.value ?? null)} data-testid="audit-entity" />)}
        {filterBox(<DateField size="sm" label="From" value={from} maxDate={dayjs()} onChange={(v) => setFrom(v || null)} data-testid="audit-from" />)}
        {filterBox(<DateField size="sm" label="To" value={to} maxDate={dayjs()} onChange={(v) => setTo(v || null)} data-testid="audit-to" />)}
      </Box>
    ),
  });

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 }}>
      <PageHeader
        title="Audit log"
        subtitle="Who signed in, deleted, restored or imported what, and changes to customers, people, roles and offices."
        actions={<HelpGuide guide={HELP_GUIDES.auditLog} />}
      />
      <Helmet><title>PRD Infotech | Audit log</title></Helmet>
      <MaterialReactTable table={table} />
    </Box>
  );
}
