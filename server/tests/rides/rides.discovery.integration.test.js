// GET /api/rides (search + browse) and GET /api/rides/:id with privacy rules,
// against the isolated in-memory replica set.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { startTestDatabase } = require("../helpers/testDb");
const { createTestApp } = require("../helpers/testApp");
const { MINUTE, HOUR, DAY, inFuture, registerStudent, createRideViaApi, insertRide } = require("../helpers/rideFixtures");
const { toIstIso } = require("../../src/modules/rides/ride.time");

let db;
let app;

before(async () => {
    db = await startTestDatabase();
    app = createTestApp();
});

after(async () => {
    await db?.stop();
});

beforeEach(async () => {
    await db.clear();
});

function search(student, { preferred, flexibility, origin = "IIIT Kottayam", destination = "Kottayam Railway Station" }) {
    const query = { origin, destination, preferredTime: toIstIso(preferred) };
    if (flexibility !== undefined) query.flexibility = String(flexibility);
    return request(app).get("/api/rides").query(query).set("Cookie", student.cookie);
}

const ids = (res) => res.body.rides.map((ride) => ride.id);

describe("search window", () => {
    let viewer;
    let rideId;
    let T;

    beforeEach(async () => {
        viewer = await registerStudent(app);
        const owner = await registerStudent(app);
        T = inFuture(2 * DAY);
        rideId = (await createRideViaApi(app, owner, T)).body.ride.id;
    });

    test("boundaries are inclusive: exactly ±flexibility matches", async () => {
        for (const preferred of [new Date(T.getTime() + 60 * MINUTE), new Date(T.getTime() - 60 * MINUTE)]) {
            const res = await search(viewer, { preferred }); // default flexibility 60
            assert.equal(res.status, 200);
            assert.deepEqual(ids(res), [rideId]);
        }
    });

    test("one minute outside the window does not match", async () => {
        for (const preferred of [new Date(T.getTime() + 61 * MINUTE), new Date(T.getTime() - 61 * MINUTE)]) {
            assert.deepEqual(ids(await search(viewer, { preferred })), []);
        }
    });

    test("wider flexibility widens the window", async () => {
        const preferred = new Date(T.getTime() + 2 * HOUR);
        assert.deepEqual(ids(await search(viewer, { preferred, flexibility: 60 })), []);
        assert.deepEqual(ids(await search(viewer, { preferred, flexibility: 120 })), [rideId]);
        assert.equal((await search(viewer, { preferred, flexibility: 240 })).body.criteria.flexibilityMinutes, 240);
    });

    test("matches the normalised route only (aliases count, other routes do not)", async () => {
        const viaAlias = await search(viewer, { preferred: T, origin: "iiitk", destination: "  KOTTAYAM station " });
        assert.deepEqual(ids(viaAlias), [rideId]);
        assert.deepEqual(ids(await search(viewer, { preferred: T, destination: "Kottayam Town" })), []);
        assert.deepEqual(ids(await search(viewer, { preferred: T, origin: "Kottayam Railway Station", destination: "IIIT Kottayam" })), []);
    });

    test("an unencoded '+' in the offset still works", async () => {
        const raw = `/api/rides?origin=iiitk&destination=kottayam%20station&preferredTime=${toIstIso(T)}`; // '+' decodes as space
        const res = await request(app).get(raw).set("Cookie", viewer.cookie);
        assert.equal(res.status, 200);
        assert.deepEqual(ids(res), [rideId]);
    });
});

describe("search sorting and exclusions", () => {
    test("sorted by closeness, then earlier departure, then id", async () => {
        const viewer = await registerStudent(app);
        const P = inFuture(3 * DAY);
        const offsets = [30, -30, 10, -10, 50, 50]; // the two +50 rides tie on time, ordered by id
        const created = [];
        for (const minutes of offsets) {
            const owner = await registerStudent(app);
            const res = await createRideViaApi(app, owner, new Date(P.getTime() + minutes * MINUTE), { durationMinutes: 15 });
            created.push({ minutes, id: res.body.ride.id });
        }

        const res = await search(viewer, { preferred: P });
        const tied = created.filter((c) => c.minutes === 50).map((c) => c.id).sort();
        const byMinutes = (m) => created.find((c) => c.minutes === m).id;
        assert.deepEqual(ids(res), [byMinutes(-10), byMinutes(10), byMinutes(-30), byMinutes(30), ...tied]);
    });

    test("cancelled, departed and full rides are excluded from search", async () => {
        const viewer = await registerStudent(app);
        const a = await registerStudent(app);
        const b = await registerStudent(app);
        const now = new Date();

        const departed = await insertRide({ memberIds: [a.id], departure: new Date(now.getTime() - 10 * MINUTE) });
        const cancelled = await insertRide({ memberIds: [], departure: inFuture(20 * MINUTE), status: "cancelled" });
        const full = await insertRide({ memberIds: [a.id, b.id], departure: inFuture(25 * MINUTE), capacity: 2, durationMinutes: 15 });
        const open = await insertRide({ memberIds: [b.id], departure: inFuture(4 * HOUR), capacity: 3 });

        const res = await search(viewer, { preferred: new Date(now.getTime() + HOUR), flexibility: 240 });

        assert.equal(res.status, 200);
        assert.deepEqual(ids(res), [String(open._id)]);
        for (const excluded of [departed, cancelled, full]) {
            assert.equal(ids(res).includes(String(excluded._id)), false);
        }
    });

    test("invalid search parameters return 400", async () => {
        const viewer = await registerStudent(app);
        const get = (query) => request(app).get("/api/rides").query(query).set("Cookie", viewer.cookie);
        const base = { origin: "IIIT Kottayam", destination: "Pala", preferredTime: toIstIso(inFuture(DAY)) };

        assert.equal((await get({ ...base, flexibility: "45" })).status, 400);
        assert.equal((await get({ ...base, preferredTime: "2026-12-20T09:30:00" })).status, 400);
        assert.equal((await get({ ...base, origin: "Pala", destination: "Kochi" })).status, 400);
        assert.equal((await get({ origin: "IIIT Kottayam" })).status, 400);
        assert.equal((await get({ ...base, status: "cancelled" })).status, 400);
    });
});

describe("membership and schedule-conflict flags", () => {
    test("search results flag your own rides and rides that clash with your schedule", async () => {
        const asha = await registerStudent(app);
        const bob = await registerStudent(app);
        const T = inFuture(2 * DAY);

        const ashaRide = (await createRideViaApi(app, asha, T)).body.ride.id;
        // Bob's ride overlaps Asha's ride in time (different route, so they can both exist).
        await createRideViaApi(app, bob, new Date(T.getTime() + 30 * MINUTE), { destination: "Pala" });
        const bobSameRoute = (await createRideViaApi(app, bob, new Date(T.getTime() + 3 * HOUR))).body.ride.id;

        const asSeenByBob = await search(bob, { preferred: T, flexibility: 240 });
        const ashaRideForBob = asSeenByBob.body.rides.find((r) => r.id === ashaRide);
        assert.deepEqual(ashaRideForBob.viewer, { isMember: false, isOrganizer: false, hasScheduleConflict: true });
        const ownForBob = asSeenByBob.body.rides.find((r) => r.id === bobSameRoute);
        assert.deepEqual(ownForBob.viewer, { isMember: true, isOrganizer: true, hasScheduleConflict: false });

        const asSeenByAsha = await search(asha, { preferred: T, flexibility: 240 });
        assert.equal(asSeenByAsha.body.rides.find((r) => r.id === bobSameRoute).viewer.hasScheduleConflict, false);
    });
});

describe("browse", () => {
    test("shows active rides in the next 7 days, including full ones, sorted by departure", async () => {
        const viewer = await registerStudent(app);
        const a = await registerStudent(app);
        const b = await registerStudent(app);

        const later = await insertRide({ memberIds: [a.id], departure: inFuture(6 * DAY) });
        const full = await insertRide({ memberIds: [a.id, b.id], departure: inFuture(DAY), capacity: 2 });
        const tooFar = await insertRide({ memberIds: [b.id], departure: inFuture(8 * DAY) });
        const cancelled = await insertRide({ memberIds: [], departure: inFuture(2 * DAY), status: "cancelled" });
        const departed = await insertRide({ memberIds: [b.id], departure: new Date(Date.now() - 5 * MINUTE) });

        const res = await request(app).get("/api/rides").set("Cookie", viewer.cookie);

        assert.equal(res.status, 200);
        assert.equal(res.body.mode, "browse");
        assert.deepEqual(ids(res), [String(full._id), String(later._id)]);
        assert.equal(res.body.rides[0].status, "full");
        assert.equal(res.body.rides[0].seatsLeft, 0);
        for (const hidden of [tooFar, cancelled, departed]) assert.equal(ids(res).includes(String(hidden._id)), false);
    });

    test("requires authentication", async () => {
        assert.equal((await request(app).get("/api/rides")).status, 401);
    });
});

describe("GET /api/rides/:id privacy", () => {
    let asha;
    let bob;
    let rideId;

    beforeEach(async () => {
        asha = await registerStudent(app, { displayName: "Asha Nair", contact: "98765 43210" });
        bob = await registerStudent(app, { displayName: "Bob Thomas" });
        const res = await createRideViaApi(app, asha, inFuture(2 * DAY), {
            pickupInstructions: "Wait beside the canteen entrance.",
            estimatedFare: 1000
        });
        rideId = res.body.ride.id;
    });

    const getRide = (student, id = rideId) => request(app).get(`/api/rides/${id}`).set("Cookie", student.cookie);

    test("non-members see public data and the organizer's display name only", async () => {
        const res = await getRide(bob);

        assert.equal(res.status, 200);
        assert.equal(res.body.privateAccess, false);
        assert.equal("private" in res.body.ride, false);
        assert.deepEqual(res.body.ride.organizer, { displayName: "Asha Nair" });
        assert.deepEqual(res.body.ride.fare, { estimatedTotal: 1000, perPerson: 1000, perPersonIfYouJoin: 500 });

        // Check the raw JSON, not just known keys.
        for (const secret of ["canteen", "pickupInstructions", "98765", "contact", "@iiitkottayam.ac.in", "members", "activity", asha.id]) {
            assert.equal(res.text.includes(secret), false, `public response leaked ${secret}`);
        }
    });

    test("current members see private details: pickup, members with contact, activity", async () => {
        const res = await getRide(asha);

        assert.equal(res.status, 200);
        assert.equal(res.body.privateAccess, true);
        const priv = res.body.ride.private;
        assert.equal(priv.pickupInstructions, "Wait beside the canteen entrance.");
        assert.deepEqual(Object.keys(priv.members[0]).sort(), ["contact", "displayName", "id", "isOrganizer", "joinedAt", "joinedAtIst"]);
        assert.equal(priv.members[0].contact, "98765 43210");
        assert.equal(priv.activity[0].type, "created");
        assert.equal(priv.activity[0].user.displayName, "Asha Nair");
        assert.doesNotMatch(res.text, /@iiitkottayam\.ac\.in/, "member view never includes emails");
        assert.doesNotMatch(res.text, /passwordHash|scheduleVersion/);
        assert.equal(res.body.ride.fare.perPersonIfYouJoin, null);
    });

    test("members keep private access after departure until arrival + 24h, then lose it", async () => {
        const recent = await insertRide({ memberIds: [asha.id], departure: new Date(Date.now() - 2 * HOUR), durationMinutes: 60 });
        const old = await insertRide({ memberIds: [asha.id], departure: new Date(Date.now() - 30 * HOUR), durationMinutes: 60 });

        const recentRes = await getRide(asha, recent._id);
        assert.equal(recentRes.body.privateAccess, true);
        assert.equal(recentRes.body.ride.status, "departed");

        const oldRes = await getRide(asha, old._id);
        assert.equal(oldRes.body.privateAccess, false);
        assert.equal(oldRes.text.includes("Secret pickup spot"), false);
    });

    test("cancelled, empty rides stay viewable without a per-person fare", async () => {
        const cancelled = await insertRide({ memberIds: [], departure: inFuture(DAY), status: "cancelled", estimatedFare: 600 });
        const res = await getRide(bob, cancelled._id);

        assert.equal(res.status, 200);
        assert.equal(res.body.ride.status, "cancelled");
        assert.equal(res.body.ride.organizer, null);
        assert.equal(res.body.ride.occupancy, 0);
        assert.deepEqual(res.body.ride.fare, { estimatedTotal: 600, perPerson: null, perPersonIfYouJoin: null });
        assert.ok(res.body.ride.cancelledAt);
    });

    test("fare shares round up and include the would-be joiner", async () => {
        const a = await registerStudent(app);
        const b = await registerStudent(app);
        const shared = await insertRide({ memberIds: [asha.id, a.id, b.id], departure: inFuture(4 * DAY), capacity: 5, estimatedFare: 1000 });
        const res = await getRide(bob, shared._id);
        assert.deepEqual(res.body.ride.fare, { estimatedTotal: 1000, perPerson: 334, perPersonIfYouJoin: 250 });
    });

    test("malformed id → 400, unknown id → 404, no session → 401", async () => {
        const malformed = await getRide(bob, "not-an-id");
        assert.equal(malformed.status, 400);
        assert.equal(malformed.body.error.code, "VALIDATION_ERROR");

        const unknown = await getRide(bob, "64b7f0c2a1b2c3d4e5f60799");
        assert.equal(unknown.status, 404);
        assert.equal(unknown.body.error.code, "RIDE_NOT_FOUND");

        assert.equal((await request(app).get(`/api/rides/${rideId}`)).status, 401);
    });
});
