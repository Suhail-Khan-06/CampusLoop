// Pure ride presentation rules. The backend is authoritative; these only
// decide what to show and which actions to offer.

export const STATUS_LABELS = Object.freeze({
    open: "Open",
    full: "Full",
    departed: "Departed", // the scheduled time has passed; never "completed"
    cancelled: "Cancelled"
});

export function statusLabel(status) {
    return STATUS_LABELS[status] ?? status;
}

const rupees = (amount) => `₹${amount.toLocaleString("en-IN")}`;

/** Human-readable fare line for a public ride. */
export function fareSummary(ride) {
    const fare = ride?.fare;
    if (!fare || fare.estimatedTotal === null || fare.estimatedTotal === undefined) return "No fare estimate";
    if (ride.viewer?.isMember && fare.perPerson !== null) {
        return `≈ ${rupees(fare.perPerson)} each (${rupees(fare.estimatedTotal)} total)`;
    }
    if (fare.perPersonIfYouJoin !== null && fare.perPersonIfYouJoin !== undefined) {
        return `≈ ${rupees(fare.perPersonIfYouJoin)} each if you join (${rupees(fare.estimatedTotal)} total)`;
    }
    if (fare.perPerson !== null && fare.perPerson !== undefined) {
        return `≈ ${rupees(fare.perPerson)} each (${rupees(fare.estimatedTotal)} total)`;
    }
    return `${rupees(fare.estimatedTotal)} total`;
}

export function seatsSummary(ride) {
    return `${ride.occupancy} of ${ride.capacity} seats taken · ${ride.seatsLeft} left`;
}

const LATE_WINDOW_MS = 60 * 60 * 1000;
const time = (value) => (value instanceof Date ? value.getTime() : new Date(value).getTime());

/** The exact acknowledgement required before joining (docs/API.md). */
export const JOIN_ACKNOWLEDGEMENT =
    "I understand that joining is a coordination commitment with other students, not a guaranteed taxi reservation.";

/**
 * Whether to offer the Join action. The backend re-checks everything; this
 * only avoids offering actions that are certain to fail.
 */
export function joinEligibility(ride) {
    if (!ride) return { canJoin: false, reason: null };
    if (ride.viewer?.isMember) return { canJoin: false, reason: "You're a member of this ride." };
    if (ride.status === "cancelled") return { canJoin: false, reason: "This ride has been cancelled." };
    if (ride.status === "departed") return { canJoin: false, reason: "This ride has already departed." };
    if (ride.status === "full") return { canJoin: false, reason: "This ride is full." };
    if (ride.viewer?.hasScheduleConflict) {
        return { canJoin: false, reason: "This ride overlaps with another ride you're part of, so you can't join it." };
    }
    if (ride.status !== "open") return { canJoin: false, reason: null };
    return { canJoin: true, reason: null };
}

/**
 * What to show before a withdrawal. isLate here is only a warning based on
 * the device clock; the authoritative classification is the backend's
 * withdrawal.isLate in the response.
 */
export function withdrawalContext(ride, now = new Date()) {
    if (!ride?.viewer?.isMember) return { canWithdraw: false, reason: null };
    if (ride.status === "cancelled") return { canWithdraw: false, reason: "This ride has been cancelled." };
    const lead = time(ride.departureTime) - time(now);
    if (ride.status === "departed" || lead <= 0) {
        return { canWithdraw: false, reason: "Withdrawal is not possible at or after the scheduled departure time." };
    }
    return {
        canWithdraw: true,
        reason: null,
        isLate: lead <= LATE_WINDOW_MS,
        isOrganizerHandover: Boolean(ride.viewer.isOrganizer) && ride.occupancy > 1,
        isFinalMember: ride.occupancy === 1
    };
}

/**
 * The private block to render, or null. Private details are shown only when
 * the backend said privateAccess: true for THIS ride and the access window
 * (accessUntil) has not passed.
 */
export function privateDetailsOf(response, rideId, now = new Date()) {
    if (!response || response.privateAccess !== true) return null;
    const ride = response.ride;
    if (!ride || ride.id !== rideId || !ride.private) return null;
    const until = ride.private.accessUntil ? time(ride.private.accessUntil) : NaN;
    if (!Number.isFinite(until) || time(now) >= until) return null;
    return ride.private;
}

/** Response with private data removed (used after withdrawal or expiry). */
export function withoutPrivate(response) {
    if (!response?.ride) return response;
    const { private: _discarded, ...publicRide } = response.ride;
    return { ...response, ride: publicRide, privateAccess: false };
}

const ACTION_MESSAGES = {
    RIDE_FULL: "Someone took the last seat just before you. The ride is now full.",
    RIDE_UNAVAILABLE: "The ride changed while you were joining (for example, the last seat was taken). The latest details are shown.",
    SCHEDULE_CONFLICT: "You can't join: this ride overlaps with another ride you're part of.",
    RIDE_CANCELLED: "This ride has been cancelled.",
    RIDE_DEPARTED: "This ride has already departed.",
    ALREADY_MEMBER: "You're already a member of this ride.",
    NOT_A_MEMBER: "You are no longer a member of this ride.",
    WITHDRAWAL_CONFLICT: "The ride changed while you were withdrawing. Please try again.",
    RIDE_NOT_FOUND: "This ride no longer exists."
};

/** A clear message for join/withdraw failures, including concurrent changes. */
export function actionErrorMessage(error) {
    return ACTION_MESSAGES[error?.code] ?? error?.message ?? "Something went wrong. Please try again.";
}

/** 409 conflicts mean our copy of the ride is stale and should be re-fetched. */
export function shouldRefreshAfter(error) {
    return error?.status === 409 || error?.status === 403 || error?.status === 404;
}

export const ACTIVITY_LABELS = Object.freeze({
    created: "created the ride",
    joined: "joined",
    withdrew: "withdrew",
    promoted: "became the organizer",
    cancelled: "left as the last member, so the ride was cancelled"
});
