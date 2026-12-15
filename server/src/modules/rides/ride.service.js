const mongoose = require("mongoose");
const HttpError = require("../../utils/HttpError");
const { User } = require("../users/user.model");
const { Ride } = require("./ride.model");
const { validateCreateRideInput } = require("./ride.validation");
const { checkDepartureWindow, canSeePrivateDetails } = require("./ride.domain");
const { toPublicRide, toPrivateRideDetails } = require("./ride.serializers");
const C = require("./ride.constants");

const PUBLIC_MEMBER_FIELDS = "displayName"; // public views need the organizer's name only
const PRIVATE_MEMBER_FIELDS = "displayName contact";

/** The viewer's active commitments that have not yet arrived (for conflict flags). */
function findActiveCommitments(userId, now) {
    return Ride.find(
        { "members.user": userId, status: "active", arrivalTime: { $gt: now } },
        { departureTime: 1, arrivalTime: 1 }
    ).lean();
}

async function loadPrivateRide(rideId) {
    return Ride.findById(rideId)
        .select("+pickupInstructions")
        .populate("members.user", PRIVATE_MEMBER_FIELDS)
        .populate("activity.user", "displayName");
}

/**
 * Creates a ride with the creator as first member (organizer).
 *
 * Runs in a MongoDB transaction. Mongoose's connection.transaction() retries
 * the whole callback on transient errors (e.g. a write conflict when the same
 * user creates two rides at once), so everything that depends on time or
 * database state happens INSIDE the callback and is recomputed on each attempt:
 *   1. re-check the departure window against a fresh "now";
 *   2. bump the user's scheduleVersion FIRST — two concurrent transactions for
 *      the same user now write the same document, so one of them conflicts and
 *      retries after the other commits, and then sees its ride;
 *   3. look for overlapping active commitments (including departed rides that
 *      have not yet arrived): existing.departure < new.arrival AND
 *      existing.arrival > new.departure. Touching endpoints are allowed;
 *   4. insert the ride.
 * Every operation uses the same session. Any thrown error aborts the
 * transaction, so a failure never leaves a bumped scheduleVersion or a ride.
 */
async function createRide(userId, input) {
    const { value, warnings } = validateCreateRideInput(input, new Date());
    let rideId;

    await mongoose.connection.transaction(async (session) => {
        const now = new Date();
        const windowError = checkDepartureWindow(value.departureTime, now);
        if (windowError) {
            throw new HttpError(400, "VALIDATION_ERROR", "Invalid ride data.", { fields: { departureTime: windowError } });
        }

        const user = await User.findByIdAndUpdate(userId, { $inc: { scheduleVersion: 1 } }, { session, returnDocument: "after" });
        if (!user) {
            throw new HttpError(401, "UNAUTHENTICATED", "Session is invalid or has expired.");
        }

        const conflict = await Ride.findOne(
            {
                "members.user": userId,
                status: "active",
                departureTime: { $lt: value.arrivalTime },
                arrivalTime: { $gt: value.departureTime }
            },
            { _id: 1 }
        ).session(session);
        if (conflict) {
            throw new HttpError(409, "SCHEDULE_CONFLICT", "This ride overlaps with another ride you are part of.", {
                conflictingRideId: String(conflict._id)
            });
        }

        const [ride] = await Ride.create(
            [
                {
                    ...value,
                    members: [{ user: userId, joinedAt: now }],
                    createdBy: userId,
                    status: "active",
                    activity: [{ type: "created", user: userId, at: now }]
                }
            ],
            { session }
        );
        rideId = ride._id;
    });

    const now = new Date();
    const ride = await loadPrivateRide(rideId);
    return { ride: toPrivateRideDetails(ride, { viewerId: userId, now, commitments: [] }), warnings };
}

function sortByClosestDeparture(rides, preferredTime) {
    const preferred = preferredTime.getTime();
    return rides.sort((a, b) => {
        const diff = Math.abs(a.departureTime - preferred) - Math.abs(b.departureTime - preferred);
        if (diff !== 0) return diff;
        const earlier = a.departureTime - b.departureTime;
        if (earlier !== 0) return earlier;
        return String(a._id).localeCompare(String(b._id));
    });
}

/**
 * Search: same normalised route, departure within preferred ± flexibility
 * (inclusive), only rides that are still available (active, not departed,
 * not full). Sorted by closeness, then earlier departure, then id.
 */
async function searchRides(viewerId, criteria) {
    const now = new Date();
    const flexMs = criteria.flexibilityMinutes * C.MINUTE_MS;
    const from = new Date(criteria.preferredTime.getTime() - flexMs);
    const to = new Date(criteria.preferredTime.getTime() + flexMs);

    const [rides, commitments] = await Promise.all([
        Ride.find({
            "origin.key": criteria.origin.key,
            "destination.key": criteria.destination.key,
            status: "active",
            departureTime: { $gte: from, $lte: to, $gt: now },
            $expr: { $lt: [{ $size: "$members" }, "$capacity"] }
        }).populate("members.user", PUBLIC_MEMBER_FIELDS),
        findActiveCommitments(viewerId, now)
    ]);

    const ctx = { viewerId, now, commitments };
    return {
        mode: "search",
        criteria: {
            origin: criteria.origin,
            destination: criteria.destination,
            preferredTime: criteria.preferredTime.toISOString(),
            flexibilityMinutes: criteria.flexibilityMinutes,
            windowStart: from.toISOString(),
            windowEnd: to.toISOString()
        },
        rides: sortByClosestDeparture(rides, criteria.preferredTime)
            .slice(0, C.SEARCH_RESULT_LIMIT)
            .map((ride) => toPublicRide(ride, ctx))
    };
}

/** Browse: active rides departing in the next 7 days, including full ones. */
async function browseRides(viewerId) {
    const now = new Date();
    const until = new Date(now.getTime() + C.BROWSE_WINDOW_MS);

    const [rides, commitments] = await Promise.all([
        Ride.find({ status: "active", departureTime: { $gt: now, $lte: until } })
            .sort({ departureTime: 1, _id: 1 })
            .limit(C.BROWSE_RESULT_LIMIT)
            .populate("members.user", PUBLIC_MEMBER_FIELDS),
        findActiveCommitments(viewerId, now)
    ]);

    const ctx = { viewerId, now, commitments };
    return { mode: "browse", windowEnd: until.toISOString(), rides: rides.map((ride) => toPublicRide(ride, ctx)) };
}

/**
 * One ride, as this viewer may see it. Access is decided on an unpopulated
 * document first; private data (pickup instructions, contacts) is only loaded
 * when the viewer is allowed to see it.
 */
async function getRideForViewer(viewerId, rideId) {
    const now = new Date();
    const ride = await Ride.findById(rideId);
    if (!ride) {
        throw new HttpError(404, "RIDE_NOT_FOUND", "Ride not found.");
    }

    const commitments = await findActiveCommitments(viewerId, now);
    const ctx = { viewerId, now, commitments };

    if (canSeePrivateDetails(ride, viewerId, now)) {
        return { ride: toPrivateRideDetails(await loadPrivateRide(rideId), ctx), privateAccess: true };
    }

    await ride.populate("members.user", PUBLIC_MEMBER_FIELDS);
    return { ride: toPublicRide(ride, ctx), privateAccess: false };
}

module.exports = { createRide, searchRides, browseRides, getRideForViewer };
