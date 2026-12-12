import { useCallback, useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import type { AdminHallQrResult, LectureHall } from "../../types/attendance";
import {
  createAdminHall,
  deleteAdminHall,
  listAdminHalls,
  rotateAdminHallQr,
  rotateAllAdminHallQrs,
  setAdminHallActive,
  updateAdminHall,
  type HallFormValues,
} from "../../services/admin";
import { getCurrentLocation } from "../../lib/location";
import { FeedbackDialog } from "../../components/FeedbackDialog";

interface QrCard extends AdminHallQrResult {
  image: string;
  url: string;
}

interface HallDraft {
  name: string;
  latitude: string;
  longitude: string;
  allowed_radius_meters: string;
}

const blankDraft: HallDraft = {
  name: "",
  latitude: "",
  longitude: "",
  allowed_radius_meters: "40",
};

function makeToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function makeQrCard(result: AdminHallQrResult): Promise<QrCard> {
  const url = `${window.location.origin}/scan?hall=${encodeURIComponent(result.qr_token)}`;
  const image = await QRCode.toDataURL(url, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 256,
  });
  return { ...result, image, url };
}

function toValues(draft: HallDraft): HallFormValues {
  return {
    name: draft.name.trim(),
    latitude: Number(draft.latitude),
    longitude: Number(draft.longitude),
    allowed_radius_meters: Number(draft.allowed_radius_meters),
  };
}

function toDraft(hall: LectureHall): HallDraft {
  return {
    name: hall.name,
    latitude: String(hall.latitude),
    longitude: String(hall.longitude),
    allowed_radius_meters: String(hall.allowed_radius_meters),
  };
}

export function HallsPanel() {
  const [halls, setHalls] = useState<LectureHall[]>([]);
  const [draft, setDraft] = useState<HallDraft>(blankDraft);
  const [editingHallId, setEditingHallId] = useState("");
  const [qrPreview, setQrPreview] = useState<QrCard | null>(null);
  const [printCards, setPrintCards] = useState<QrCard[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyHallId, setBusyHallId] = useState("");
  const [locationBusy, setLocationBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadHalls = useCallback(async () => {
    setHalls(await listAdminHalls());
  }, []);

  useEffect(() => {
    void loadHalls()
      .catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not load halls."))
      .finally(() => setLoading(false));
  }, [loadHalls]);

  const resetForm = () => {
    setDraft(blankDraft);
    setEditingHallId("");
  };

  const saveHall = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    setQrPreview(null);
    setPrintCards(null);
    try {
      const values = toValues(draft);
      if (editingHallId) {
        await updateAdminHall(editingHallId, values);
        setNotice("Lecture hall details saved.");
        await loadHalls();
      } else {
        const token = makeToken();
        const hall = await createAdminHall(values, await hashToken(token));
        const card = await makeQrCard({
          hall_id: hall.id,
          hall_code: hall.code,
          hall_name: hall.name,
          qr_token: token,
        });
        setQrPreview(card);
        setNotice(`Lecture hall created with code ${hall.code}. Print its QR or share the code for manual entry.`);
        await loadHalls();
      }
      resetForm();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save this lecture hall.");
    } finally {
      setSaving(false);
    }
  };

  const useCurrentLocation = async () => {
    setLocationBusy(true);
    setError("");
    setNotice("");
    try {
      const position = await getCurrentLocation({
        maxFreshAgeMs: 0,
        refineTargetMeters: 15,
        settleMs: 1_500,
        timeoutMs: 12_000,
      });
      setDraft((current) => ({
        ...current,
        latitude: position.latitude.toFixed(7),
        longitude: position.longitude.toFixed(7),
      }));
      setNotice(`Captured GPS location (±${Math.round(position.accuracy)} m accuracy).`);
    } catch (locationError) {
      setError(locationError instanceof Error ? locationError.message : "Could not read the current location.");
    } finally {
      setLocationBusy(false);
    }
  };

  const showQr = async (hall: LectureHall) => {
    if (!window.confirm(
      `Issue a new QR code for ${hall.code}? Any previously printed QR code for this hall will stop working.`,
    )) {
      return;
    }
    setBusyHallId(hall.id);
    setError("");
    setNotice("");
    try {
      const card = await makeQrCard(await rotateAdminHallQr(hall.id));
      setQrPreview(card);
      setPrintCards(null);
      setNotice(`A new QR code was issued for ${hall.code}. Previous codes are no longer valid.`);
    } catch (qrError) {
      setError(qrError instanceof Error ? qrError.message : "Could not issue a hall QR code.");
    } finally {
      setBusyHallId("");
    }
  };

  const printAll = async () => {
    if (!window.confirm(
      "Issue new QR codes for every active hall? This invalidates every previously printed hall QR code.",
    )) {
      return;
    }
    setBusyHallId("all");
    setError("");
    setNotice("");
    try {
      const results = await rotateAllAdminHallQrs();
      if (!results.length) {
        setPrintCards([]);
        setNotice("There are no active lecture halls to print.");
        return;
      }
      setPrintCards(await Promise.all(results.map(makeQrCard)));
      setQrPreview(null);
      setNotice("QR codes issued for all active halls. Use Print sheet to open the print dialog.");
    } catch (qrError) {
      setError(qrError instanceof Error ? qrError.message : "Could not issue hall QR codes.");
    } finally {
      setBusyHallId("");
    }
  };

  const toggleHall = async (hall: LectureHall) => {
    setBusyHallId(hall.id);
    setError("");
    try {
      await setAdminHallActive(hall.id, !hall.is_active);
      await loadHalls();
    } catch (toggleError) {
      setError(toggleError instanceof Error ? toggleError.message : "Could not update hall status.");
    } finally {
      setBusyHallId("");
    }
  };

  const removeHall = async (hall: LectureHall) => {
    if (!window.confirm(`Remove ${hall.code} — ${hall.name}? Halls with session history will be deactivated so attendance records are preserved.`)) {
      return;
    }
    setBusyHallId(hall.id);
    setError("");
    setNotice("");
    try {
      const result = await deleteAdminHall(hall.id);
      await loadHalls();
      setNotice(result === "DEACTIVATED"
        ? `${hall.code} was deactivated because it has lecture-session history.`
        : `${hall.code} was deleted.`);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete the hall.");
    } finally {
      setBusyHallId("");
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
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Campus locations</p>
            <h2 className="section-title">{editingHallId ? "Edit lecture hall" : "Register a lecture hall"}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              New hall codes use the initials from the hall name, such as Academic Complex Room → ACR-0001. Students can scan the QR or enter the printed code. QR tokens are stored as hashes; issuing a replacement invalidates the previous QR.
            </p>
          </div>
          <button
            className="button-secondary"
            disabled={busyHallId === "all" || loading}
            onClick={() => void printAll()}
            type="button"
          >
            {busyHallId === "all" ? "Issuing QR codes…" : "Print All Hall QR Codes"}
          </button>
        </div>

        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(event) => void saveHall(event)}>
          <label className="field-label">
            Hall name
            <input required maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Academic Complex Room" />
          </label>
          <label className="field-label">
            Latitude
            <input required type="number" step="any" min="-90" max="90" value={draft.latitude} onChange={(event) => setDraft({ ...draft, latitude: event.target.value })} />
          </label>
          <label className="field-label">
            Longitude
            <input required type="number" step="any" min="-180" max="180" value={draft.longitude} onChange={(event) => setDraft({ ...draft, longitude: event.target.value })} />
          </label>
          <label className="field-label">
            Allowed radius (meters)
            <input required type="number" min="1" step="1" value={draft.allowed_radius_meters} onChange={(event) => setDraft({ ...draft, allowed_radius_meters: event.target.value })} />
          </label>
          <div className="flex items-end gap-2">
            <button className="button-secondary w-full" disabled={locationBusy} onClick={() => void useCurrentLocation()} type="button">
              {locationBusy ? "Reading GPS…" : "Use Current GPS Location"}
            </button>
          </div>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button className="button-primary" disabled={saving}>
              {saving ? "Saving…" : editingHallId ? "Save hall changes" : "Create hall"}
            </button>
            {editingHallId && <button className="button-secondary" onClick={resetForm} type="button">Cancel edit</button>}
          </div>
          {!editingHallId && (
            <p className="text-sm text-slate-500 sm:col-span-2">
              The hall code will be assigned automatically from the name (for example, Academic Complex Room → ACR-0001).
            </p>
          )}
        </form>
      </section>

      {qrPreview && (
        <section className="panel-card admin-single-print">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="eyebrow">Hall QR code</p>
              <h2 className="section-title">{qrPreview.hall_code} · {qrPreview.hall_name}</h2>
              <p className="mt-2 text-sm text-slate-600">Manual entry code</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tracking-wider text-forest">{qrPreview.hall_code}</p>
            </div>
            <button className="button-secondary no-print" onClick={() => window.print()} type="button">Print QR</button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4 rounded-2xl bg-white p-4">
            <img className="h-48 w-48" src={qrPreview.image} alt={`Attendance QR code for ${qrPreview.hall_code}`} />
            <p className="max-w-md text-sm leading-6 text-slate-600">
              Students can scan this QR or type the hall code shown above. The QR token remains the secure scan value; the hall code is a public fallback and does not replace location or active-session checks.
            </p>
          </div>
        </section>
      )}

      {printCards && (
        <section className="panel-card print-preview">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="eyebrow">Print preview</p>
              <h2 className="section-title">Active hall QR codes ({printCards.length})</h2>
            </div>
            <button className="button-primary no-print" disabled={!printCards.length} onClick={() => window.print()} type="button">
              Print sheet
            </button>
          </div>
          <div className="admin-print-sheet">
            {printCards.map((card) => (
              <article className="print-hall-card" key={card.hall_id}>
                <img src={card.image} alt={`Attendance QR code for ${card.hall_code}`} />
                <h2>{card.hall_code} · {card.hall_name}</h2>
                <p>Scan this QR or enter hall code <strong>{card.hall_code}</strong> in the university attendance app. Attendance still requires an active session and confirmed location.</p>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="panel-card">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="eyebrow">Hall directory</p>
            <h2 className="section-title">Lecture halls</h2>
          </div>
          <button className="button-secondary" disabled={loading} onClick={() => void loadHalls().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Could not refresh halls."))} type="button">Refresh</button>
        </div>
        {loading ? (
          <p className="mt-5 text-sm text-slate-600" role="status">Loading halls…</p>
        ) : halls.length === 0 ? (
          <p className="mt-5 rounded-2xl bg-canvas p-4 text-sm text-slate-600">No halls have been registered.</p>
        ) : (
          <div className="mt-5 grid gap-3">
            {halls.map((hall) => (
              <article className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-100 p-4" key={hall.id}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-ink">{hall.code} · {hall.name}</h3>
                    <span className={`status-pill ${hall.is_active ? "status-good" : "status-warn"}`}>
                      {hall.is_active ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    {hall.latitude.toFixed(5)}, {hall.longitude.toFixed(5)} · {hall.allowed_radius_meters} m radius
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="button-secondary" disabled={busyHallId === hall.id} onClick={() => void showQr(hall)} type="button">
                    {busyHallId === hall.id ? "Issuing…" : "Generate / View QR"}
                  </button>
                  <button
                    className="button-secondary"
                    onClick={() => {
                      setEditingHallId(hall.id);
                      setDraft(toDraft(hall));
                      setQrPreview(null);
                    }}
                    type="button"
                  >
                    Edit
                  </button>
                  <button className="button-secondary" disabled={busyHallId === hall.id} onClick={() => void toggleHall(hall)} type="button">
                    {hall.is_active ? "Deactivate" : "Activate"}
                  </button>
                  <button className="button-secondary text-rose-700" disabled={busyHallId === hall.id} onClick={() => void removeHall(hall)} type="button">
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
