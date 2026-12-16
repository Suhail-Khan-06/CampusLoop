// GET /api/me/rides against the isolated in-memory replica set.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { startTestDatabase } = require("../helpers/testDb");
const { createTestApp } = require("../helpers/testApp");
const {
    MINUTE,
    HOUR,
    DAY,
    inFuture,
    registerStudent,
    createRideViaApi,
    insertRide,
    joinViaApi,
    leaveViaApi
} = require("../helpers/rideFixtures");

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

function myRides(student, query = {}) {
    return request(app).get("/api/me/rides").query(query).set("Cookie", student.cookie);
}

const ago = (ms) => new Date(Date.now() - ms);
const ids = (res) => res.body.rides.map((r) => r.id);

describe("GET /api/me/rides", () => {
    let me;
    let other;

    beforeEach(async () => {
        me = await registerStudent(app, { contact: "My phone 98470 33333" });
        other = await registerStudent(app, { contact: "Other phone 98470 44444" });
    });

    test("requires authentication", async () => {
        const res = await request(app).get("/api/me/rides");
        assert.equal(res.status, 401);
    });

    test("upcoming: future departures I belong to, soonest first (default view)", async () => {
        const later = (await createRideViaApi(app, me, inFuture(3 * DAY))).body.ride.id;
        const sooner = (await createRideViaApi(app, me, inFuture(1 * DAY))).body.ride.id;
        const joined = (await createRideViaApi(app, other, inFuture(2 * DAY))).body.ride.id;
        await joinViaApi(app, me, joined);
        await createRideViaApi(app, other, inFuture(4 * DAY)); // not mine
        await insertRide({ memberIds: [me.id], departure: ago(2 * HOUR) }); // past

        const res = await myRides(me);
        assert.equal(res.status, 200);
        assert.equal(res.body.view, "upcoming");
        assert.deepEqual(ids(res), [sooner, joined, later]);
        assert.ok(res.body.rides.every((r) => r.viewer.isMember));
        assert.deepEqual(ids(await myRides(me, { view: "upcoming" })), [sooner, joined, later]);
    });

    test("past: departures at or before now, most recent first; never marked completed", async () => {
        const older = await insertRide({ memberIds: [me.id], departure: ago(3 * DAY) });
        const recent = await insertRide({ memberIds: [other.id, me.id], departure: ago(30 * MINUTE), durationMinutes: 120 });
        await insertRide({ memberIds: [other.id], departure: ago(1 * DAY) }); // not mine
        await createRideViaApi(app, me, inFuture(1 * DAY)); // upcoming

        const res = await myRides(me, { view: "past" });
        assert.equal(res.status, 200);
        assert.equal(res.body.view, "past");
        assert.deepEqual(ids(res), [recent.id, older.id]);
        for (const ride of res.body.rides) {
            assert.equal(ride.status, "departed");
            assert.notEqual(ride.status, "completed");
        }
    });

    test("only current memberships: rides I left and cancelled rides do not appear", async () => {
        const left = (await createRideViaApi(app, other, inFuture(1 * DAY))).body.ride.id;
        await joinViaApi(app, me, left);
        await leaveViaApi(app, me, left);

        const cancelled = (await createRideViaApi(app, me, inFuture(2 * DAY))).body.ride.id;
        await leaveViaApi(app, me, cancelled); // final member → cancelled

        const kept = (await createRideViaApi(app, me, inFuture(3 * DAY))).body.ride.id;

        assert.deepEqual(ids(await myRides(me)), [kept]);
        assert.deepEqual(ids(await myRides(other)), [left]);
    });

    test("privacy per ride: private block only while access lasts; never other students' private data", async () => {
        const upcoming = (await createRideViaApi(app, other, inFuture(1 * DAY), { estimatedFare: 200 })).body.ride.id;
        await joinViaApi(app, me, upcoming);
        const recentPast = await insertRide({ memberIds: [me.id], departure: ago(2 * HOUR), durationMinutes: 60 }); // arrived 1h ago
        const oldPast = await insertRide({ memberIds: [me.id], departure: ago(3 * DAY), durationMinutes: 60 }); // access expired

        const up = await myRides(me);
        const [ride] = up.body.rides;
        assert.ok(ride.private, "a current member sees private details");
        assert.equal(ride.private.pickupInstructions, "Meet at the main gate near the security cabin.");
        assert.deepEqual(
            ride.private.members.map((m) => m.contact),
            ["Other phone 98470 44444", "My phone 98470 33333"]
        );
        assert.deepEqual(ride.fare, { estimatedTotal: 200, perPerson: 100, perPersonIfYouJoin: null });
        assert.ok(!JSON.stringify(up.body).includes("@iiitkottayam.ac.in"), "no email addresses");

        const past = await myRides(me, { view: "past" });
        const byId = Object.fromEntries(past.body.rides.map((r) => [r.id, r]));
        assert.ok(byId[recentPast.id].private, "within arrival + 24h");
        assert.equal(byId[oldPast.id].private, undefined, "after arrival + 24h");
        assert.equal(byId[oldPast.id].viewer.isMember, true);

        // A student who is not a member sees none of these rides here.
        const stranger = await registerStudent(app);
        assert.deepEqual((await myRides(stranger)).body.rides, []);
        assert.deepEqual((await myRides(stranger, { view: "past" })).body.rides, []);
    });

    test("invalid views and unknown parameters → 400", async () => {
        for (const query of [{ view: "completed" }, { view: "" }, { status: "active" }]) {
            const res = await myRides(me, query);
            assert.equal(res.status, 400, JSON.stringify(query));
            assert.equal(res.body.error.code, "VALIDATION_ERROR");
        }
    });
});
