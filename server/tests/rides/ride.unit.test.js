// Pure ride rules, time parsing, validation boundaries and model invariants.
// No database (model documents are validated in memory).
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");

const {
    periodsOverlap,
    checkDepartureWindow,
    deriveRideStatus,
    calculateFare,
    canSeePrivateDetails
} = require("../../src/modules/rides/ride.domain");
const { parseOffsetDateTime, restorePlusInOffset, toIstIso } = require("../../src/modules/rides/ride.time");
const { validateCreateRideInput, validateRideQuery } = require("../../src/modules/rides/ride.validation");
const { Ride } = require("../../src/modules/rides/ride.model");
const HttpError = require("../../src/utils/HttpError");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-15T06:30:00Z"); // 12:00 IST
const at = (offsetMs) => new Date(NOW.getTime() + offsetMs);
const USER_A = "64b7f0c2a1b2c3d4e5f60711";
const USER_B = "64b7f0c2a1b2c3d4e5f60722";

describe("periodsOverlap", () => {
    test("overlapping and contained periods overlap", () => {
        assert.equal(periodsOverlap(at(0), at(HOUR), at(30 * MINUTE), at(2 * HOUR)), true);
        assert.equal(periodsOverlap(at(0), at(3 * HOUR), at(HOUR), at(2 * HOUR)), true);
    });

    test("touching endpoints do not overlap, in either order", () => {
        assert.equal(periodsOverlap(at(0), at(HOUR), at(HOUR), at(2 * HOUR)), false);
        assert.equal(periodsOverlap(at(HOUR), at(2 * HOUR), at(0), at(HOUR)), false);
    });

    test("one millisecond of overlap counts", () => {
        assert.equal(periodsOverlap(at(0), at(HOUR + 1), at(HOUR), at(2 * HOUR)), true);
    });

    test("disjoint periods do not overlap", () => {
        assert.equal(periodsOverlap(at(0), at(HOUR), at(2 * HOUR), at(3 * HOUR)), false);
    });
});

describe("checkDepartureWindow (exact boundaries)", () => {
    test("15 minutes ahead is allowed; 1 ms less is not", () => {
        assert.equal(checkDepartureWindow(at(15 * MINUTE), NOW), null);
        assert.match(checkDepartureWindow(at(15 * MINUTE - 1), NOW), /15 minutes/);
    });

    test("60 days ahead is allowed; 1 ms more is not", () => {
        assert.equal(checkDepartureWindow(at(60 * DAY), NOW), null);
        assert.match(checkDepartureWindow(at(60 * DAY + 1), NOW), /60 days/);
    });

    test("the past is rejected", () => {
        assert.ok(checkDepartureWindow(at(-HOUR), NOW));
    });
});

describe("deriveRideStatus", () => {
    const ride = (overrides) => ({
        status: "active",
        departureTime: at(HOUR),
        capacity: 3,
        members: [{ user: USER_A }],
        ...overrides
    });

    test("open, full, departed, cancelled", () => {
        assert.equal(deriveRideStatus(ride(), NOW), "open");
        assert.equal(deriveRideStatus(ride({ members: [{}, {}, {}] }), NOW), "full");
        assert.equal(deriveRideStatus(ride({ departureTime: at(-1) }), NOW), "departed");
        assert.equal(deriveRideStatus(ride({ status: "cancelled", members: [] }), NOW), "cancelled");
    });

    test("departed from the exact departure instant", () => {
        assert.equal(deriveRideStatus(ride({ departureTime: NOW }), NOW), "departed");
    });

    test("precedence: cancelled > departed > full", () => {
        assert.equal(deriveRideStatus(ride({ status: "cancelled", departureTime: at(-HOUR) }), NOW), "cancelled");
        assert.equal(deriveRideStatus(ride({ members: [{}, {}, {}], departureTime: at(-HOUR) }), NOW), "departed");
    });
});

describe("calculateFare", () => {
    const ride = (fare, memberCount) => ({ estimatedFare: fare, members: Array.from({ length: memberCount }, () => ({})) });

    test("no fare → all null", () => {
        assert.deepEqual(calculateFare(ride(undefined, 2), { status: "open", viewerIsMember: false }), {
            estimatedTotal: null,
            perPerson: null,
            perPersonIfYouJoin: null
        });
    });

    test("equal shares rounded up to the next rupee", () => {
        assert.deepEqual(calculateFare(ride(1000, 3), { status: "open", viewerIsMember: false }), {
            estimatedTotal: 1000,
            perPerson: 334,
            perPersonIfYouJoin: 250
        });
        assert.equal(calculateFare(ride(1001, 4), { status: "open", viewerIsMember: false }).perPersonIfYouJoin, 201);
    });

    test("members are not offered a join estimate", () => {
        assert.equal(calculateFare(ride(900, 2), { status: "open", viewerIsMember: true }).perPersonIfYouJoin, null);
    });

    test("no join estimate for full or departed rides", () => {
        assert.equal(calculateFare(ride(900, 3), { status: "full", viewerIsMember: false }).perPersonIfYouJoin, null);
        assert.equal(calculateFare(ride(900, 2), { status: "departed", viewerIsMember: false }).perPersonIfYouJoin, null);
    });

    test("empty or cancelled rides never divide by zero", () => {
        const empty = calculateFare(ride(900, 0), { status: "cancelled", viewerIsMember: false });
        assert.deepEqual(empty, { estimatedTotal: 900, perPerson: null, perPersonIfYouJoin: null });
        assert.equal(calculateFare(ride(900, 2), { status: "cancelled", viewerIsMember: false }).perPerson, null);
    });
});

describe("canSeePrivateDetails", () => {
    const ride = { members: [{ user: USER_A }], arrivalTime: at(-2 * HOUR) };

    test("current members until arrival + 24h (exclusive)", () => {
        assert.equal(canSeePrivateDetails(ride, USER_A, NOW), true);
        assert.equal(canSeePrivateDetails(ride, USER_A, at(22 * HOUR - 1)), true);
        assert.equal(canSeePrivateDetails(ride, USER_A, at(22 * HOUR)), false);
    });

    test("non-members never", () => {
        assert.equal(canSeePrivateDetails(ride, USER_B, NOW), false);
    });

    test("works with populated member references", () => {
        const populated = { members: [{ user: { _id: USER_A, displayName: "A" } }], arrivalTime: at(HOUR) };
        assert.equal(canSeePrivateDetails(populated, USER_A, NOW), true);
    });
});

describe("parseOffsetDateTime", () => {
    test("accepts IST and UTC forms of the same instant", () => {
        const ist = parseOffsetDateTime("2026-12-20T09:30:00+05:30");
        const utc = parseOffsetDateTime("2026-12-20T04:00:00Z");
        assert.equal(ist.toISOString(), "2026-12-20T04:00:00.000Z");
        assert.equal(ist.getTime(), utc.getTime());
    });

    test("accepts optional seconds, milliseconds and negative offsets", () => {
        assert.equal(parseOffsetDateTime("2026-12-20T09:30+05:30").toISOString(), "2026-12-20T04:00:00.000Z");
        assert.equal(parseOffsetDateTime("2026-12-20T09:30:15.5Z").toISOString(), "2026-12-20T09:30:15.500Z");
        assert.equal(parseOffsetDateTime("2026-12-20T00:00:00-03:00").toISOString(), "2026-12-20T03:00:00.000Z");
    });

    test("accepts 29 February only in leap years", () => {
        assert.ok(parseOffsetDateTime("2028-02-29T10:00:00+05:30"));
        assert.equal(parseOffsetDateTime("2027-02-29T10:00:00+05:30"), null);
    });

    for (const bad of [
        "2026-12-20T09:30:00", // no offset: ambiguous
        "2026-12-20",
        "2026-02-30T10:00:00+05:30",
        "2026-04-31T10:00:00+05:30",
        "2026-13-01T10:00:00+05:30",
        "2026-00-10T10:00:00+05:30",
        "2026-12-00T10:00:00+05:30",
        "2026-12-20T24:00:00+05:30",
        "2026-12-20T23:60:00+05:30",
        "2026-12-20T23:59:60+05:30",
        "2026-12-20T09:30:00+05:60",
        "2026-12-20T09:30:00+15:00",
        "2026-12-20 09:30:00+05:30",
        "20/12/2026 09:30",
        "tomorrow",
        "",
        1766200000000,
        null
    ]) {
        test(`rejects ${JSON.stringify(bad)}`, () => {
            assert.equal(parseOffsetDateTime(bad), null);
        });
    }
});

describe("restorePlusInOffset and toIstIso", () => {
    test("restores a '+' that a query string decoded as a space", () => {
        assert.equal(restorePlusInOffset("2026-12-20T09:30:00 05:30"), "2026-12-20T09:30:00+05:30");
        assert.equal(restorePlusInOffset("2026-12-20T09:30:00Z"), "2026-12-20T09:30:00Z");
    });

    test("formats UTC instants in IST", () => {
        assert.equal(toIstIso(new Date("2026-12-20T04:00:00Z")), "2026-12-20T09:30:00+05:30");
        assert.equal(toIstIso(new Date("2026-12-31T20:00:00Z")), "2027-01-01T01:30:00+05:30");
        assert.equal(toIstIso(null), null);
    });
});

describe("validateCreateRideInput", () => {
    const valid = (overrides = {}) => ({
        origin: "IIIT Kottayam",
        destination: "Pala",
        departureTime: toIstIso(at(DAY)),
        durationMinutes: 45,
        capacity: 3,
        pickupInstructions: "Main gate",
        ...overrides
    });

    function fieldErrors(input) {
        try {
            validateCreateRideInput(input, NOW);
        } catch (error) {
            assert.ok(error instanceof HttpError);
            assert.equal(error.statusCode, 400);
            assert.equal(error.code, "VALIDATION_ERROR");
            return error.details.fields;
        }
        assert.fail("expected a validation error");
    }

    const ok = (input) => validateCreateRideInput(input, NOW).value;

    test("accepts a valid ride and computes arrival on the server", () => {
        const value = ok(valid({ notes: "  Two bags each  ", estimatedFare: 450 }));
        assert.equal(value.origin.key, "iiit-kottayam");
        assert.equal(value.destination.key, "pala");
        assert.equal(value.departureTime.getTime(), at(DAY).getTime());
        assert.equal(value.arrivalTime.getTime(), at(DAY + 45 * MINUTE).getTime());
        assert.equal(value.notes, "Two bags each");
        assert.equal(value.estimatedFare, 450);
    });

    test("departure boundaries: 14 min rejected, 15 min accepted, 60 days accepted, 60 days + 1 min rejected", () => {
        assert.ok(fieldErrors(valid({ departureTime: toIstIso(at(14 * MINUTE)) })).departureTime);
        assert.ok(ok(valid({ departureTime: toIstIso(at(15 * MINUTE)) })));
        assert.ok(ok(valid({ departureTime: toIstIso(at(60 * DAY)) })));
        assert.ok(fieldErrors(valid({ departureTime: toIstIso(at(60 * DAY + MINUTE)) })).departureTime);
    });

    test("departure must have an explicit offset and be a real date", () => {
        assert.match(fieldErrors(valid({ departureTime: "2026-12-20T09:30:00" })).departureTime, /offset/);
        assert.ok(fieldErrors(valid({ departureTime: "2026-02-30T09:30:00+05:30" })).departureTime);
        assert.ok(fieldErrors(valid({ departureTime: 1766200000000 })).departureTime);
    });

    test("duration 15–480 whole minutes", () => {
        assert.ok(fieldErrors(valid({ durationMinutes: 14 })).durationMinutes);
        assert.ok(ok(valid({ durationMinutes: 15 })));
        assert.ok(ok(valid({ durationMinutes: 480 })));
        assert.ok(fieldErrors(valid({ durationMinutes: 481 })).durationMinutes);
        assert.ok(fieldErrors(valid({ durationMinutes: 30.5 })).durationMinutes);
        assert.ok(fieldErrors(valid({ durationMinutes: "60" })).durationMinutes);
    });

    test("capacity 2–6 including the creator", () => {
        assert.ok(fieldErrors(valid({ capacity: 1 })).capacity);
        assert.ok(ok(valid({ capacity: 2 })));
        assert.ok(ok(valid({ capacity: 6 })));
        assert.ok(fieldErrors(valid({ capacity: 7 })).capacity);
    });

    test("pickup instructions 5–300 characters (after trimming), required", () => {
        assert.ok(fieldErrors(valid({ pickupInstructions: "Gate" })).pickupInstructions);
        assert.ok(fieldErrors(valid({ pickupInstructions: "  Gate   " })).pickupInstructions);
        assert.ok(ok(valid({ pickupInstructions: "Gate1" })));
        assert.ok(ok(valid({ pickupInstructions: "x".repeat(300) })));
        assert.ok(fieldErrors(valid({ pickupInstructions: "x".repeat(301) })).pickupInstructions);
        assert.ok(fieldErrors(valid({ pickupInstructions: undefined })).pickupInstructions);
    });

    test("multi-line text keeps line breaks but rejects other control characters", () => {
        assert.equal(ok(valid({ pickupInstructions: "Main gate\r\nnear the ATM" })).pickupInstructions, "Main gate\nnear the ATM");
        assert.ok(fieldErrors(valid({ notes: "hi‮there" })).notes);
        assert.ok(fieldErrors(valid({ pickupInstructions: "Main\tgate" })).pickupInstructions);
    });

    test("notes optional, at most 300 characters", () => {
        assert.equal("notes" in ok(valid({ notes: "   " })), false);
        assert.ok(ok(valid({ notes: "x".repeat(300) })));
        assert.ok(fieldErrors(valid({ notes: "x".repeat(301) })).notes);
    });

    test("estimated fare optional, whole rupees 1–20000", () => {
        assert.equal("estimatedFare" in ok(valid({ estimatedFare: null })), false);
        for (const fare of [0, 20001, 1.5, "100", -5]) {
            assert.ok(fieldErrors(valid({ estimatedFare: fare })).estimatedFare, JSON.stringify(fare));
        }
        assert.ok(ok(valid({ estimatedFare: 1 })));
        assert.ok(ok(valid({ estimatedFare: 20000 })));
    });

    test("route rules", () => {
        assert.ok(fieldErrors(valid({ origin: "Pala", destination: "Kochi" })).route);
        assert.ok(fieldErrors(valid({ destination: "IIITK" })).destination);
        assert.ok(fieldErrors(valid({ origin: "Other" })).origin);
    });

    for (const field of ["members", "status", "createdBy", "arrivalTime", "activity", "organizer", "scheduleVersion", "_id"]) {
        test(`rejects client-supplied ${field}`, () => {
            assert.equal(fieldErrors(valid({ [field]: "x" }))[field], "Unknown field.");
        });
    }

    test("rejects non-object bodies", () => {
        assert.ok(fieldErrors([]).body);
    });

    test("warns (without rejecting) about contact details in public text", () => {
        const clean = validateCreateRideInput(valid({ notes: "Two bags, leaving after class" }), NOW);
        assert.deepEqual(clean.warnings, []);

        const phone = validateCreateRideInput(valid({ notes: "Call me on 98765 43210" }), NOW);
        assert.equal(phone.warnings.length, 1);
        assert.match(phone.warnings[0], /notes/);

        const email = validateCreateRideInput(valid({ notes: "mail asha@example.com" }), NOW);
        assert.equal(email.warnings.length, 1);

        const custom = validateCreateRideInput(valid({ destination: "Stop near +91-98765-43210" }), NOW);
        assert.equal(custom.warnings.length, 1);
        assert.match(custom.warnings[0], /destination/);
    });
});

describe("validateRideQuery", () => {
    const search = (overrides = {}) => ({
        origin: "IIIT Kottayam",
        destination: "Pala",
        preferredTime: "2026-12-20T09:30:00+05:30",
        ...overrides
    });

    function queryErrors(query) {
        try {
            validateRideQuery(query);
        } catch (error) {
            assert.equal(error.code, "VALIDATION_ERROR");
            return error.details.fields;
        }
        assert.fail("expected a validation error");
    }

    test("no parameters means browse", () => {
        assert.deepEqual(validateRideQuery({}), { mode: "browse" });
    });

    test("a full search with the default flexibility of 60 minutes", () => {
        const result = validateRideQuery(search());
        assert.equal(result.mode, "search");
        assert.equal(result.flexibilityMinutes, 60);
        assert.equal(result.preferredTime.toISOString(), "2026-12-20T04:00:00.000Z");
    });

    test("flexibility must be 30, 60, 120 or 240", () => {
        for (const ok of ["30", "60", "120", "240"]) {
            assert.equal(validateRideQuery(search({ flexibility: ok })).flexibilityMinutes, Number(ok));
        }
        for (const bad of ["45", "0", "60abc", "-60", ""]) {
            assert.ok(queryErrors(search({ flexibility: bad })).flexibility, bad);
        }
    });

    test("partial searches are rejected", () => {
        assert.ok(queryErrors({ origin: "IIIT Kottayam" }).destination);
        assert.ok(queryErrors({ origin: "IIIT Kottayam", destination: "Pala" }).preferredTime);
    });

    test("invalid times and routes are rejected", () => {
        assert.ok(queryErrors(search({ preferredTime: "2026-12-20T09:30:00" })).preferredTime);
        assert.ok(queryErrors(search({ preferredTime: "2026-02-30T09:30:00Z" })).preferredTime);
        assert.ok(queryErrors(search({ origin: "Pala", destination: "Kochi" })).route);
    });

    test("restores '+' in the offset when it arrives as a space", () => {
        const result = validateRideQuery(search({ preferredTime: "2026-12-20T09:30:00 05:30" }));
        assert.equal(result.preferredTime.toISOString(), "2026-12-20T04:00:00.000Z");
    });

    test("unknown and repeated parameters are rejected", () => {
        assert.equal(queryErrors(search({ sort: "fare" })).sort, "Unknown field.");
        assert.ok(queryErrors(search({ origin: ["IIIT Kottayam", "Pala"] })).origin);
        assert.equal(queryErrors({ status: "cancelled" }).status, "Unknown field.");
    });
});

describe("Ride model invariants (in memory)", () => {
    const base = (overrides = {}) =>
        new Ride({
            origin: { key: "iiit-kottayam", name: "IIIT Kottayam", isCustom: false },
            destination: { key: "pala", name: "Pala", isCustom: false },
            departureTime: at(DAY),
            durationMinutes: 60,
            arrivalTime: at(DAY + HOUR),
            capacity: 2,
            members: [{ user: USER_A, joinedAt: NOW }],
            createdBy: USER_A,
            pickupInstructions: "Main gate",
            activity: [{ type: "created", user: USER_A, at: NOW }],
            ...overrides
        });

    async function errorsOf(doc) {
        try {
            await doc.validate();
            return undefined;
        } catch (error) {
            return error.errors;
        }
    }

    test("a valid active ride passes", async () => {
        assert.equal(await errorsOf(base()), undefined);
    });

    test("active rides need 1..capacity members", async () => {
        assert.ok((await errorsOf(base({ members: [] }))).members);
        const three = [USER_A, USER_B, "64b7f0c2a1b2c3d4e5f60733"].map((user) => ({ user, joinedAt: NOW }));
        assert.ok((await errorsOf(base({ members: three }))).members);
    });

    test("cancelled rides may have zero members", async () => {
        const cancelled = base({ status: "cancelled", members: [], cancellation: { at: NOW, by: USER_A, reason: "Last member left" } });
        assert.equal(await errorsOf(cancelled), undefined);
    });

    test("cancelled rides need cancellation details", async () => {
        assert.ok((await errorsOf(base({ status: "cancelled", members: [] }))).cancellation);
    });

    test("a student cannot be a member twice", async () => {
        const dup = [{ user: USER_A, joinedAt: NOW }, { user: USER_A, joinedAt: NOW }];
        assert.ok((await errorsOf(base({ members: dup }))).members);
    });

    test("arrival must equal departure + duration", async () => {
        assert.ok((await errorsOf(base({ arrivalTime: at(DAY + 2 * HOUR) }))).arrivalTime);
    });

    test("pickup instructions are excluded from queries by default", () => {
        assert.equal(Ride.schema.path("pickupInstructions").options.select, false);
    });

    test("route-search and member-schedule indexes are declared", () => {
        const keys = Ride.schema.indexes().map(([fields]) => Object.keys(fields).join(","));
        assert.ok(keys.includes("origin.key,destination.key,status,departureTime"));
        assert.ok(keys.includes("members.user,status,departureTime,arrivalTime"));
        assert.ok(keys.includes("status,departureTime"));
    });

    test("no stored organizer, occupancy or open/full status fields", () => {
        for (const field of ["organizer", "organizerId", "occupancy", "seatsLeft", "memberCount"]) {
            assert.equal(Ride.schema.path(field), undefined, field);
        }
        assert.deepEqual(Ride.schema.path("status").enumValues, ["active", "cancelled"]);
    });
});
