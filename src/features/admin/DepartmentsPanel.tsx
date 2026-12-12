import { useEffect, useState, type FormEvent } from "react";
import type { Department } from "../../types/attendance";
import {
  createAdminDepartment,
  deleteAdminDepartment,
  listAdminDepartments,
  updateAdminDepartment,
} from "../../services/admin";
import { FeedbackDialog } from "../../components/FeedbackDialog";

interface DepartmentDraft {
  code: string;
  name: string;
  is_active: boolean;
}

const blankDraft: DepartmentDraft = { code: "", name: "", is_active: true };

export function DepartmentsPanel({ onChanged }: { onChanged: () => Promise<void> }) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [draft, setDraft] = useState<DepartmentDraft>(blankDraft);
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    setDepartments(await listAdminDepartments());
  };

  useEffect(() => {
    void load()
      .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not load departments."))
      .finally(() => setLoading(false));
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (editingId) {
        await updateAdminDepartment(editingId, draft);
        setNotice("Department details saved.");
      } else {
        await createAdminDepartment(draft);
        setNotice("Department created.");
      }
      setDraft(blankDraft);
      setEditingId("");
      await Promise.all([load(), onChanged()]);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this department.");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (department: Department) => {
    setBusyId(department.id);
    setError("");
    try {
      await updateAdminDepartment(department.id, {
        code: department.code,
        name: department.name,
        is_active: !department.is_active,
      });
      await Promise.all([load(), onChanged()]);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update department status.");
    } finally {
      setBusyId("");
    }
  };

  const remove = async (department: Department) => {
    if (!window.confirm(`Delete ${department.code} — ${department.name}? Departments in use cannot be deleted.`)) {
      return;
    }
    setBusyId(department.id);
    setError("");
    setNotice("");
    try {
      await deleteAdminDepartment(department.id);
      await Promise.all([load(), onChanged()]);
      setNotice(`${department.code} was deleted.`);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete the department.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-5">
      <FeedbackDialog
        message={error || notice}
        tone={error ? "error" : "success"}
        onClose={() => {
          setError("");
          setNotice("");
        }}
      />

      <section className="panel-card">
        <p className="eyebrow">Academic structure</p>
        <h2 className="section-title">{editingId ? "Edit department" : "Add department"}</h2>
        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void submit(event)}>
          <label className="field-label">
            Department code
            <input required maxLength={16} value={draft.code} onChange={(event) => setDraft({ ...draft, code: event.target.value.toUpperCase() })} placeholder="CSC" />
          </label>
          <label className="field-label">
            Department name
            <input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Computer Science" />
          </label>
          {editingId && (
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700 sm:col-span-2">
              <input type="checkbox" checked={draft.is_active} onChange={(event) => setDraft({ ...draft, is_active: event.target.checked })} />
              Department is active
            </label>
          )}
          <div className="flex gap-2 sm:col-span-2">
            <button className="button-primary" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : "Create department"}</button>
            {editingId && <button className="button-secondary" onClick={() => { setEditingId(""); setDraft(blankDraft); }} type="button">Cancel edit</button>}
          </div>
        </form>
      </section>

      <section className="panel-card">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">Department directory</p>
            <h2 className="section-title">Departments</h2>
          </div>
          <button className="button-secondary" disabled={loading} onClick={() => void load().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh departments."))} type="button">Refresh</button>
        </div>
        {loading ? (
          <p className="mt-5 text-sm text-slate-600" role="status">Loading departments…</p>
        ) : departments.length === 0 ? (
          <p className="mt-5 rounded-2xl bg-canvas p-4 text-sm text-slate-600">No departments are registered.</p>
        ) : (
          <div className="mt-5 grid gap-3">
            {departments.map((department) => (
              <article className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-100 p-4" key={department.id}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-ink">{department.code} · {department.name}</h3>
                    <span className={`status-pill ${department.is_active ? "status-good" : "status-warn"}`}>{department.is_active ? "Active" : "Inactive"}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    className="button-secondary"
                    onClick={() => {
                      setEditingId(department.id);
                      setDraft({ code: department.code, name: department.name, is_active: department.is_active });
                    }}
                    type="button"
                  >
                    Edit
                  </button>
                  <button className="button-secondary" disabled={busyId === department.id} onClick={() => void toggleActive(department)} type="button">
                    {department.is_active ? "Deactivate" : "Activate"}
                  </button>
                  <button className="button-secondary text-rose-700" disabled={busyId === department.id} onClick={() => void remove(department)} type="button">
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
