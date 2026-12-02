// src/pages/Master/Offices.jsx
//
// Offices admin: tblBranch drawn as a tree through ParentId, with add-under,
// edit/move and deactivate. Backend contract (admin only for the write):
//   fetchBranches -> { branches: [{ Id, BranchName, ParentId, IsActive, Address, PeopleCount, Kind, Pincode, StockCode, Latitude, Longitude }] }
//   saveBranch { Id, BranchName, ParentId, Address, IsActive, Kind, Pincode, StockCode, Latitude, Longitude } -> { id }
// 169: Latitude / Longitude place a showroom on the map for "nearest showroom" and
// "nearest with stock" (both or neither; "" clears).
// Kind (office / showroom / godown) is a tag access never reads: walk-ins and
// footfall count showrooms; StockCode is this office's column in the stock sheet.
// The server refuses loops, duplicate names and deactivating an office with
// people in it; that message is shown in the modal as-is.
// 175: Ownership (company-owned / franchise), shown where the Stores page is on
// the menu and sent only when changed; ?edit=<id> opens that office's form (the
// Stores page's "Edit store").
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Box } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { Pencil, Plus } from "lucide-react";
import { useSnackbar } from "notistack";
import {
  Button,
  Checkbox,
  Chip,
  Combobox,
  EmptyState,
  IconButton,
  Modal,
  PageHeader,
  TextInput,
} from "../../components/ui";
import { SALES_ENDPOINTS } from "../../api/salesQueries";
import { saveBranch } from "../../api/masterQueries";
import { OFFICE_KINDS, OWNERSHIP, PIN_RE } from "../../api/shopQueries";
import useAuthStore from "../../stores/useAuthStore";
import { canAccessPath } from "../../utils/routeAccess";
import { useApiQuery } from "../../hooks/useApiQuery";
import { toTree, descendantsOf } from "../../utils/officeTree";
import { rem } from "../../utils/rem";

const TOP = { value: 0, label: "Top level" };

/** 169: both or neither, decimal degrees in range; null when fine. */
export function geoProblem(lat, lon) {
  const a = String(lat ?? "").trim();
  const b = String(lon ?? "").trim();
  if (!a && !b) return null;
  if (!a || !b) return "Give both latitude and longitude, or neither";
  const la = Number(a);
  const lo = Number(b);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
    return "Latitude must be -90 to 90 and longitude -180 to 180";
  }
  return null;
}

const Offices = () => {
  const theme = useTheme();
  const p = theme.tokens;
  const { enqueueSnackbar } = useSnackbar();

  const [form, setForm] = useState(null); // null = modal closed
  const [nameError, setNameError] = useState("");
  const [pinError, setPinError] = useState("");
  const [geoError, setGeoError] = useState("");
  const [serverError, setServerError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const branchesQuery = useApiQuery({
    queryKey: ["branches"],
    endpoint: SALES_ENDPOINTS.users.fetchBranches,
    params: {},
  });
  const rows = branchesQuery.data?.branches ?? [];
  const tree = toTree(rows);
  const showOwnership = canAccessPath(useAuthStore((s) => s.menuRights), "/stores");
  const [searchParams, setSearchParams] = useSearchParams();

  const open = (next) => {
    setForm(next);
    setNameError("");
    setPinError("");
    setGeoError("");
    setServerError("");
  };
  const openAdd = (parentId = null) =>
    open({ Id: 0, BranchName: "", ParentId: parentId, Address: "", IsActive: true, Kind: "office", Pincode: "", StockCode: "", Latitude: "", Longitude: "", geo0: ",", Ownership: "company", own0: "company" });
  const openEdit = (r) =>
    open({
      Id: r.Id,
      BranchName: r.BranchName,
      ParentId: r.ParentId ?? null,
      Address: r.Address || "",
      IsActive: r.IsActive !== false && r.IsActive !== 0,
      Kind: r.Kind || "office",
      Pincode: r.Pincode || "",
      StockCode: r.StockCode || "",
      Latitude: r.Latitude == null ? "" : String(Number(r.Latitude)),
      Longitude: r.Longitude == null ? "" : String(Number(r.Longitude)),
      geo0: `${r.Latitude == null ? "" : Number(r.Latitude)},${r.Longitude == null ? "" : Number(r.Longitude)}`,
      Ownership: r.Ownership || "company",
      own0: r.Ownership || "company",
    });

  // 175: /offices?edit=<id> opens that office's form once the list is in.
  const editId = searchParams.get("edit");
  useEffect(() => {
    if (!editId || !rows.length) return;
    const r = rows.find((b) => String(b.Id) === editId);
    if (r) openEdit(r);
    setSearchParams({}, { replace: true });
  }, [editId, rows.length]);

  // An office cannot move under itself or anything below it. Inactive offices
  // are not offered as a new parent, but the current parent always shows.
  const blocked = form?.Id ? descendantsOf(rows, form.Id) : new Set();
  const isActive = (r) => r.IsActive !== false && r.IsActive !== 0;
  const parentOptions = [
    TOP,
    ...tree
      .filter((r) => !blocked.has(r.Id) && (isActive(r) || r.Id === form?.ParentId))
      .map((r) => ({ value: r.Id, label: `${"— ".repeat(r.depth)}${r.BranchName}` })),
  ];

  const save = async () => {
    const name = form.BranchName.trim();
    if (!name) {
      setNameError("Name is required");
      return;
    }
    const pin = form.Pincode.trim();
    if (pin && !PIN_RE.test(pin)) {
      setPinError("PIN code must be 6 digits");
      return;
    }
    const geo = geoProblem(form.Latitude, form.Longitude);
    if (geo) {
      setGeoError(geo);
      return;
    }
    setIsSaving(true);
    setServerError("");
    try {
      const res = await saveBranch({
        Id: form.Id,
        BranchName: name,
        ParentId: form.ParentId,
        Address: form.Address.trim(),
        IsActive: form.IsActive,
        Kind: form.Kind,
        // "" clears a PIN or stock code on the server; null would keep the old one.
        Pincode: pin,
        StockCode: form.StockCode.trim().toUpperCase(),
        // Sent only when changed: absent leaves the stored point, "" clears it.
        ...(`${form.Latitude.trim()},${form.Longitude.trim()}` !== form.geo0 && {
          Latitude: form.Latitude.trim(),
          Longitude: form.Longitude.trim(),
        }),
        // 175: sent only when changed (absent leaves it).
        ...(form.Ownership !== form.own0 && { Ownership: form.Ownership }),
      });
      if (res.data?.success) {
        enqueueSnackbar(`Office ${form.Id ? "updated" : "added"}`, { variant: "success" });
        setForm(null);
        branchesQuery.refetch();
      } else {
        setServerError(res.data?.message || "Could not save the office");
      }
    } catch (err) {
      setServerError(err.response?.data?.message || "Could not save the office");
    } finally {
      setIsSaving(false);
    }
  };

  const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value }));

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
      <Helmet>
        <title>PRD Infotech | Offices</title>
      </Helmet>
      <PageHeader
        title="Offices"
        subtitle="Your offices and which office each one sits under."
        actions={
          <Button size="sm" onClick={() => openAdd()} leftIcon={<Plus size={15} />}>
            New office
          </Button>
        }
      />

      <Box
        sx={{
          mt: 2,
          border: `1px solid ${p.border.default}`,
          borderRadius: `${theme.radii.lg}px`,
          overflow: "hidden",
        }}
      >
        {tree.length === 0 ? (
          <EmptyState title="No offices yet" description="Add your first office to start." />
        ) : (
          tree.map((r) => {
            const inactive = !isActive(r);
            const people = r.PeopleCount ?? 0;
            return (
              <Box
                key={r.Id}
                data-testid={`office-row-${r.Id}`}
                sx={{
                  px: 1.5,
                  py: 1,
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  borderBottom: `1px solid ${p.border.subtle}`,
                  "&:last-of-type": { borderBottom: "none" },
                }}
              >
                <Box
                  data-testid={`office-name-${r.Id}`}
                  style={{ paddingLeft: rem(r.depth * 24) }}
                  sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 1 }}
                >
                  <span
                    style={{
                      fontWeight: r.depth === 0 ? 600 : 500,
                      fontSize: "calc(14rem / 15)",
                      color: inactive ? p.text.tertiary : p.text.primary,
                    }}
                  >
                    {r.BranchName}
                  </span>
                  {r.Kind && r.Kind !== "office" && (
                    <Chip size="sm" tone={r.Kind === "store" ? "primary" : "default"} label={OFFICE_KINDS.find((k) => k.value === r.Kind)?.label ?? r.Kind} />
                  )}
                  {r.StockCode && (
                    <span style={{ fontSize: "calc(12rem / 15)", color: p.text.tertiary, fontFamily: p.fontFamilies.mono }}>{r.StockCode}</span>
                  )}
                  {inactive && <Chip size="sm" label="Inactive" />}
                </Box>
                <span style={{ fontSize: "calc(12rem / 15)", color: p.text.tertiary, whiteSpace: "nowrap" }}>
                  {people} {people === 1 ? "person" : "people"}
                </span>
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label={`Add under ${r.BranchName}`}
                  onClick={() => openAdd(r.Id)}
                >
                  <Plus size={15} />
                </IconButton>
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit ${r.BranchName}`}
                  onClick={() => openEdit(r)}
                >
                  <Pencil size={15} />
                </IconButton>
              </Box>
            );
          })
        )}
      </Box>

      <Modal open={!!form} onClose={() => setForm(null)} size="sm">
        <Modal.Header title={form?.Id ? "Edit office" : "New office"} onClose={() => setForm(null)} />
        {form && (
          <Modal.Body>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <TextInput
                label="Name"
                value={form.BranchName}
                onChange={(e) => set("BranchName")(e.target.value)}
                error={nameError}
                required
              />
              <Combobox
                label="Parent office"
                value={parentOptions.find((o) => o.value === (form.ParentId ?? 0)) ?? TOP}
                onChange={(opt) => set("ParentId")(opt?.value || null)}
                options={parentOptions}
                disableClearable
              />
              <Combobox
                label="Type"
                value={OFFICE_KINDS.find((o) => o.value === form.Kind) ?? OFFICE_KINDS[0]}
                onChange={(opt) => set("Kind")(opt?.value || "office")}
                options={OFFICE_KINDS}
                disableClearable
                hint="Walk-ins and footfall are logged at showrooms. A godown only holds stock."
                data-testid="office-kind"
              />
              {showOwnership && (
                <Combobox
                  label="Ownership"
                  value={OWNERSHIP.find((o) => o.value === form.Ownership) ?? OWNERSHIP[0]}
                  onChange={(opt) => set("Ownership")(opt?.value || "company")}
                  options={OWNERSHIP}
                  disableClearable
                  data-testid="office-ownership"
                />
              )}
              <TextInput
                label="Address"
                value={form.Address}
                onChange={(e) => set("Address")(e.target.value)}
              />
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
                <TextInput
                  label="PIN code"
                  inputMode="numeric"
                  value={form.Pincode}
                  onChange={(e) => {
                    set("Pincode")(e.target.value.replace(/\D/g, "").slice(0, 6));
                    setPinError("");
                  }}
                  error={pinError}
                  data-testid="office-pincode"
                />
                <TextInput
                  label="Stock code"
                  value={form.StockCode}
                  onChange={(e) => set("StockCode")(e.target.value)}
                  hint="This office's column heading in the stock sheet"
                  data-testid="office-stockcode"
                />
              </Box>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
                <TextInput
                  label="Latitude"
                  inputMode="decimal"
                  value={form.Latitude}
                  onChange={(e) => {
                    set("Latitude")(e.target.value);
                    setGeoError("");
                  }}
                  error={geoError}
                  hint="From a map pin, e.g. 28.7063"
                  data-testid="office-lat"
                />
                <TextInput
                  label="Longitude"
                  inputMode="decimal"
                  value={form.Longitude}
                  onChange={(e) => {
                    set("Longitude")(e.target.value);
                    setGeoError("");
                  }}
                  hint="Used for nearest showroom and nearest stock"
                  data-testid="office-lon"
                />
              </Box>
              {form.Id > 0 && (
                <Checkbox
                  label="Active"
                  checked={form.IsActive}
                  onChange={(e) => set("IsActive")(e.target.checked)}
                />
              )}
              {serverError && (
                <div role="alert" style={{ color: p.error.main, fontSize: "calc(13rem / 15)" }}>
                  {serverError}
                </div>
              )}
            </Box>
          </Modal.Body>
        )}
        <Modal.Footer>
          <Button variant="ghost" size="sm" onClick={() => setForm(null)}>
            Cancel
          </Button>
          <Button size="sm" onClick={save} loading={isSaving}>
            Save
          </Button>
        </Modal.Footer>
      </Modal>
    </Box>
  );
};

export default Offices;
