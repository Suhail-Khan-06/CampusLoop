// POST /api/rides/:id/join against the isolated in-memory replica set.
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
    getRideViaApi,
    assertRideInvariants
} = require("../helpers/rideFixtures");
const { Ride } = require("../../src/modules/rides/ride.model");
const { User } = require("../../src/modules/users/user.model");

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

const scheduleVersionOf = async (student) => (await User.findById(student.id).lean()).scheduleVersion;
const memberIdsOf = async (rideId) => (await Ride.findById(rideId).lean()).members.map((m) => String(m.user));

/** Asserts a join was rejected and changed nothing (membership or scheduleVersion). */
async function expectRejectedWithoutChanges(student, rideId, { status, code, body }) {
    const versionBefore = await scheduleVersionOf(student);
    const membersBefore = await memberIdsOf(rideId);
    const res = await joinViaApi(app, student, rideId, body);
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error.code, code);
    assert.equal(await scheduleVersionOf(student), versionBefore, "scheduleVersion unchanged");
    assert.deepEqual(await memberIdsOf(rideId), membersBefore, "membership unchanged");
    return res;
}

describe("joining a ride", () => {
    let organizer;
    let joiner;
    let rideId;

    beforeEach(async () => {
        organizer = await registerStudent(app, { contact: "Organizer phone 98470 11111" });
        joiner = await registerStudent(app, { contact: "Joiner phone 98470 22222" });
        const created = await createRideViaApi(app, organizer, inFuture(2 * DAY), { capacity: 3, estimatedFare: 300 });
        rideId = created.body.ride.id;
    });

    test("a student joins directly and gets the authorized private view", async () => {
        const res = await joinViaApi(app, joiner, rideId);
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.privateAccess, true);
        const { ride } = res.body;
        assert.equal(ride.occupancy, 2);
        assert.equal(ride.seatsLeft, 1);
        assert.equal(ride.status, "open");
        assert.deepEqual(ride.viewer, { isMember: true, isOrganizer: false, hasScheduleConflict: false });
        assert.equal(ride.organizer.displayName, organizer.displayName);
        assert.equal(ride.private.pickupInstructions, "Meet at the main gate near the security cabin.");
        // Member order is preserved: the organizer stays first.
        assert.deepEqual(
            ride.private.members.map((m) => [m.id, m.isOrganizer]),
            [
                [organizer.id, true],
                [joiner.id, false]
            ]
        );
        assert.equal(ride.private.members[0].contact, "Organizer phone 98470 11111");
        assert.equal(ride.private.activity.at(-1).type, "joined");
        assert.equal(ride.private.activity.at(-1).user.displayName, joiner.displayName);
    });

    test("the join is persisted and bumps scheduleVersion once", async () => {
        const before = await scheduleVersionOf(joiner);
        assert.equal((await joinViaApi(app, joiner, rideId)).status, 200);
        assert.equal(await scheduleVersionOf(joiner), before + 1);

        const stored = await assertRideInvariants(rideId);
        assert.deepEqual(
            stored.members.map((m) => String(m.user)),
            [organizer.id, joiner.id]
        );
        assert.ok(stored.members[1].joinedAt instanceof Date);
        const last = stored.activity.at(-1);
        assert.equal(last.type, "joined");
        assert.equal(String(last.user), joiner.id);
    });

    test("the fare share is recalculated after joining", async () => {
        const before = await getRideViaApi(app, joiner, rideId);
        assert.deepEqual(before.body.ride.fare, { estimatedTotal: 300, perPerson: 300, perPersonIfYouJoin: 150 });

        const after = await joinViaApi(app, joiner, rideId);
        assert.deepEqual(after.body.ride.fare, { estimatedTotal: 300, perPerson: 150, perPersonIfYouJoin: null });
    });

    test("the joiner gains private access on later reads", async () => {
        const before = await getRideViaApi(app, joiner, rideId);
        assert.equal(before.body.privateAccess, false);
        assert.equal(before.body.ride.private, undefined);

        await joinViaApi(app, joiner, rideId);
        const after = await getRideViaApi(app, joiner, rideId);
        assert.equal(after.body.privateAccess, true);
        assert.equal(after.body.ride.private.members[1].contact, "Joiner phone 98470 22222");
    });

    test("other students still see only the public view", async () => {
        await joinViaApi(app, joiner, rideId);
        const outsider = await registerStudent(app);
        const res = await getRideViaApi(app, outsider, rideId);
        assert.equal(res.body.privateAccess, false);
        assert.equal(res.body.ride.private, undefined);
        assert.deepEqual(res.body.ride.organizer, { displayName: organizer.displayName });
        assert.ok(!JSON.stringify(res.body).includes("98470"), "no contact details in the public view");
        assert.ok(!JSON.stringify(res.body).includes("main gate"), "no pickup instructions in the public view");
    });
});

describe("join request body (coordination acknowledgement)", () => {
    test("the acknowledgement is required, must be true, and nothing changes otherwise", async () => {
        const organizer = await registerStudent(app);
        const joiner = await registerStudent(app);
        const rideId = (await createRideViaApi(app, organizer, inFuture(2 * DAY))).body.ride.id;

        for (const body of [{}, { acknowledgeCoordinationOnly: false }, { acknowledgeCoordinationOnly: "true" }]) {
            const res = await expectRejectedWithoutChanges(joiner, rideId, { status: 400, code: "VALIDATION_ERROR", body });
            assert.ok(res.body.error.details.fields.acknowledgeCoordinationOnly);
        }
        await expectRejectedWithoutChanges(joiner, rideId, {
            status: 400,
            code: "VALIDATION_ERROR",
            body: { acknowledgeCoordinationOnly: true, userId: organizer.id }
        });
    });
});

describe("rides that cannot be joined", () => {
    let organizer;
    let joiner;

    beforeEach(async () => {
        organizer = await registerStudent(app);
        joiner = await registerStudent(app);
    });

    test("already a member → 409 ALREADY_MEMBER", async () => {
        const rideId = (await createRideViaApi(app, organizer, inFuture(2 * DAY))).body.ride.id;
        await expectRejectedWithoutChanges(organizer, rideId, { status: 409, code: "ALREADY_MEMBER" });

        assert.equal((await joinViaApi(app, joiner, rideId)).status, 200);
        await expectRejectedWithoutChanges(joiner, rideId, { status: 409, code: "ALREADY_MEMBER" });
    });

    test("full ride → 409 RIDE_FULL", async () => {
        const ride = await insertRide({ memberIds: [organizer.id], departure: inFuture(2 * DAY), capacity: 2 });
        const first = await registerStudent(app);
        assert.equal((await joinViaApi(app, first, ride.id)).status, 200);
        await expectRejectedWithoutChanges(joiner, ride.id, { status: 409, code: "RIDE_FULL" });
    });

    test("departed ride (even before arrival) → 409 RIDE_DEPARTED", async () => {
        const ride = await insertRide({ memberIds: [organizer.id], departure: new Date(Date.now() - 10 * MINUTE), durationMinutes: 120 });
        await expectRejectedWithoutChanges(joiner, ride.id, { status: 409, code: "RIDE_DEPARTED" });
    });

    test("cancelled ride → 409 RIDE_CANCELLED", async () => {
        const ride = await insertRide({ memberIds: [], departure: inFuture(2 * DAY), status: "cancelled" });
        await expectRejectedWithoutChanges(joiner, ride.id, { status: 409, code: "RIDE_CANCELLED" });
    });

    test("unknown ride → 404, malformed id → 400, no session → 401", async () => {
        const versionBefore = await scheduleVersionOf(joiner);
        const unknown = await joinViaApi(app, joiner, "64b7f0c2a1b2c3d4e5f60718");
        assert.equal(unknown.status, 404);
        assert.equal(unknown.body.error.code, "RIDE_NOT_FOUND");
        assert.equal(await scheduleVersionOf(joiner), versionBefore, "404 rolled back the scheduleVersion bump");

        const malformed = await joinViaApi(app, joiner, "not-an-id");
        assert.equal(malformed.status, 400);

        const rideId = (await createRideViaApi(app, organizer, inFuture(2 * DAY))).body.ride.id;
        const anonymous = await request(app).post(`/api/rides/${rideId}/join`).send({ acknowledgeCoordinationOnly: true });
        assert.equal(anonymous.status, 401);
    });
});

describe("schedule conflicts on join", () => {
    let organizer;
    let joiner;

    beforeEach(async () => {
        organizer = await registerStudent(app);
        joiner = await registerStudent(app);
    });

    test("an overlapping commitment → 409 SCHEDULE_CONFLICT with the conflicting ride", async () => {
        const T = inFuture(2 * DAY);
        const mine = (await createRideViaApi(app, joiner, T, { durationMinutes: 60 })).body.ride.id;
        const other = (await createRideViaApi(app, organizer, new Date(T.getTime() + 30 * MINUTE))).body.ride.id;

        const res = await expectRejectedWithoutChanges(joiner, other, { status: 409, code: "SCHEDULE_CONFLICT" });
        assert.equal(res.body.error.details.conflictingRideId, mine);
    });

    test("a departed ride that has not yet arrived still blocks", async () => {
        await insertRide({ memberIds: [joiner.id], departure: new Date(Date.now() - 10 * MINUTE), durationMinutes: 120 });
        const other = await insertRide({ memberIds: [organizer.id], departure: inFuture(30 * MINUTE) });
        await expectRejectedWithoutChanges(joiner, other.id, { status: 409, code: "SCHEDULE_CONFLICT" });
    });

    test("rides that only touch at their endpoints do not conflict", async () => {
        const T = inFuture(2 * DAY);
        await createRideViaApi(app, joiner, T, { durationMinutes: 60 });
        const other = (await createRideViaApi(app, organizer, new Date(T.getTime() + HOUR))).body.ride.id;
        assert.equal((await joinViaApi(app, joiner, other)).status, 200);
    });

    test("cancelled rides do not block", async () => {
        const T = inFuture(2 * DAY);
        await insertRide({ memberIds: [], departure: T, status: "cancelled" });
        const other = (await createRideViaApi(app, organizer, T)).body.ride.id;
        assert.equal((await joinViaApi(app, joiner, other)).status, 200);
    });
});
