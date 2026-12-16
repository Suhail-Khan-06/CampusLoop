const mongoose = require("mongoose");
const HttpError = require("../../utils/HttpError");
const { User } = require("../users/user.model");
const { Ride } = require("./ride.model");
const {
    validateCreateRideInput,
    validateJoinInput,
    validateWithdrawalInput
} = require("./ride.validation");
const { checkDepartureWindow, canSeePrivateDetails, isCurrentMember, classifyWithdrawal } = require("./ride.domain");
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

/**
 * Serializes ONE ride document for a viewer. The private-access decision is
 * made on exactly the document that is then serialized — never on one read
 * followed by a second read — so a membership change between two database
 * reads cannot leak private details. The document must have been loaded with
 * +pickupInstructions. Populating only adds user names/contacts; it never
 * changes which members the ride has.
 *
 * This protects every request made after a withdrawal has been written. It
 * cannot recall information already returned, or a response already in flight.
 */
async function presentRide(ride, viewerId, now, commitments) {
    const ctx = { viewerId, now, commitments: commitments ?? (await findActiveCommitments(viewerId, now)) };

    if (canSeePrivateDetails(ride, viewerId, now)) {
        await ride.populate([
            { path: "members.user", select: PRIVATE_MEMBER_FIELDS },
            { path: "activity.user", select: "displayName" }
        ]);
        return { ride: toPrivateRideDetails(ride, ctx), privateAccess: true };
    }

    await ride.populate("members.user", PUBLIC_MEMBER_FIELDS);
    return { ride: toPublicRide(ride, ctx), privateAccess: false };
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

    const ride = await Ride.findById(rideId).select("+pickupInstructions");
    const presented = await presentRide(ride, userId, new Date(), []);
    return { ride: presented.ride, warnings };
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
 * One ride, as this viewer may see it. A single read; access is decided and
 * the response built from that same state (see presentRide).
 */
async function getRideForViewer(viewerId, rideId) {
    const ride = await Ride.findById(rideId).select("+pickupInstructions");
    if (!ride) {
        throw new HttpError(404, "RIDE_NOT_FOUND", "Ride not found.");
    }
    return presentRide(ride, viewerId, new Date());
}

/**
 * Direct join (no organizer approval), in a MongoDB transaction. The callback
 * is retried as a whole on transient errors (write conflicts), and everything
 * time- or state-dependent is recomputed inside it on every attempt:
 *   1. bump the user's scheduleVersion FIRST: concurrent create/join requests
 *      by the same user all write this document, so they serialise — the loser
 *      retries after the winner commits and then sees the winner's ride;
 *   2. read the ride and explain why it cannot be joined (clear error codes);
 *   3. reject overlap with any active commitment, including departed rides
 *      that have not yet arrived;
 *   4. refresh the time and apply ONE conditional update whose filter repeats
 *      every guard (active, departure > $$NOW, not already a member, a seat
 *      left). Guards live in the filter because document validators do not
 *      run on update operators. $push appends, so member order (and hence the
 *      organizer, members[0]) is preserved.
 * Any error aborts the transaction: nothing (not even scheduleVersion) changes.
 */
async function joinRide(userId, rideId, input) {
    validateJoinInput(input);
    let joined;

    await mongoose.connection.transaction(async (session) => {
        joined = null;

        const user = await User.findByIdAndUpdate(userId, { $inc: { scheduleVersion: 1 } }, { session });
        if (!user) {
            throw new HttpError(401, "UNAUTHENTICATED", "Session is invalid or has expired.");
        }

        const ride = await Ride.findById(rideId).session(session);
        const checkedAt = new Date();
        if (!ride) throw new HttpError(404, "RIDE_NOT_FOUND", "Ride not found.");
        if (ride.status === "cancelled") throw new HttpError(409, "RIDE_CANCELLED", "This ride has been cancelled.");
        if (ride.departureTime <= checkedAt) throw new HttpError(409, "RIDE_DEPARTED", "This ride has already departed.");
        if (isCurrentMember(ride, userId)) throw new HttpError(409, "ALREADY_MEMBER", "You are already a member of this ride.");
        if (ride.members.length >= ride.capacity) throw new HttpError(409, "RIDE_FULL", "This ride is full.");

        const conflict = await Ride.findOne(
            {
                _id: { $ne: ride._id },
                "members.user": userId,
                status: "active",
                departureTime: { $lt: ride.arrivalTime },
                arrivalTime: { $gt: ride.departureTime }
            },
            { _id: 1 }
        ).session(session);
        if (conflict) {
            throw new HttpError(409, "SCHEDULE_CONFLICT", "This ride overlaps with another ride you are part of.", {
                conflictingRideId: String(conflict._id)
            });
        }

        const now = new Date(); // refreshed immediately before the write
        joined = await Ride.findOneAndUpdate(
            {
                _id: ride._id,
                status: "active",
                "members.user": { $ne: userId },
                $expr: {
                    $and: [{ $gt: ["$departureTime", "$$NOW"] }, { $lt: [{ $size: "$members" }, "$capacity"] }]
                }
            },
            {
                $push: {
                    members: { user: userId, joinedAt: now },
                    activity: { type: "joined", user: userId, at: now }
                }
            },
            { session, returnDocument: "after" }
        ).select("+pickupInstructions");

        if (!joined) {
            throw new HttpError(409, "RIDE_UNAVAILABLE", "This ride can no longer be joined.");
        }
    });

    // Serialize the committed state returned by the conditional update itself.
    return presentRide(joined, userId, new Date());
}

/**
 * Builds the single-document update pipeline for a withdrawal. MongoDB applies
 * it atomically to the CURRENT document, and $$NOW is one fixed server time
 * for the whole statement, so the "not departed" guard (in the filter), the
 * late flag and every timestamp agree with each other and with the moment of
 * the write. The user-supplied reason is wrapped in $literal so a value such
 * as "$members" is stored as text, never evaluated as a field path.
 */
function withdrawalPipeline(uid, reason) {
    const text = { $literal: reason };
    return [
        {
            $set: {
                _wasOrganizer: { $eq: [{ $arrayElemAt: ["$members.user", 0] }, uid] },
                _isLate: { $lte: [{ $subtract: ["$departureTime", "$$NOW"] }, C.LATE_WITHDRAWAL_WINDOW_MS] },
                members: { $filter: { input: "$members", as: "m", cond: { $ne: ["$$m.user", uid] } } }
            }
        },
        { $set: { _nowEmpty: { $eq: [{ $size: "$members" }, 0] } } },
        {
            $set: {
                activity: {
                    $concatArrays: [
                        "$activity",
                        [{ type: "withdrew", user: uid, at: "$$NOW", reason: text, isLate: "$_isLate" }],
                        {
                            $cond: [
                                { $and: ["$_wasOrganizer", { $not: ["$_nowEmpty"] }] },
                                [{ type: "promoted", user: { $arrayElemAt: ["$members.user", 0] }, at: "$$NOW" }],
                                []
                            ]
                        },
                        { $cond: ["$_nowEmpty", [{ type: "cancelled", user: uid, at: "$$NOW", reason: text }], []] }
                    ]
                },
                // Status and membership are decided by the same expression, so an
                // active ride with zero members (or a cancelled ride with members)
                // cannot be written.
                status: { $cond: ["$_nowEmpty", "cancelled", "$status"] },
                cancellation: { $cond: ["$_nowEmpty", { at: "$$NOW", by: uid, reason: text }, "$$REMOVE"] },
                updatedAt: "$$NOW"
            }
        },
        { $unset: ["_wasOrganizer", "_isLate", "_nowEmpty"] }
    ];
}

/**
 * Withdrawal, as ONE atomic single-document update (no transaction needed:
 * only the ride document changes). Removing the member, promoting the next
 * organizer (members[0] after removal = earliest remaining member), and
 * cancelling the ride when it becomes empty all happen in the same write, so
 * no concurrent request can observe or create an in-between state. A
 * concurrent join transaction touching this ride gets a write conflict and
 * retries against the new state.
 */
async function leaveRide(userId, rideId, input) {
    const { reason } = validateWithdrawalInput(input);
    const uid = new mongoose.Types.ObjectId(String(userId));
    const _id = new mongoose.Types.ObjectId(String(rideId));

    const result = await Ride.collection.findOneAndUpdate(
        { _id, status: "active", "members.user": uid, $expr: { $gt: ["$departureTime", "$$NOW"] } },
        withdrawalPipeline(uid, reason),
        { returnDocument: "after" }
    );
    const raw = result && Object.hasOwn(result, "lastErrorObject") ? result.value : result;

    if (!raw) {
        // The update did not apply: explain why from the current state.
        const ride = await Ride.findById(_id);
        if (!ride) throw new HttpError(404, "RIDE_NOT_FOUND", "Ride not found.");
        if (ride.status === "cancelled") throw new HttpError(409, "RIDE_CANCELLED", "This ride has been cancelled.");
        if (!isCurrentMember(ride, uid)) throw new HttpError(403, "NOT_A_MEMBER", "You are not a member of this ride.");
        if (classifyWithdrawal(ride.departureTime, new Date()) === "too_late") {
            throw new HttpError(409, "RIDE_DEPARTED", "You cannot withdraw at or after departure.");
        }
        throw new HttpError(409, "WITHDRAWAL_CONFLICT", "The ride changed while withdrawing. Please try again.");
    }

    const ride = Ride.hydrate(raw);
    const entry = [...ride.activity].reverse().find((a) => a.type === "withdrew" && String(a.user) === String(uid));
    const presented = await presentRide(ride, uid, new Date());
    return { ...presented, withdrawal: { isLate: Boolean(entry?.isLate) } };
}

/**
 * My Rides: rides the student CURRENTLY belongs to. "upcoming" = departure in
 * the future (soonest first); "past" = departure at or before now (most recent
 * first). Cancelled rides have no members, so they never appear. Status stays
 * the derived one; a ride is never claimed "completed".
 */
async function listMyRides(userId, view) {
    const now = new Date();
    const upcoming = view !== "past";
    const direction = upcoming ? 1 : -1;
    const [rides, commitments] = await Promise.all([
        Ride.find({ "members.user": userId, departureTime: upcoming ? { $gt: now } : { $lte: now } })
            .select("+pickupInstructions")
            .sort({ departureTime: direction, _id: direction })
            .limit(C.MY_RIDES_LIMIT),
        findActiveCommitments(userId, now)
    ]);
    const presented = await Promise.all(rides.map((ride) => presentRide(ride, userId, now, commitments)));
    return { view: upcoming ? "upcoming" : "past", rides: presented.map((p) => p.ride) };
}

module.exports = { createRide, searchRides, browseRides, getRideForViewer, joinRide, leaveRide, listMyRides };
