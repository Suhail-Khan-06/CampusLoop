import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { RouteLabel, StatusBadge, ViewerBadges } from "../components/RideBits.jsx";
import { ErrorState, LoadingState, Notice } from "../components/States.jsx";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { isAbortError } from "../lib/api.js";
import { rides as ridesApi } from "../lib/endpoints.js";
import {
    ACTIVITY_LABELS,
    JOIN_ACKNOWLEDGEMENT,
    actionErrorMessage,
    fareSummary,
    joinEligibility,
    privateDetailsOf,
    seatsSummary,
    shouldRefreshAfter,
    withdrawalContext,
    withoutPrivate
} from "../lib/rides.js";
import { formatDuration, formatIst } from "../lib/time.js";
import { LIMITS, validateReason } from "../lib/validation.js";

const MAX_TIMER_MS = 2 ** 31 - 1; // setTimeout limit (~24.8 days)
const REFRESH_COOLDOWN_MS = 2000;

/** Keyed by ride id, so moving to another ride starts with completely fresh state. */
export default function RideDetailsPage() {
    const { id } = useParams();
    return <RideDetails key={id} rideId={id} />;
}

function PublicDetails({ ride }) {
    return (
        <section className="card">
            <h2 className="card-title">Trip details</h2>
            <dl className="detail-list">
                <div>
                    <dt>Departure</dt>
                    <dd>{formatIst(ride.departureTime)}</dd>
                </div>
                <div>
                    <dt>Estimated arrival</dt>
                    <dd>{formatIst(ride.arrivalTime)}</dd>
                </div>
                <div>
                    <dt>Estimated duration</dt>
                    <dd>{formatDuration(ride.durationMinutes)}</dd>
                </div>
                <div>
                    <dt>Seats</dt>
                    <dd>{seatsSummary(ride)}</dd>
                </div>
                <div>
                    <dt>Organizer</dt>
                    <dd>{ride.organizer ? ride.organizer.displayName : "None (cancelled ride)"}</dd>
                </div>
                <div>
                    <dt>Estimated fare</dt>
                    <dd>{fareSummary(ride)}</dd>
                </div>
                {ride.notes && (
                    <div>
                        <dt>Public notes</dt>
                        <dd className="preserve-lines">{ride.notes}</dd>
                    </div>
                )}
                {ride.status === "cancelled" && ride.cancelledAt && (
                    <div>
                        <dt>Cancelled</dt>
                        <dd>{formatIst(ride.cancelledAt)}</dd>
                    </div>
                )}
            </dl>
        </section>
    );
}

function PrivateDetails({ details }) {
    return (
        <section className="card private-panel" aria-labelledby="private-heading">
            <span className="private-label">Members only</span>
            <h2 className="card-title" id="private-heading">
                Pickup and members
            </h2>
            <p className="muted small">Visible to current members until {formatIst(details.accessUntil)} (24 hours after the estimated arrival).</p>

            <h3>Pickup instructions</h3>
            <p className="preserve-lines">{details.pickupInstructions}</p>

            <h3>Members</h3>
            <ul className="member-list">
                {details.members.map((member) => (
                    <li key={member.id}>
                        <span className="member-name">{member.displayName}</span> {member.isOrganizer && <span className="badge badge-member">Organizer</span>}
                        <div className="small muted">
                            {member.contact ? <span>Contact: {member.contact}</span> : <span>No contact details shared</span>} · joined {formatIst(member.joinedAt)}
                        </div>
                    </li>
                ))}
            </ul>

            <h3 style={{ marginTop: "1rem" }}>Activity</h3>
            <ul className="activity-list">
                {details.activity.map((entry, index) => (
                    <li key={`${entry.type}-${entry.at}-${index}`}>
                        <strong>{entry.user.displayName}</strong> {ACTIVITY_LABELS[entry.type] ?? entry.type}
                        {entry.isLate && <span className="badge badge-full" style={{ marginLeft: "0.5rem" }}>Late withdrawal</span>}
                        <div className="small muted">{formatIst(entry.at)}</div>
                        {entry.reason && <div className="activity-reason preserve-lines">Reason: {entry.reason}</div>}
                    </li>
                ))}
            </ul>
            {details.cancellationReason && <p className="small muted">Cancellation reason: {details.cancellationReason}</p>}
        </section>
    );
}

function JoinPanel({ ride, busy, onJoin }) {
    const [acknowledged, setAcknowledged] = useState(false);
    const eligibility = joinEligibility(ride);

    if (!eligibility.canJoin) {
        return eligibility.reason ? <Notice tone="info">{eligibility.reason}</Notice> : null;
    }

    async function handleSubmit(event) {
        event.preventDefault();
        if (!acknowledged || busy) return;
        const joined = await onJoin();
        if (joined) setAcknowledged(false);
    }

    return (
        <form onSubmit={handleSubmit}>
            <h2 className="card-title">Join this ride</h2>
            <p className="small muted">Joining is immediate; no approval from the organizer is needed.</p>
            <div className="checkbox-row">
                <input id="join-ack" type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
                <label htmlFor="join-ack">{JOIN_ACKNOWLEDGEMENT}</label>
            </div>
            <div className="form-actions">
                <button type="submit" className="btn btn-primary btn-block" disabled={!acknowledged || busy}>
                    {busy ? "Joining…" : "Join ride"}
                </button>
            </div>
        </form>
    );
}

function WithdrawPanel({ ride, busy, onWithdraw }) {
    const [open, setOpen] = useState(false);
    const [reason, setReason] = useState("");
    const [error, setError] = useState(null);
    const context = withdrawalContext(ride, new Date());

    if (!context.canWithdraw) {
        return context.reason ? <Notice tone="info">{context.reason}</Notice> : null;
    }

    async function handleSubmit(event) {
        event.preventDefault();
        if (busy) return;
        const check = validateReason(reason);
        setError(check.ok ? null : check.error);
        if (!check.ok) return;
        const result = await onWithdraw(check.reason);
        if (result?.error) setError(result.error); // reason is kept for another attempt
    }

    if (!open) {
        return (
            <div>
                <h2 className="card-title">Your membership</h2>
                <p className="small muted">You are {ride.viewer.isOrganizer ? "the organizer" : "a participant"} of this ride.</p>
                <button type="button" className="btn btn-block" onClick={() => setOpen(true)}>
                    Withdraw from this ride
                </button>
            </div>
        );
    }

    return (
        <form onSubmit={handleSubmit} noValidate>
            <h2 className="card-title">Withdraw from this ride</h2>
            {context.isLate && (
                <Notice tone="warning" title="Late withdrawal">
                    Departure is within 60 minutes, so this will probably be recorded as a late withdrawal. Other members will see it.
                </Notice>
            )}
            {context.isOrganizerHandover && (
                <Notice tone="info" title="You are the organizer">
                    The organizer role will pass to the earliest remaining member.
                </Notice>
            )}
            {context.isFinalMember && (
                <Notice tone="warning" title="You are the only member">
                    Withdrawing will cancel this ride.
                </Notice>
            )}
            <div className="form-field" style={{ marginTop: "1rem" }}>
                <label className="label" htmlFor="withdraw-reason">
                    Reason (shown to members)
                </label>
                <textarea
                    id="withdraw-reason"
                    className="textarea"
                    maxLength={LIMITS.reasonMax}
                    value={reason}
                    aria-invalid={error ? "true" : undefined}
                    aria-describedby={error ? "withdraw-reason-error" : undefined}
                    onChange={(event) => setReason(event.target.value)}
                />
                <span className="char-count">
                    {reason.trim().length}/{LIMITS.reasonMax}
                </span>
                {error && (
                    <span className="field-error" id="withdraw-reason-error">
                        {error}
                    </span>
                )}
            </div>
            <div className="form-actions btn-row">
                <button type="submit" className="btn btn-danger" disabled={busy}>
                    {busy ? "Withdrawing…" : "Confirm withdrawal"}
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>
                    Keep my place
                </button>
            </div>
        </form>
    );
}

function RideDetails({ rideId }) {
    const location = useLocation();
    const navigate = useNavigate();
    const [created] = useState(() => (location.state?.created ? { warnings: location.state.warnings ?? [] } : null));
    const [state, setState] = useState({ response: null, error: null, loading: true });
    const [now, setNow] = useState(() => new Date());
    const [flash, setFlash] = useState(null);
    const [busy, run] = useSubmitGuard();
    const inFlight = useRef(null);
    const lastFetch = useRef(0);
    const busyRef = useRef(false);
    busyRef.current = busy;

    // Show the "ride created" message once, then drop it from history state.
    useEffect(() => {
        if (location.state?.created) navigate(location.pathname, { replace: true, state: null });
    }, []); // run once on mount

    const load = useCallback(
        ({ silent = false } = {}) => {
            inFlight.current?.abort();
            const controller = new AbortController();
            inFlight.current = controller;
            lastFetch.current = Date.now();
            if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
            return ridesApi
                .get(rideId, controller.signal)
                .then((response) => {
                    setNow(new Date());
                    setState({ response, error: null, loading: false });
                })
                .catch((error) => {
                    if (isAbortError(error)) return;
                    // A missing or invalid ride clears what we had; a network blip keeps the public view.
                    const gone = error.status === 404 || error.status === 400;
                    setState((s) => ({ response: gone ? null : s.response, error, loading: false }));
                })
                .finally(() => {
                    if (inFlight.current === controller) inFlight.current = null;
                });
        },
        [rideId]
    );

    useEffect(() => {
        load();
        return () => inFlight.current?.abort();
    }, [load]);

    // Re-fetch when the student comes back to the tab/window (no polling).
    useEffect(() => {
        function refresh() {
            if (document.visibilityState !== "visible") return;
            if (busyRef.current || inFlight.current || Date.now() - lastFetch.current < REFRESH_COOLDOWN_MS) return;
            load({ silent: true });
        }
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", refresh);
        return () => {
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", refresh);
        };
    }, [load]);

    // One timer for the moment private access ends: drop private data, then re-fetch.
    const accessUntil = state.response?.privateAccess === true ? state.response.ride?.private?.accessUntil : null;
    useEffect(() => {
        if (!accessUntil) return undefined;
        const until = Date.parse(accessUntil);
        const delay = until - Date.now();
        if (delay <= 0) {
            setNow(new Date());
            setState((s) => ({ ...s, response: withoutPrivate(s.response) }));
            return undefined;
        }
        const timer = setTimeout(() => {
            setNow(new Date());
            if (Date.now() >= until) setState((s) => ({ ...s, response: withoutPrivate(s.response) }));
            load({ silent: true });
        }, Math.min(delay, MAX_TIMER_MS));
        return () => clearTimeout(timer);
    }, [accessUntil, load]);

    async function handleJoin() {
        setFlash(null);
        inFlight.current?.abort(); // a slower read must not overwrite the join result
        try {
            const result = await run(() => ridesApi.join(rideId));
            if (result.skipped) return false;
            setNow(new Date());
            setState({ response: result.value, error: null, loading: false });
            setFlash({ tone: "success", text: "You have joined this ride. Pickup instructions and members' contact details are shown below." });
            load({ silent: true });
            return true;
        } catch (error) {
            if (isAbortError(error)) return false;
            setFlash({ tone: "error", text: actionErrorMessage(error), conflictingRideId: error.details?.conflictingRideId });
            if (shouldRefreshAfter(error)) load({ silent: true });
            return false;
        }
    }

    async function handleWithdraw(reason) {
        setFlash(null);
        inFlight.current?.abort();
        try {
            const result = await run(() => ridesApi.leave(rideId, reason));
            if (result.skipped) return null;
            const { ride, withdrawal } = result.value;
            // Private details are discarded immediately: only the public response is kept.
            setState({ response: withoutPrivate({ ride, privateAccess: false }), error: null, loading: false });
            setNow(new Date());
            const cancelled = ride.status === "cancelled" ? " You were the last member, so the ride has been cancelled." : "";
            setFlash(
                withdrawal?.isLate
                    ? { tone: "warning", text: `You have withdrawn. It was recorded as a late withdrawal (within 60 minutes of departure).${cancelled}` }
                    : { tone: "success", text: `You have withdrawn from this ride.${cancelled}` }
            );
            return null;
        } catch (error) {
            if (isAbortError(error)) return null;
            if (error.code === "VALIDATION_ERROR") return { error: error.fields?.reason ?? error.message };
            setFlash({ tone: "error", text: actionErrorMessage(error) });
            if (shouldRefreshAfter(error)) load({ silent: true });
            return null;
        }
    }

    if (state.loading && !state.response) return <LoadingState label="Loading ride…" />;
    if (!state.response) {
        const notFound = state.error?.status === 404 || state.error?.status === 400;
        return (
            <>
                <ErrorState error={state.error} title={notFound ? "Ride not found" : "Could not load this ride"} onRetry={notFound ? undefined : () => load()} />
                <p style={{ marginTop: "1rem" }}>
                    <Link to="/">← Back to Explore rides</Link>
                </p>
            </>
        );
    }

    const ride = state.response.ride;
    const privateDetails = privateDetailsOf(state.response, rideId, now);

    return (
        <>
            <p className="small">
                <Link to="/">← Explore rides</Link>
            </p>
            <div className="page-header">
                <div className="badge-row" style={{ marginBottom: "0.5rem" }}>
                    <StatusBadge status={ride.status} />
                    <ViewerBadges ride={ride} showRole />
                </div>
                <h1>
                    <RouteLabel ride={ride} />
                </h1>
                <p>Departs {formatIst(ride.departureTime)}</p>
            </div>

            {created && (
                <Notice tone="success" title="Ride published">
                    You are the organizer and first member.
                    {created.warnings.length > 0 && (
                        <ul>
                            {created.warnings.map((w) => (
                                <li key={w}>{w}</li>
                            ))}
                        </ul>
                    )}
                </Notice>
            )}
            {flash && (
                <Notice tone={flash.tone}>
                    {flash.text}
                    {flash.conflictingRideId && (
                        <>
                            {" "}
                            <Link to={`/rides/${flash.conflictingRideId}`}>View the overlapping ride</Link>
                        </>
                    )}
                </Notice>
            )}
            {state.error && <Notice tone="warning">Could not refresh this ride: {state.error.message}</Notice>}
            {ride.status === "departed" && (
                <Notice tone="info">The scheduled departure time has passed. CampusLoop does not record whether the trip actually took place.</Notice>
            )}

            <div className="grid layout-sidebar section">
                <div className="stack">
                    <PublicDetails ride={ride} />
                    {privateDetails && <PrivateDetails details={privateDetails} />}
                    {!privateDetails && ride.viewer.isMember && (
                        <Notice tone="info">Private details for this ride are no longer available (access ends 24 hours after the estimated arrival).</Notice>
                    )}
                </div>
                <aside className="card" aria-label="Actions">
                    {ride.viewer.isMember ? (
                        <WithdrawPanel ride={ride} busy={busy} onWithdraw={handleWithdraw} />
                    ) : (
                        <JoinPanel ride={ride} busy={busy} onJoin={handleJoin} />
                    )}
                </aside>
            </div>
        </>
    );
}
