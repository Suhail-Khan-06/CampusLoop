// POST /api/rides against the isolated in-memory replica set (real transactions).
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { startTestDatabase } = require("../helpers/testDb");
const { createTestApp } = require("../helpers/testApp");
const { MINUTE, HOUR, DAY, inFuture, registerStudent, rideBody, createRideViaApi, insertRide } = require("../helpers/rideFixtures");
const { Ride } = require("../../src/modules/rides/ride.model");
const { User } = require("../../src/modules/users/user.model");
const { toIstIso } = require("../../src/modules/rides/ride.time");

let db;
let app;
let asha;

before(async () => {
    db = await startTestDatabase();
    app = createTestApp();
});

after(async () => {
    await db?.stop();
});

beforeEach(async () => {
    await db.clear();
    asha = await registerStudent(app, { displayName: "Asha Nair", contact: "98765 43210" });
});

const scheduleVersionOf = async (student) => (await User.findById(student.id).lean()).scheduleVersion;

describe("POST /api/rides", () => {
    test("requires authentication", async () => {
        const res = await request(app).post("/api/rides").send(rideBody(inFuture(DAY)));
        assert.equal(res.status, 401);
        assert.equal(await Ride.countDocuments(), 0);
    });

    test("creates the ride with the creator as first member, in UTC, with server-calculated arrival", async () => {
        const departure = inFuture(2 * DAY);
        const res = await createRideViaApi(app, asha, departure, { durationMinutes: 90, estimatedFare: 1000, notes: "Two bags" });

        assert.equal(res.status, 201, JSON.stringify(res.body));
        const { ride, warnings } = res.body;
        assert.deepEqual(warnings, []);
        assert.equal(ride.departureTime, departure.toISOString());
        assert.equal(ride.departureTimeIst, toIstIso(departure));
        assert.equal(ride.arrivalTime, new Date(departure.getTime() + 90 * MINUTE).toISOString());
        assert.equal(ride.status, "open");
        assert.equal(ride.occupancy, 1);
        assert.equal(ride.seatsLeft, 3);
        assert.deepEqual(ride.organizer, { displayName: "Asha Nair" });
        assert.deepEqual(ride.viewer, { isMember: true, isOrganizer: true, hasScheduleConflict: false });
        assert.deepEqual(ride.fare, { estimatedTotal: 1000, perPerson: 1000, perPersonIfYouJoin: null });
        assert.equal(ride.private.pickupInstructions, "Meet at the main gate near the security cabin.");
        assert.equal(ride.private.members.length, 1);
        assert.equal(ride.private.members[0].isOrganizer, true);
        assert.equal(ride.private.activity[0].type, "created");
        assert.doesNotMatch(res.text, /@iiitkottayam\.ac\.in/, "no emails in ride responses");

        const stored = await Ride.findById(ride.id).select("+pickupInstructions").lean();
        assert.equal(stored.departureTime.toISOString(), departure.toISOString());
        assert.equal(stored.arrivalTime.getTime() - stored.departureTime.getTime(), 90 * MINUTE);
        assert.equal(String(stored.members[0].user), asha.id);
        assert.equal(String(stored.createdBy), asha.id);
        assert.equal(stored.status, "active");
        assert.equal(stored.activity.length, 1);
        assert.equal(await scheduleVersionOf(asha), 1);
    });

    test("IST and UTC inputs for the same instant are stored identically", async () => {
        const departure = inFuture(3 * DAY);
        const ist = await createRideViaApi(app, asha, departure, { departureTime: toIstIso(departure) });
        assert.equal(ist.status, 201);

        const bob = await registerStudent(app);
        const utc = await createRideViaApi(app, bob, departure, { departureTime: departure.toISOString() });
        assert.equal(utc.status, 201);

        assert.equal(ist.body.ride.departureTime, utc.body.ride.departureTime);
    });

    test("stores custom locations normalised", async () => {
        const res = await createRideViaApi(app, asha, inFuture(DAY), { destination: "  Kumaranalloor    Junction " });
        assert.equal(res.status, 201);
        assert.deepEqual(res.body.ride.destination, {
            key: "custom:kumaranalloor junction",
            name: "Kumaranalloor Junction",
            isCustom: true
        });
    });

    test("invalid input is rejected before any transaction work", async () => {
        const res = await createRideViaApi(app, asha, inFuture(DAY), { capacity: 7, origin: "Pala", destination: "Kochi" });

        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, "VALIDATION_ERROR");
        assert.ok(res.body.error.details.fields.capacity);
        assert.ok(res.body.error.details.fields.route);
        assert.equal(await Ride.countDocuments(), 0);
        assert.equal(await scheduleVersionOf(asha), 0);
    });

    test("returns non-blocking warnings for contact details in public text", async () => {
        const res = await createRideViaApi(app, asha, inFuture(DAY), { notes: "WhatsApp 98765 43210" });
        assert.equal(res.status, 201);
        assert.equal(res.body.warnings.length, 1);
    });
});

describe("schedule overlap and transaction rollback", () => {
    test("an overlapping ride is rejected with 409 and the transaction is rolled back", async () => {
        const departure = inFuture(2 * DAY);
        const first = await createRideViaApi(app, asha, departure);
        assert.equal(first.status, 201);
        assert.equal(await scheduleVersionOf(asha), 1);

        const overlapping = await createRideViaApi(app, asha, new Date(departure.getTime() + 30 * MINUTE));

        assert.equal(overlapping.status, 409);
        assert.equal(overlapping.body.error.code, "SCHEDULE_CONFLICT");
        assert.equal(overlapping.body.error.details.conflictingRideId, first.body.ride.id);
        // The scheduleVersion increment happened inside the aborted transaction.
        assert.equal(await scheduleVersionOf(asha), 1);
        assert.equal(await Ride.countDocuments(), 1);
    });

    test("rides that only touch at their endpoints are allowed", async () => {
        const departure = inFuture(2 * DAY);
        assert.equal((await createRideViaApi(app, asha, departure)).status, 201); // T .. T+60
        assert.equal((await createRideViaApi(app, asha, new Date(departure.getTime() + HOUR))).status, 201); // T+60 .. T+120
        assert.equal((await createRideViaApi(app, asha, new Date(departure.getTime() - HOUR))).status, 201); // T-60 .. T
        assert.equal(await scheduleVersionOf(asha), 3);
    });

    test("a departed ride that has not yet arrived still blocks new commitments", async () => {
        await insertRide({ memberIds: [asha.id], departure: new Date(Date.now() - 30 * MINUTE), durationMinutes: 120 });

        const res = await createRideViaApi(app, asha, inFuture(20 * MINUTE), { durationMinutes: 30 });

        assert.equal(res.status, 409);
        assert.equal(res.body.error.code, "SCHEDULE_CONFLICT");
    });

    test("an arrived ride does not block new commitments", async () => {
        await insertRide({ memberIds: [asha.id], departure: new Date(Date.now() - 3 * HOUR), durationMinutes: 60 });
        assert.equal((await createRideViaApi(app, asha, inFuture(20 * MINUTE))).status, 201);
    });

    test("cancelled rides do not block new commitments", async () => {
        const departure = inFuture(DAY);
        await insertRide({ memberIds: [asha.id], departure, status: "cancelled" });
        assert.equal((await createRideViaApi(app, asha, departure)).status, 201);
    });

    test("other students' rides do not block", async () => {
        const departure = inFuture(DAY);
        const bob = await registerStudent(app);
        assert.equal((await createRideViaApi(app, bob, departure)).status, 201);
        assert.equal((await createRideViaApi(app, asha, departure)).status, 201);
    });

    test("a failure after the scheduleVersion update rolls everything back", async (t) => {
        t.mock.method(console, "error", () => {});
        t.mock.method(Ride, "create", async () => {
            throw new Error("simulated insert failure");
        });

        const res = await createRideViaApi(app, asha, inFuture(DAY));

        assert.equal(res.status, 500);
        assert.equal(res.body.error.code, "INTERNAL_ERROR");
        assert.doesNotMatch(res.text, /simulated/);
        assert.equal(await scheduleVersionOf(asha), 0, "scheduleVersion increment was rolled back");
        assert.equal(await Ride.countDocuments(), 0);
    });
});

describe("concurrent ride creation by the same student", () => {
    test("overlapping rides submitted in parallel: exactly one succeeds", async () => {
        const base = inFuture(2 * DAY);
        const offsets = [0, 10, 20, 30, 40];

        const responses = await Promise.all(
            offsets.map((minutes) => createRideViaApi(app, asha, new Date(base.getTime() + minutes * MINUTE)))
        );

        const statuses = responses.map((res) => res.status).sort();
        assert.deepEqual(statuses, [201, 409, 409, 409, 409], JSON.stringify(responses.map((r) => r.body)));
        for (const res of responses.filter((r) => r.status === 409)) {
            assert.equal(res.body.error.code, "SCHEDULE_CONFLICT");
        }
        assert.equal(await Ride.countDocuments({ "members.user": asha.id }), 1);
        assert.equal(await scheduleVersionOf(asha), 1);
    });

    test("non-overlapping rides submitted in parallel all succeed", async () => {
        const responses = await Promise.all([1, 2, 3].map((days) => createRideViaApi(app, asha, inFuture(days * DAY))));

        assert.deepEqual(responses.map((res) => res.status), [201, 201, 201]);
        assert.equal(await Ride.countDocuments({ "members.user": asha.id }), 3);
        assert.equal(await scheduleVersionOf(asha), 3);
    });
});
