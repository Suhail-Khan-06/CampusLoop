// POST /api/rides/:id/leave, plus privacy after withdrawal, against the
// isolated in-memory replica set.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const mongoose = require("mongoose");

const { startTestDatabase } = require("../helpers/testDb");
const { createTestApp } = require("../helpers/testApp");
const {
    MINUTE,
    DAY,
    inFuture,
    registerStudent,
    createRideViaApi,
    insertRide,
    joinViaApi,
    leaveViaApi,
    getRideViaApi,
    assertRideInvariants
} = require("../helpers/rideFixtures");
const { Ride } = require("../../src/modules/rides/ride.model");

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

const storedRide = (id) => Ride.findById(id).lean();
const memberIds = (ride) => ride.members.map((m) => String(m.user));

describe("withdrawing from a ride", () => {
    let organizer;
    let member;
    let rideId;

    beforeEach(async () => {
        organizer = await registerStudent(app, { contact: "Organizer phone 98470 11111" });
        member = await registerStudent(app, { contact: "Member phone 98470 22222" });
        rideId = (await createRideViaApi(app, organizer, inFuture(2 * DAY), { capacity: 2, estimatedFare: 300 })).body.ride.id;
        assert.equal((await joinViaApi(app, member, rideId)).status, 200);
    });

    test("a member withdraws, the seat is released immediately and the response is public", async () => {
        const res = await leaveViaApi(app, member, rideId, { reason: "  My exam was moved.  " });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.privateAccess, false);
        assert.equal(res.body.ride.private, undefined);
        assert.deepEqual(res.body.withdrawal, { isLate: false });
        assert.equal(res.body.ride.occupancy, 1);
        assert.equal(res.body.ride.seatsLeft, 1);
        assert.equal(res.body.ride.status, "open");
        assert.equal(res.body.ride.viewer.isMember, false);
        assert.deepEqual(res.body.ride.fare, { estimatedTotal: 300, perPerson: 300, perPersonIfYouJoin: 150 });

        const stored = await assertRideInvariants(rideId);
        assert.deepEqual(memberIds(stored), [organizer.id]);
        const entry = stored.activity.at(-1);
        assert.equal(entry.type, "withdrew");
        assert.equal(String(entry.user), member.id);
        assert.equal(entry.reason, "My exam was moved.");
        assert.equal(entry.isLate, false);

        // The released seat can be taken right away.
        const next = await registerStudent(app);
        assert.equal((await joinViaApi(app, next, rideId)).status, 200);
    });

    test("the organizer's private view shows the withdrawal with its reason", async () => {
        await leaveViaApi(app, member, rideId, { reason: "Plans changed." });
        const res = await getRideViaApi(app, organizer, rideId);
        const entry = res.body.ride.private.activity.at(-1);
        assert.equal(entry.type, "withdrew");
        assert.equal(entry.reason, "Plans changed.");
        assert.equal(entry.isLate, false);
        assert.equal(entry.user.displayName, member.displayName);
    });

    test("a former member loses private access on every later request", async () => {
        const before = await getRideViaApi(app, member, rideId);
        assert.equal(before.body.privateAccess, true);

        await leaveViaApi(app, member, rideId);

        const res = await getRideViaApi(app, member, rideId);
        assert.equal(res.status, 200);
        assert.equal(res.body.privateAccess, false);
        assert.equal(res.body.ride.private, undefined);
        assert.ok(!JSON.stringify(res.body).includes("98470"), "no contact details");
        assert.ok(!JSON.stringify(res.body).includes("main gate"), "no pickup instructions");

        const mine = await request(app).get("/api/me/rides").set("Cookie", member.cookie);
        assert.deepEqual(mine.body.rides, [], "the ride is no longer in My Rides");
    });

    test("withdrawing twice → 403 NOT_A_MEMBER", async () => {
        assert.equal((await leaveViaApi(app, member, rideId)).status, 200);
        const again = await leaveViaApi(app, member, rideId);
        assert.equal(again.status, 403);
        assert.equal(again.body.error.code, "NOT_A_MEMBER");
    });

    test("a reason that looks like a database expression is stored as plain text", async () => {
        for (const [i, reason] of ["$members", "$$NOW", "$$REMOVE"].entries()) {
            const student = await registerStudent(app);
            const created = await createRideViaApi(app, organizer, inFuture((3 + i) * DAY), { capacity: 3 });
            assert.equal(created.status, 201, JSON.stringify(created.body));
            const ride = created.body.ride.id;
            await joinViaApi(app, student, ride);
            assert.equal((await leaveViaApi(app, student, ride, { reason })).status, 200);
            assert.equal((await storedRide(ride)).activity.at(-1).reason, reason);
        }
    });
});

describe("withdrawal validation and authorization", () => {
    let organizer;
    let member;
    let rideId;

    beforeEach(async () => {
        organizer = await registerStudent(app);
        member = await registerStudent(app);
        rideId = (await createRideViaApi(app, organizer, inFuture(2 * DAY))).body.ride.id;
        await joinViaApi(app, member, rideId);
    });

    test("invalid reasons are rejected with 400 and nothing changes", async () => {
        const before = await storedRide(rideId);
        for (const body of [
            {},
            { reason: "" },
            { reason: "   " },
            { reason: 42 },
            { reason: "x".repeat(301) },
            { reason: "bad\u0000reason" },
            { reason: "ok", isLate: false }
        ]) {
            const res = await leaveViaApi(app, member, rideId, body);
            assert.equal(res.status, 400, JSON.stringify(body));
            assert.equal(res.body.error.code, "VALIDATION_ERROR");
        }
        const afterwards = await storedRide(rideId);
        assert.deepEqual(memberIds(afterwards), memberIds(before));
        assert.equal(afterwards.activity.length, before.activity.length);
    });

    test("a 300-character reason is accepted", async () => {
        assert.equal((await leaveViaApi(app, member, rideId, { reason: "x".repeat(300) })).status, 200);
    });

    test("non-members cannot withdraw (and cannot remove anyone else)", async () => {
        const outsider = await registerStudent(app);
        const res = await leaveViaApi(app, outsider, rideId);
        assert.equal(res.status, 403);
        assert.equal(res.body.error.code, "NOT_A_MEMBER");
        assert.deepEqual(memberIds(await storedRide(rideId)), [organizer.id, member.id]);
    });

    test("unknown ride → 404, malformed id → 400, no session → 401", async () => {
        const unknown = await leaveViaApi(app, member, "64b7f0c2a1b2c3d4e5f60718");
        assert.equal(unknown.status, 404);
        assert.equal(unknown.body.error.code, "RIDE_NOT_FOUND");
        assert.equal((await leaveViaApi(app, member, "nope")).status, 400);
        const anonymous = await request(app).post(`/api/rides/${rideId}/leave`).send({ reason: "Plans changed." });
        assert.equal(anonymous.status, 401);
    });
});

describe("late withdrawal and the departure boundary", () => {
    let organizer;
    let member;

    beforeEach(async () => {
        organizer = await registerStudent(app);
        member = await registerStudent(app);
    });

    const rideDepartingIn = (ms) => insertRide({ memberIds: [organizer.id, member.id], departure: new Date(Date.now() + ms) });

    test("61 minutes before departure is not late", async () => {
        const ride = await rideDepartingIn(61 * MINUTE);
        const res = await leaveViaApi(app, member, ride.id);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.withdrawal, { isLate: false });
        assert.equal((await storedRide(ride.id)).activity.at(-1).isLate, false);
    });

    test("59 minutes before departure is late, allowed and recorded", async () => {
        const ride = await rideDepartingIn(59 * MINUTE);
        const res = await leaveViaApi(app, member, ride.id);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.withdrawal, { isLate: true });
        const entry = (await storedRide(ride.id)).activity.at(-1);
        assert.equal(entry.type, "withdrew");
        assert.equal(entry.isLate, true);
    });

    test("one minute before departure is still allowed (late)", async () => {
        const ride = await rideDepartingIn(1 * MINUTE);
        const res = await leaveViaApi(app, member, ride.id);
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.withdrawal, { isLate: true });
    });

    test("after departure (even before arrival) → 409 RIDE_DEPARTED and nothing changes", async () => {
        const ride = await rideDepartingIn(-10 * MINUTE);
        const res = await leaveViaApi(app, member, ride.id);
        assert.equal(res.status, 409);
        assert.equal(res.body.error.code, "RIDE_DEPARTED");
        const stored = await storedRide(ride.id);
        assert.deepEqual(memberIds(stored), [organizer.id, member.id]);
        assert.equal(stored.activity.length, 1);
    });
});

describe("organizer succession and final-member cancellation", () => {
    test("when the organizer leaves, the earliest remaining member becomes organizer", async () => {
        const a = await registerStudent(app);
        const b = await registerStudent(app);
        const c = await registerStudent(app);
        const rideId = (await createRideViaApi(app, a, inFuture(2 * DAY))).body.ride.id;
        await joinViaApi(app, b, rideId);
        await joinViaApi(app, c, rideId);

        const res = await leaveViaApi(app, a, rideId, { reason: "Going home a day early." });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body.ride.organizer, { displayName: b.displayName });

        const stored = await assertRideInvariants(rideId);
        assert.equal(stored.status, "active");
        assert.deepEqual(memberIds(stored), [b.id, c.id]);
        const [withdrew, promoted] = stored.activity.slice(-2);
        assert.equal(withdrew.type, "withdrew");
        assert.equal(String(withdrew.user), a.id);
        assert.equal(promoted.type, "promoted");
        assert.equal(String(promoted.user), b.id);

        const view = await getRideViaApi(app, b, rideId);
        assert.equal(view.body.ride.viewer.isOrganizer, true);
        assert.deepEqual(
            view.body.ride.private.members.map((m) => [m.id, m.isOrganizer]),
            [
                [b.id, true],
                [c.id, false]
            ]
        );
    });

    test("a non-organizer leaving does not change the organizer", async () => {
        const a = await registerStudent(app);
        const b = await registerStudent(app);
        const rideId = (await createRideViaApi(app, a, inFuture(2 * DAY))).body.ride.id;
        await joinViaApi(app, b, rideId);
        await leaveViaApi(app, b, rideId);
        const stored = await storedRide(rideId);
        assert.deepEqual(memberIds(stored), [a.id]);
        assert.ok(!stored.activity.some((e) => e.type === "promoted"));
    });

    test("when the final member leaves, the ride is cancelled with no members and safe fare values", async () => {
        const only = await registerStudent(app);
        const rideId = (await createRideViaApi(app, only, inFuture(2 * DAY), { estimatedFare: 400 })).body.ride.id;

        const res = await leaveViaApi(app, only, rideId, { reason: "Trip no longer needed." });
        assert.equal(res.status, 200);
        assert.equal(res.body.ride.status, "cancelled");
        assert.equal(res.body.ride.occupancy, 0);
        assert.equal(res.body.ride.organizer, null);
        assert.deepEqual(res.body.ride.fare, { estimatedTotal: 400, perPerson: null, perPersonIfYouJoin: null });
        assert.ok(res.body.ride.cancelledAt);

        const stored = await assertRideInvariants(rideId);
        assert.equal(stored.status, "cancelled");
        assert.deepEqual(stored.members, []);
        assert.equal(String(stored.cancellation.by), only.id);
        assert.equal(stored.cancellation.reason, "Trip no longer needed.");
        assert.ok(stored.cancellation.at instanceof Date);
        assert.deepEqual(
            stored.activity.slice(-2).map((e) => e.type),
            ["withdrew", "cancelled"]
        );
        assert.ok(!stored.activity.some((e) => e.type === "promoted"));

        // The cancelled ride cannot be joined, left again, or seen privately.
        const other = await registerStudent(app);
        assert.equal((await joinViaApi(app, other, rideId)).body.error.code, "RIDE_CANCELLED");
        assert.equal((await leaveViaApi(app, only, rideId)).body.error.code, "RIDE_CANCELLED");
        const view = await getRideViaApi(app, only, rideId);
        assert.equal(view.status, 200);
        assert.equal(view.body.privateAccess, false);
    });
});

describe("privacy: authorization and serialization use the same ride state", () => {
    test("regression: a withdrawal landing between the ride read and the response never leaks a non-member state", async () => {
        const organizer = await registerStudent(app, { contact: "Organizer phone 98470 11111" });
        const member = await registerStudent(app);
        const ride = await insertRide({ memberIds: [organizer.id, member.id], departure: inFuture(2 * DAY) });
        const memberOid = new mongoose.Types.ObjectId(member.id);

        // Simulate the member's withdrawal being committed right after the
        // first ride read of this request (the old code then re-read the ride
        // and serialized private details from the post-withdrawal state).
        const original = Ride.findById;
        let interleaved = false;
        Ride.findById = function patchedFindById(...args) {
            const query = original.apply(this, args);
            if (interleaved) return query;
            interleaved = true;
            const exec = query.exec.bind(query);
            query.then = (resolve, reject) =>
                exec()
                    .then(async (doc) => {
                        await Ride.collection.updateOne({ _id: ride._id }, { $pull: { members: { user: memberOid } } });
                        return doc;
                    })
                    .then(resolve, reject);
            return query;
        };

        let res;
        try {
            res = await getRideViaApi(app, member, ride.id);
        } finally {
            Ride.findById = original;
        }

        assert.ok(interleaved, "the simulated withdrawal ran during the request");
        assert.equal(res.status, 200);
        if (res.body.privateAccess) {
            // Allowed only because the state that was checked (and serialized)
            // still had the viewer as a member — never a mix of two states.
            assert.ok(
                res.body.ride.private.members.some((m) => m.id === member.id),
                "private details must come from a state in which the viewer is a member"
            );
            assert.equal(res.body.ride.viewer.isMember, true);
        } else {
            assert.equal(res.body.ride.private, undefined);
        }

        // Every request after the withdrawal is committed is public only.
        const later = await getRideViaApi(app, member, ride.id);
        assert.equal(later.body.privateAccess, false);
        assert.equal(later.body.ride.private, undefined);
    });
});
