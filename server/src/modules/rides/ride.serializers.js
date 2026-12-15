// Ride response shapes, built from explicit allowlists.
//
// PUBLIC (any signed-in student): route, times, capacity/occupancy, derived
// status, public notes, fare estimate and the organizer's DISPLAY NAME only.
// Never: member list, member ids, contact details, emails, pickup
// instructions, activity history.
//
// PRIVATE (current members, until arrival + 24h): the public view plus a
// `private` block with pickup instructions, members (toRideMember) and
// activity. toOwnAccount() is deliberately NOT used here: it includes email
// and is for a user's own account only.

const { toIstIso } = require("./ride.time");
const {
    memberUserId,
    isCurrentMember,
    organizerMember,
    deriveRideStatus,
    calculateFare,
    periodsOverlap,
    privateAccessUntil
} = require("./ride.domain");

const sameId = (a, b) => String(a) === String(b);
const iso = (date) => (date ? date.toISOString() : null);

function location(loc) {
    return { key: loc.key, name: loc.name, isCustom: loc.isCustom };
}

/** Display name of a populated user reference (or a placeholder if the account no longer exists). */
function displayNameOf(userRef) {
    return userRef && typeof userRef === "object" && "displayName" in userRef ? userRef.displayName : "Unknown student";
}

/**
 * @param ride Ride document; members.user populated with at least displayName.
 * @param ctx { viewerId, now, commitments } — commitments: the viewer's active rides
 *   ({ _id, departureTime, arrivalTime }) used for the schedule-conflict flag.
 */
function toPublicRide(ride, { viewerId, now, commitments = [] }) {
    const status = deriveRideStatus(ride, now);
    const viewerIsMember = isCurrentMember(ride, viewerId);
    const organizer = organizerMember(ride);
    const hasScheduleConflict =
        !viewerIsMember &&
        commitments.some(
            (c) => !sameId(c._id, ride._id) && periodsOverlap(c.departureTime, c.arrivalTime, ride.departureTime, ride.arrivalTime)
        );

    return {
        id: String(ride._id),
        origin: location(ride.origin),
        destination: location(ride.destination),
        departureTime: iso(ride.departureTime),
        departureTimeIst: toIstIso(ride.departureTime),
        arrivalTime: iso(ride.arrivalTime),
        arrivalTimeIst: toIstIso(ride.arrivalTime),
        durationMinutes: ride.durationMinutes,
        capacity: ride.capacity,
        occupancy: ride.members.length,
        seatsLeft: Math.max(0, ride.capacity - ride.members.length),
        status,
        notes: ride.notes ?? null,
        organizer: organizer ? { displayName: displayNameOf(organizer.user) } : null,
        fare: calculateFare(ride, { status, viewerIsMember }),
        cancelledAt: ride.status === "cancelled" ? iso(ride.cancellation?.at) : null,
        viewer: {
            isMember: viewerIsMember,
            isOrganizer: Boolean(organizer && sameId(memberUserId(organizer), viewerId)),
            hasScheduleConflict
        },
        createdAt: iso(ride.createdAt)
    };
}

/** A member as other members see them. Narrower than toOwnAccount: no email. */
function toRideMember(member, organizerId) {
    const user = member.user && typeof member.user === "object" && "displayName" in member.user ? member.user : null;
    const id = String(memberUserId(member));
    const result = {
        id,
        displayName: user ? user.displayName : "Unknown student",
        joinedAt: iso(member.joinedAt),
        joinedAtIst: toIstIso(member.joinedAt),
        isOrganizer: id === String(organizerId)
    };
    if (user?.contact) result.contact = user.contact;
    return result;
}

function toActivityEntry(entry) {
    const result = {
        type: entry.type,
        at: iso(entry.at),
        atIst: toIstIso(entry.at),
        user: { displayName: displayNameOf(entry.user) }
    };
    if (entry.reason) result.reason = entry.reason;
    if (entry.isLate !== undefined) result.isLate = entry.isLate;
    return result;
}

/**
 * Public view + private block. Callers must check canSeePrivateDetails first;
 * the ride must have pickupInstructions selected and members.user /
 * activity.user populated with displayName (and contact for members).
 */
function toPrivateRideDetails(ride, ctx) {
    const organizer = organizerMember(ride);
    const organizerId = organizer ? memberUserId(organizer) : null;
    const accessUntil = privateAccessUntil(ride);

    return {
        ...toPublicRide(ride, ctx),
        private: {
            pickupInstructions: ride.pickupInstructions,
            members: ride.members.map((member) => toRideMember(member, organizerId)),
            activity: ride.activity.map(toActivityEntry),
            cancellationReason: ride.cancellation?.reason ?? null,
            accessUntil: iso(accessUntil),
            accessUntilIst: toIstIso(accessUntil)
        }
    };
}

module.exports = { toPublicRide, toPrivateRideDetails, toRideMember };
