import { Link } from "react-router";
import { fareSummary, seatsSummary, statusLabel } from "../lib/rides.js";
import { formatIstDate, formatIstTime } from "../lib/time.js";

export function StatusBadge({ status }) {
    return <span className={`badge badge-${status}`}>{statusLabel(status)}</span>;
}

export function RouteLabel({ ride }) {
    return (
        <span className="ride-route">
            <span>{ride.origin.name}</span>
            <span className="arrow" aria-label="to">
                →
            </span>
            <span>{ride.destination.name}</span>
        </span>
    );
}

/** Badges about the viewer: membership/role and schedule conflicts. */
export function ViewerBadges({ ride, showRole = false }) {
    const { viewer } = ride;
    return (
        <>
            {viewer.isMember && (
                <span className="badge badge-member">{showRole ? (viewer.isOrganizer ? "Organizer" : "Participant") : "You're a member"}</span>
            )}
            {!viewer.isMember && viewer.hasScheduleConflict && <span className="badge badge-conflict">Clashes with your schedule</span>}
        </>
    );
}

/**
 * Summary card built ONLY from public ride fields — never pickup
 * instructions, members, contacts or activity, even if present.
 */
export function RideCard({ ride, showRole = false }) {
    return (
        <Link to={`/rides/${ride.id}`} className="ride-card">
            <div className="badge-row">
                <StatusBadge status={ride.status} />
                <ViewerBadges ride={ride} showRole={showRole} />
            </div>
            <RouteLabel ride={ride} />
            <dl className="ride-meta">
                <div>
                    <dt>Departs (IST)</dt>
                    <dd>
                        {formatIstDate(ride.departureTime)}, {formatIstTime(ride.departureTime)}
                    </dd>
                </div>
                <div>
                    <dt>Est. arrival (IST)</dt>
                    <dd>{formatIstTime(ride.arrivalTime)}</dd>
                </div>
                <div>
                    <dt>Seats</dt>
                    <dd>{seatsSummary(ride)}</dd>
                </div>
                <div>
                    <dt>Organizer</dt>
                    <dd>{ride.organizer ? ride.organizer.displayName : "—"}</dd>
                </div>
            </dl>
            <div className="ride-card-footer">
                <span>{fareSummary(ride)}</span>
                <span className="muted">View details →</span>
            </div>
        </Link>
    );
}
