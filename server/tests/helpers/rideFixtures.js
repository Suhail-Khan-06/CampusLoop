// Helpers for ride integration tests.
const assert = require("node:assert/strict");
const request = require("supertest");
const { Ride } = require("../../src/modules/rides/ride.model");
const { toIstIso } = require("../../src/modules/rides/ride.time");
const { getSessionToken, sessionCookieHeader } = require("./testApp");
const { registerVerified } = require("./verifiedRegistration");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A whole-minute instant `ms` from now, so IST strings compare exactly. */
function inFuture(ms) {
    return new Date(Math.ceil((Date.now() + ms) / MINUTE) * MINUTE);
}

let counter = 0;

/**
 * Registers a student through the real email-verification flow (fake mailer)
 * and returns { id, cookie, displayName, email }.
 */
async function registerStudent(app, overrides = {}) {
    counter += 1;
    const body = {
        displayName: `Student ${counter}`,
        email: `student${counter}-${Date.now()}@iiitkottayam.ac.in`,
        password: "correct horse battery",
        ...overrides
    };
    const res = await registerVerified(app, body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return {
        id: res.body.user.id,
        cookie: sessionCookieHeader(getSessionToken(res)),
        displayName: body.displayName,
        email: res.body.user.email
    };
}

function rideBody(departure, overrides = {}) {
    return {
        origin: "IIIT Kottayam",
        destination: "Kottayam Railway Station",
        departureTime: toIstIso(departure),
        durationMinutes: 60,
        capacity: 4,
        pickupInstructions: "Meet at the main gate near the security cabin.",
        ...overrides
    };
}

function createRideViaApi(app, student, departure, overrides = {}) {
    return request(app).post("/api/rides").set("Cookie", student.cookie).send(rideBody(departure, overrides));
}

/**
 * Inserts a ride directly (bypassing the API), for states the API cannot
 * create, such as rides in the past or cancelled rides.
 */
async function insertRide({
    memberIds,
    departure,
    durationMinutes = 60,
    capacity = 4,
    status = "active",
    estimatedFare,
    origin = { key: "iiit-kottayam", name: "IIIT Kottayam", isCustom: false },
    destination = { key: "kottayam-railway-station", name: "Kottayam Railway Station", isCustom: false }
}) {
    const createdBy = memberIds[0] ?? "64b7f0c2a1b2c3d4e5f60718";
    return Ride.create({
        origin,
        destination,
        departureTime: departure,
        durationMinutes,
        arrivalTime: new Date(departure.getTime() + durationMinutes * MINUTE),
        capacity,
        members: memberIds.map((id, i) => ({ user: id, joinedAt: new Date(Date.now() - (memberIds.length - i) * MINUTE) })),
        createdBy,
        pickupInstructions: "Secret pickup spot behind the library.",
        estimatedFare,
        status,
        cancellation: status === "cancelled" ? { at: new Date(), by: createdBy, reason: "Test cancellation" } : undefined,
        activity: [{ type: "created", user: createdBy, at: new Date() }]
    });
}

const JOIN_BODY = Object.freeze({ acknowledgeCoordinationOnly: true });

function joinViaApi(app, student, rideId, body = JOIN_BODY) {
    return request(app).post(`/api/rides/${rideId}/join`).set("Cookie", student.cookie).send(body);
}

function leaveViaApi(app, student, rideId, body = { reason: "Plans changed." }) {
    return request(app).post(`/api/rides/${rideId}/leave`).set("Cookie", student.cookie).send(body);
}

function getRideViaApi(app, student, rideId) {
    return request(app).get(`/api/rides/${rideId}`).set("Cookie", student.cookie);
}

/**
 * Checks the stored ride against the invariants that must hold after ANY
 * interleaving of concurrent requests. Returns the stored (lean) ride.
 */
async function assertRideInvariants(rideId) {
    const ride = await Ride.findById(rideId).select("+pickupInstructions");
    assert.ok(ride, "ride must still exist (no hard deletion)");
    const ids = ride.members.map((m) => String(m.user));
    assert.equal(new Set(ids).size, ids.length, "no duplicate members");
    assert.ok(ids.length <= ride.capacity, "occupancy never exceeds capacity");
    if (ride.status === "active") {
        assert.ok(ids.length >= 1, "an active ride always has at least one member");
    } else {
        assert.equal(ride.status, "cancelled");
        assert.equal(ids.length, 0, "a cancelled ride has no members");
        assert.ok(ride.cancellation?.at, "a cancelled ride records when it was cancelled");
    }
    await ride.validate(); // the model's own invariant hook agrees
    return ride.toObject();
}

/** A student's active rides never overlap in time. */
async function assertNoOverlappingCommitments(userId) {
    const rides = await Ride.find({ "members.user": userId, status: "active" }).lean();
    for (let i = 0; i < rides.length; i += 1) {
        for (let j = i + 1; j < rides.length; j += 1) {
            const a = rides[i];
            const b = rides[j];
            const overlap = a.departureTime < b.arrivalTime && a.arrivalTime > b.departureTime;
            assert.ok(!overlap, `rides ${a._id} and ${b._id} overlap for user ${userId}`);
        }
    }
    return rides;
}

module.exports = {
    MINUTE,
    HOUR,
    DAY,
    JOIN_BODY,
    inFuture,
    registerStudent,
    rideBody,
    createRideViaApi,
    insertRide,
    joinViaApi,
    leaveViaApi,
    getRideViaApi,
    assertRideInvariants,
    assertNoOverlappingCommitments
};
