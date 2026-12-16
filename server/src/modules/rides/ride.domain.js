// Pure ride rules. No database access, so they are easy to unit test and the
// same rule is used everywhere (search flags, details, future join logic).

const {
    MIN_DEPARTURE_LEAD_MS,
    MAX_DEPARTURE_LEAD_MS,
    PRIVATE_ACCESS_AFTER_ARRIVAL_MS,
    LATE_WITHDRAWAL_WINDOW_MS
} = require("./ride.constants");

const time = (value) => (value instanceof Date ? value.getTime() : new Date(value).getTime());
const sameId = (a, b) => String(a) === String(b);

/**
 * Two travel periods overlap when aStart < bEnd AND aEnd > bStart.
 * Periods that only touch (one ends exactly when the other starts) do not.
 */
function periodsOverlap(aStart, aEnd, bStart, bEnd) {
    return time(aStart) < time(bEnd) && time(aEnd) > time(bStart);
}

/** Returns an error message, or null when the departure is within 15 min … 60 days of now. */
function checkDepartureWindow(departureTime, now) {
    const lead = time(departureTime) - time(now);
    if (lead < MIN_DEPARTURE_LEAD_MS) return "Departure must be at least 15 minutes from now.";
    if (lead > MAX_DEPARTURE_LEAD_MS) return "Departure must be at most 60 days from now.";
    return null;
}

/** The user id of a member entry, whether or not `user` has been populated. */
function memberUserId(member) {
    return member.user?._id ?? member.user;
}

function isCurrentMember(ride, userId) {
    return ride.members.some((member) => sameId(memberUserId(member), userId));
}

/** The organizer is always the first member; null for an empty (cancelled) ride. */
function organizerMember(ride) {
    return ride.members[0] ?? null;
}

/**
 * Derived status. Only active/cancelled is stored; the rest follows from time
 * and occupancy. "departed" means the scheduled departure has passed. It does
 * NOT mean the journey happened, which the app cannot verify.
 */
function deriveRideStatus(ride, now) {
    if (ride.status === "cancelled") return "cancelled";
    if (time(now) >= time(ride.departureTime)) return "departed";
    if (ride.members.length >= ride.capacity) return "full";
    return "open";
}

/**
 * Approximate equal shares, rounded up to the nearest rupee. Never divides
 * by zero: no per-person share for cancelled or empty rides. The "if you
 * join" share is only offered to non-members of an open ride.
 */
function calculateFare(ride, { status, viewerIsMember }) {
    const total = ride.estimatedFare ?? null;
    const occupancy = ride.members.length;
    if (total === null) {
        return { estimatedTotal: null, perPerson: null, perPersonIfYouJoin: null };
    }
    return {
        estimatedTotal: total,
        perPerson: status !== "cancelled" && occupancy > 0 ? Math.ceil(total / occupancy) : null,
        perPersonIfYouJoin: status === "open" && !viewerIsMember ? Math.ceil(total / (occupancy + 1)) : null
    };
}

/** When a member's private access ends: estimated arrival + 24 hours. */
function privateAccessUntil(ride) {
    return new Date(time(ride.arrivalTime) + PRIVATE_ACCESS_AFTER_ARRIVAL_MS);
}

/** Private details are for CURRENT members only, until arrival + 24h (exclusive). */
function canSeePrivateDetails(ride, viewerId, now) {
    return isCurrentMember(ride, viewerId) && time(now) < privateAccessUntil(ride).getTime();
}

/**
 * Withdrawal timing rule:
 *   lead ≤ 0          → "too_late" (at or after departure: rejected)
 *   0 < lead ≤ 60 min → "late"     (allowed, recorded as late; exactly 60 is late)
 *   lead > 60 min     → "on_time"
 * The authoritative decision is made by MongoDB with $$NOW inside the atomic
 * withdrawal update (see leaveRide); this pure version documents and tests the
 * same rule and is used to explain a rejected withdrawal.
 */
function classifyWithdrawal(departureTime, now) {
    const lead = time(departureTime) - time(now);
    if (lead <= 0) return "too_late";
    if (lead <= LATE_WITHDRAWAL_WINDOW_MS) return "late";
    return "on_time";
}

module.exports = {
    classifyWithdrawal,
    periodsOverlap,
    checkDepartureWindow,
    memberUserId,
    isCurrentMember,
    organizerMember,
    deriveRideStatus,
    calculateFare,
    privateAccessUntil,
    canSeePrivateDetails
};
