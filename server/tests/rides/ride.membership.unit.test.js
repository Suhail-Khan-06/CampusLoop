// Pure membership rules: withdrawal timing and join/leave/my-rides input validation.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");

const { classifyWithdrawal } = require("../../src/modules/rides/ride.domain");
const {
    validateJoinInput,
    validateWithdrawalInput,
    validateMyRidesQuery
} = require("../../src/modules/rides/ride.validation");

const MINUTE = 60 * 1000;
const now = new Date("2026-12-20T04:00:00.000Z");
const at = (ms) => new Date(now.getTime() + ms);

function expectValidationError(fn, field) {
    assert.throws(fn, (err) => {
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        if (field) assert.ok(Object.hasOwn(err.details.fields, field), `expected an error for ${field}`);
        return true;
    });
}

describe("classifyWithdrawal (exact boundaries)", () => {
    test("more than 60 minutes before departure is on time", () => {
        assert.equal(classifyWithdrawal(at(61 * MINUTE), now), "on_time");
        assert.equal(classifyWithdrawal(at(60 * MINUTE + 1), now), "on_time");
    });

    test("exactly 60 minutes before departure is late", () => {
        assert.equal(classifyWithdrawal(at(60 * MINUTE), now), "late");
    });

    test("between departure and 60 minutes before is late", () => {
        assert.equal(classifyWithdrawal(at(59 * MINUTE), now), "late");
        assert.equal(classifyWithdrawal(at(1 * MINUTE), now), "late");
        assert.equal(classifyWithdrawal(at(1), now), "late");
    });

    test("at or after departure is too late (rejected)", () => {
        assert.equal(classifyWithdrawal(at(0), now), "too_late");
        assert.equal(classifyWithdrawal(at(-1), now), "too_late");
        assert.equal(classifyWithdrawal(at(-60 * MINUTE), now), "too_late");
    });
});

describe("validateJoinInput", () => {
    test("accepts exactly { acknowledgeCoordinationOnly: true }", () => {
        assert.doesNotThrow(() => validateJoinInput({ acknowledgeCoordinationOnly: true }));
    });

    test("the acknowledgement must be the boolean true", () => {
        for (const value of [undefined, false, "true", 1, null]) {
            expectValidationError(() => validateJoinInput({ acknowledgeCoordinationOnly: value }), "acknowledgeCoordinationOnly");
        }
        expectValidationError(() => validateJoinInput({}), "acknowledgeCoordinationOnly");
    });

    test("unknown fields are rejected (no client-chosen membership data)", () => {
        expectValidationError(() => validateJoinInput({ acknowledgeCoordinationOnly: true, userId: "x" }), "userId");
        expectValidationError(() => validateJoinInput({ acknowledgeCoordinationOnly: true, joinedAt: "x" }), "joinedAt");
    });

    test("non-object bodies are rejected", () => {
        for (const body of [null, undefined, [], "yes", true]) {
            expectValidationError(() => validateJoinInput(body), "body");
        }
    });
});

describe("validateWithdrawalInput", () => {
    test("returns the trimmed reason", () => {
        assert.deepEqual(validateWithdrawalInput({ reason: "  Exam rescheduled.  " }), { reason: "Exam rescheduled." });
    });

    test("reason is required and must not be blank", () => {
        for (const reason of [undefined, null, "", "   ", "\n\n"]) {
            expectValidationError(() => validateWithdrawalInput({ reason }), "reason");
        }
    });

    test("reason must be a string", () => {
        for (const reason of [42, true, ["a"], { text: "a" }]) {
            expectValidationError(() => validateWithdrawalInput({ reason }), "reason");
        }
    });

    test("1 and 300 characters are accepted, 301 is rejected", () => {
        assert.equal(validateWithdrawalInput({ reason: "x" }).reason, "x");
        assert.equal(validateWithdrawalInput({ reason: "x".repeat(300) }).reason.length, 300);
        expectValidationError(() => validateWithdrawalInput({ reason: "x".repeat(301) }), "reason");
    });

    test("line breaks are allowed; other control and invisible characters are not", () => {
        assert.equal(validateWithdrawalInput({ reason: "Line one\r\nLine two" }).reason, "Line one\nLine two");
        expectValidationError(() => validateWithdrawalInput({ reason: "bad\u0000reason" }), "reason");
        expectValidationError(() => validateWithdrawalInput({ reason: "bad‮reason" }), "reason");
    });

    test("unknown fields and non-object bodies are rejected", () => {
        expectValidationError(() => validateWithdrawalInput({ reason: "ok", isLate: false }), "isLate");
        expectValidationError(() => validateWithdrawalInput(null), "body");
    });
});

describe("validateMyRidesQuery", () => {
    test("defaults to upcoming", () => {
        assert.deepEqual(validateMyRidesQuery({}), { view: "upcoming" });
    });

    test("accepts upcoming and past", () => {
        assert.deepEqual(validateMyRidesQuery({ view: "upcoming" }), { view: "upcoming" });
        assert.deepEqual(validateMyRidesQuery({ view: "past" }), { view: "past" });
    });

    test("rejects other views, repeated values and unknown parameters", () => {
        expectValidationError(() => validateMyRidesQuery({ view: "completed" }), "view");
        expectValidationError(() => validateMyRidesQuery({ view: ["past", "upcoming"] }), "view");
        expectValidationError(() => validateMyRidesQuery({ status: "active" }), "status");
    });
});
