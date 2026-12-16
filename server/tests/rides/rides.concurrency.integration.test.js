// Concurrent joins and withdrawals against the isolated in-memory replica set.
//
// Races are not deterministic, so these tests never assert WHICH request won.
// They assert that the final database state satisfies the invariants for any
// interleaving, and that each response agrees with that final state. Each race
// is repeated a few times to exercise different interleavings.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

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
    assertRideInvariants,
    assertNoOverlappingCommitments
} = require("../helpers/rideFixtures");
const { User } = require("../../src/modules/users/user.model");

const ROUNDS = 3;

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

const memberIds = (ride) => ride.members.map((m) => String(m.user));
const statuses = (responses) => responses.map((r) => r.status);

function assertOnlyStatuses(responses, allowed) {
    for (const res of responses) {
        assert.ok(allowed.includes(res.status), `unexpected status ${res.status}: ${JSON.stringify(res.body)}`);
    }
}

describe("concurrent joins", () => {
    test("many students competing for the final seat: exactly one gets it", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const organizer = await registerStudent(app);
            const ride = await insertRide({ memberIds: [organizer.id], departure: inFuture((2 + round) * DAY), capacity: 2 });
            const contenders = await Promise.all(Array.from({ length: 5 }, () => registerStudent(app)));

            const responses = await Promise.all(contenders.map((s) => joinViaApi(app, s, ride.id)));
            assertOnlyStatuses(responses, [200, 409]);
            assert.equal(statuses(responses).filter((s) => s === 200).length, 1, String(statuses(responses)));
            for (const res of responses.filter((r) => r.status === 409)) {
                assert.ok(["RIDE_FULL", "RIDE_UNAVAILABLE"].includes(res.body.error.code), res.body.error.code);
            }

            const stored = await assertRideInvariants(ride.id);
            assert.equal(stored.members.length, 2);
            assert.equal(memberIds(stored)[0], organizer.id, "the organizer stays first");
            const winner = contenders[responses.findIndex((r) => r.status === 200)];
            assert.equal(memberIds(stored)[1], winner.id, "the successful response matches the stored winner");

            // Losers' scheduleVersion is unchanged (their transactions rolled back).
            for (const [i, student] of contenders.entries()) {
                const { scheduleVersion } = await User.findById(student.id).lean();
                assert.equal(scheduleVersion, responses[i].status === 200 ? 1 : 0);
            }
        }
    });

    test("the same student joining two overlapping rides at once ends up in at most one", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const student = await registerStudent(app);
            const [o1, o2] = await Promise.all([registerStudent(app), registerStudent(app)]);
            const T = inFuture((2 + round) * DAY);
            const r1 = await insertRide({ memberIds: [o1.id], departure: T });
            const r2 = await insertRide({ memberIds: [o2.id], departure: new Date(T.getTime() + 30 * MINUTE) });

            const responses = await Promise.all([joinViaApi(app, student, r1.id), joinViaApi(app, student, r2.id)]);
            assertOnlyStatuses(responses, [200, 409]);
            assert.equal(statuses(responses).filter((s) => s === 200).length, 1, String(statuses(responses)));
            const failed = responses.find((r) => r.status === 409);
            assert.equal(failed.body.error.code, "SCHEDULE_CONFLICT");

            await assertRideInvariants(r1.id);
            await assertRideInvariants(r2.id);
            const mine = await assertNoOverlappingCommitments(student.id);
            assert.equal(mine.length, 1);
        }
    });

    test("the same student creating and joining overlapping rides at once ends up in at most one", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const student = await registerStudent(app);
            const organizer = await registerStudent(app);
            const T = inFuture((2 + round) * DAY);
            const existing = await insertRide({ memberIds: [organizer.id], departure: T });

            const responses = await Promise.all([
                createRideViaApi(app, student, new Date(T.getTime() + 15 * MINUTE)),
                joinViaApi(app, student, existing.id)
            ]);
            assertOnlyStatuses(responses, [200, 201, 409]);
            assert.equal(statuses(responses).filter((s) => s !== 409).length, 1, String(statuses(responses)));
            assert.equal(responses.find((r) => r.status === 409).body.error.code, "SCHEDULE_CONFLICT");

            await assertRideInvariants(existing.id);
            const mine = await assertNoOverlappingCommitments(student.id);
            assert.equal(mine.length, 1);
        }
    });

    test("simultaneous duplicate joins by the same student add them only once", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const organizer = await registerStudent(app);
            const student = await registerStudent(app);
            const ride = await insertRide({ memberIds: [organizer.id], departure: inFuture((2 + round) * DAY), capacity: 6 });

            const responses = await Promise.all(Array.from({ length: 4 }, () => joinViaApi(app, student, ride.id)));
            assertOnlyStatuses(responses, [200, 409]);
            assert.equal(statuses(responses).filter((s) => s === 200).length, 1, String(statuses(responses)));

            const stored = await assertRideInvariants(ride.id);
            assert.deepEqual(memberIds(stored), [organizer.id, student.id]);
            assert.equal(stored.activity.filter((e) => e.type === "joined").length, 1);
            assert.equal((await User.findById(student.id).lean()).scheduleVersion, 1);
        }
    });
});

describe("concurrent withdrawals", () => {
    test("all members withdrawing at once: every withdrawal succeeds and the ride is cancelled exactly once", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const students = await Promise.all(Array.from({ length: 3 }, () => registerStudent(app)));
            const ride = await insertRide({ memberIds: students.map((s) => s.id), departure: inFuture((2 + round) * DAY) });

            const responses = await Promise.all(students.map((s) => leaveViaApi(app, s, ride.id)));
            assert.deepEqual(statuses(responses), [200, 200, 200]);

            const stored = await assertRideInvariants(ride.id);
            assert.equal(stored.status, "cancelled");
            assert.deepEqual(stored.members, []);
            assert.equal(stored.activity.filter((e) => e.type === "withdrew").length, 3);
            assert.equal(stored.activity.filter((e) => e.type === "cancelled").length, 1);
        }
    });

    test("some members withdrawing at once leaves an active ride with the rest, in order", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const students = await Promise.all(Array.from({ length: 4 }, () => registerStudent(app)));
            const ride = await insertRide({ memberIds: students.map((s) => s.id), departure: inFuture((2 + round) * DAY) });

            const responses = await Promise.all([leaveViaApi(app, students[0], ride.id), leaveViaApi(app, students[2], ride.id)]);
            assert.deepEqual(statuses(responses), [200, 200]);

            const stored = await assertRideInvariants(ride.id);
            assert.equal(stored.status, "active");
            assert.deepEqual(memberIds(stored), [students[1].id, students[3].id]);
            assert.equal(stored.activity.filter((e) => e.type === "promoted").length, 1, "one organizer handover");
        }
    });

    test("the same member withdrawing twice at once is recorded once", async () => {
        for (let round = 0; round < ROUNDS; round += 1) {
            const [a, b] = await Promise.all([registerStudent(app), registerStudent(app)]);
            const ride = await insertRide({ memberIds: [a.id, b.id], departure: inFuture((2 + round) * DAY) });

            const responses = await Promise.all([leaveViaApi(app, b, ride.id), leaveViaApi(app, b, ride.id)]);
            assert.deepEqual(statuses(responses).sort(), [200, 403]);

            const stored = await assertRideInvariants(ride.id);
            assert.deepEqual(memberIds(stored), [a.id]);
            assert.equal(stored.activity.filter((e) => e.type === "withdrew").length, 1);
        }
    });
});

describe("concurrent join and withdrawal", () => {
    test("join vs final-member withdrawal: never an active empty ride or a cancelled ride with members", async () => {
        for (let round = 0; round < ROUNDS + 2; round += 1) {
            const [owner, joiner] = await Promise.all([registerStudent(app), registerStudent(app)]);
            const ride = await insertRide({ memberIds: [owner.id], departure: inFuture((2 + round) * DAY) });

            const [joinRes, leaveRes] = await Promise.all([joinViaApi(app, joiner, ride.id), leaveViaApi(app, owner, ride.id)]);
            assert.equal(leaveRes.status, 200, JSON.stringify(leaveRes.body));
            assertOnlyStatuses([joinRes], [200, 409]);

            const stored = await assertRideInvariants(ride.id);
            if (joinRes.status === 200) {
                // Join committed first: the owner's withdrawal left the joiner as organizer.
                assert.equal(stored.status, "active");
                assert.deepEqual(memberIds(stored), [joiner.id]);
            } else {
                // Withdrawal cancelled the ride first: the join was refused.
                assert.ok(["RIDE_CANCELLED", "RIDE_UNAVAILABLE"].includes(joinRes.body.error.code), joinRes.body.error.code);
                assert.equal(stored.status, "cancelled");
                assert.deepEqual(stored.members, []);
                assert.equal((await User.findById(joiner.id).lean()).scheduleVersion, 0);
            }
        }
    });

    test("join vs organizer withdrawal: the earliest remaining member is organizer and the joiner is never first", async () => {
        for (let round = 0; round < ROUNDS + 2; round += 1) {
            const [organizer, second, joiner] = await Promise.all([registerStudent(app), registerStudent(app), registerStudent(app)]);
            const ride = await insertRide({ memberIds: [organizer.id, second.id], departure: inFuture((2 + round) * DAY), capacity: 3 });

            const [joinRes, leaveRes] = await Promise.all([joinViaApi(app, joiner, ride.id), leaveViaApi(app, organizer, ride.id)]);
            assert.equal(leaveRes.status, 200, JSON.stringify(leaveRes.body));
            assert.equal(joinRes.status, 200, JSON.stringify(joinRes.body));

            const stored = await assertRideInvariants(ride.id);
            assert.equal(stored.status, "active");
            assert.deepEqual(memberIds(stored), [second.id, joiner.id]);
            const promoted = stored.activity.filter((e) => e.type === "promoted");
            assert.equal(promoted.length, 1);
            assert.equal(String(promoted[0].user), second.id);
        }
    });
});
