// Helpers for ride integration tests.
const assert = require("node:assert/strict");
const request = require("supertest");
const { Ride } = require("../../src/modules/rides/ride.model");
const { toIstIso } = require("../../src/modules/rides/ride.time");
const { getSessionToken, sessionCookieHeader } = require("./testApp");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A whole-minute instant `ms` from now, so IST strings compare exactly. */
function inFuture(ms) {
    return new Date(Math.ceil((Date.now() + ms) / MINUTE) * MINUTE);
}

let counter = 0;

/** Registers a student and returns { id, cookie, displayName, email }. */
async function registerStudent(app, overrides = {}) {
    counter += 1;
    const body = {
        displayName: `Student ${counter}`,
        email: `student${counter}-${Date.now()}@example.com`,
        password: "correct horse battery",
        ...overrides
    };
    const res = await request(app).post("/api/auth/register").send(body);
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

module.exports = { MINUTE, HOUR, DAY, inFuture, registerStudent, rideBody, createRideViaApi, insertRide };
