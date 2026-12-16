import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { FormField } from "../components/FormField.jsx";
import { LocationField } from "../components/LocationField.jsx";
import { ErrorState, LoadingState, Notice } from "../components/States.jsx";
import { useLocations } from "../hooks/useLocations.js";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { isAbortError } from "../lib/api.js";
import { rides as ridesApi } from "../lib/endpoints.js";
import { arrivalPreview, departureBounds, formatDuration, formatIst } from "../lib/time.js";
import { LIMITS, contactWarnings, validateRideForm } from "../lib/validation.js";

function initialForm(campusId) {
    return {
        origin: { id: campusId, custom: "" },
        destination: { id: "", custom: "" },
        departureLocal: "",
        durationHours: "1",
        durationMinutes: "0",
        capacity: "4",
        pickupInstructions: "",
        notes: "",
        estimatedFare: ""
    };
}

function OfferForm({ locations, campusId, guidance }) {
    const navigate = useNavigate();
    const [form, setForm] = useState(() => initialForm(campusId));
    const [errors, setErrors] = useState({});
    const [error, setError] = useState(null);
    const [busy, run] = useSubmitGuard();
    const bounds = useMemo(() => departureBounds(new Date()), []);

    const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value }));
    const setInput = (field) => (event) => set(field)(event.target.value);

    const duration = Number(form.durationHours || 0) * 60 + Number(form.durationMinutes || 0);
    const arrival = Number.isInteger(duration) ? arrivalPreview(form.departureLocal, duration) : null;
    const warnings = contactWarnings(form);

    async function handleSubmit(event) {
        event.preventDefault();
        setError(null);
        const check = validateRideForm(form, { locations, campusId, now: new Date() });
        setErrors(check.errors);
        if (!check.ok) {
            setError("Please fix the highlighted fields.");
            return;
        }
        try {
            const result = await run(() => ridesApi.create(check.body));
            if (result.skipped) return;
            const { ride, warnings: serverWarnings } = result.value;
            navigate(`/rides/${ride.id}`, { state: { created: true, warnings: serverWarnings ?? [] } });
        } catch (err) {
            if (isAbortError(err)) return;
            // Keep every input so the student can correct and resubmit.
            // Backend field names match the form's error keys.
            setErrors(err.fields ?? {});
            setError(
                err.code === "SCHEDULE_CONFLICT"
                    ? "This ride overlaps with another ride you are already part of. Choose a different time or withdraw from the other ride first."
                    : err.message
            );
        }
    }

    return (
        <form onSubmit={handleSubmit} noValidate className="stack">
            {error && <Notice tone="error">{error}</Notice>}

            <section className="card">
                <h2 className="card-title">Route</h2>
                <p className="muted small">One end must be IIIT Kottayam.</p>
                <div className="form-row">
                    <LocationField id="offer-origin" label="From" value={form.origin} onChange={set("origin")} error={errors.origin} locations={locations} guidance={guidance.customLocation} />
                    <LocationField
                        id="offer-destination"
                        label="To"
                        value={form.destination}
                        onChange={set("destination")}
                        error={errors.destination}
                        locations={locations}
                        guidance={guidance.customLocation}
                    />
                </div>
            </section>

            <section className="card">
                <h2 className="card-title">Time and seats</h2>
                <div className="form-row">
                    <FormField id="offer-departure" label="Departure (IST)" hint="Between 15 minutes and 60 days from now." error={errors.departureTime}>
                        <input className="input" type="datetime-local" min={bounds.min} max={bounds.max} value={form.departureLocal} onChange={setInput("departureLocal")} />
                    </FormField>
                    <div className="form-field">
                        <span className="label" id="offer-duration-label">
                            Estimated duration
                        </span>
                        <div className="inline-inputs" role="group" aria-labelledby="offer-duration-label">
                            <input
                                className="input"
                                type="number"
                                min="0"
                                max="8"
                                aria-label="Hours"
                                value={form.durationHours}
                                aria-invalid={errors.durationMinutes ? "true" : undefined}
                                onChange={setInput("durationHours")}
                            />
                            <span>h</span>
                            <input
                                className="input"
                                type="number"
                                min="0"
                                max="59"
                                step="5"
                                aria-label="Minutes"
                                value={form.durationMinutes}
                                aria-invalid={errors.durationMinutes ? "true" : undefined}
                                onChange={setInput("durationMinutes")}
                            />
                            <span>min</span>
                        </div>
                        <span className="hint">15 minutes to 8 hours.</span>
                        {errors.durationMinutes && <span className="field-error">{errors.durationMinutes}</span>}
                    </div>
                </div>
                {arrival && (
                    <Notice tone="info">
                        Estimated arrival: <strong>{formatIst(arrival)}</strong> ({formatDuration(duration)}). The server calculates the final arrival time.
                    </Notice>
                )}
                <div className="form-row" style={{ marginTop: "1rem" }}>
                    <FormField id="offer-capacity" label="Seats, including you" hint="2 to 6 people in total." error={errors.capacity}>
                        <select className="select" value={form.capacity} onChange={setInput("capacity")}>
                            {[2, 3, 4, 5, 6].map((n) => (
                                <option key={n} value={String(n)}>
                                    {n} people
                                </option>
                            ))}
                        </select>
                    </FormField>
                    <FormField id="offer-fare" label="Estimated total fare (₹)" optional hint="Whole rupees. Members see an equal share." error={errors.estimatedFare}>
                        <input className="input" type="number" min={LIMITS.fareMin} max={LIMITS.fareMax} step="1" inputMode="numeric" value={form.estimatedFare} onChange={setInput("estimatedFare")} />
                    </FormField>
                </div>
            </section>

            <section className="card">
                <h2 className="card-title">Details</h2>
                <FormField
                    id="offer-pickup"
                    label="Pickup instructions (private)"
                    hint="Only members of this ride can see this. For example: where to meet, what to look for."
                    error={errors.pickupInstructions}
                >
                    <textarea className="textarea" maxLength={LIMITS.pickupMax} value={form.pickupInstructions} onChange={setInput("pickupInstructions")} />
                </FormField>
                <p className="char-count">
                    {form.pickupInstructions.trim().length}/{LIMITS.pickupMax}
                </p>
                <FormField id="offer-notes" label="Public notes" optional hint={guidance.publicNotes} error={errors.notes}>
                    <textarea className="textarea" maxLength={LIMITS.notesMax} value={form.notes} onChange={setInput("notes")} />
                </FormField>
                <p className="char-count">
                    {form.notes.trim().length}/{LIMITS.notesMax}
                </p>
                {warnings.length > 0 && (
                    <Notice tone="warning" title="Check your public text">
                        <ul>
                            {warnings.map((w) => (
                                <li key={w}>{w}</li>
                            ))}
                        </ul>
                    </Notice>
                )}
            </section>

            <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? "Publishing…" : "Publish ride"}
                </button>
                <span className="muted small">You will be the organizer and first member.</span>
            </div>
        </form>
    );
}

export default function OfferRidePage() {
    const locs = useLocations();
    return (
        <>
            <div className="page-header">
                <h1>Offer a ride</h1>
                <p>Share a trip you are planning so other students can join. Times are in IST.</p>
            </div>
            {locs.status === "loading" && <LoadingState label="Loading locations…" />}
            {locs.status === "error" && <ErrorState error={locs.error} onRetry={locs.retry} title="Could not load locations" />}
            {locs.status === "ready" && (
                <OfferForm locations={locs.data.predefined} campusId={locs.data.campusLocationId} guidance={locs.data.guidance ?? {}} />
            )}
        </>
    );
}
