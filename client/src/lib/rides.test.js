import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
    joinEligibility,
    withdrawalContext,
    privateDetailsOf,
    withoutPrivate,
    actionErrorMessage,
    shouldRefreshAfter,
    fareSummary,
    statusLabel,
    JOIN_ACKNOWLEDGEMENT
} from "./rides.js";

const NOW = new Date("2026-12-20T04:00:00.000Z");
const MIN = 60 * 1000;

function ride(overrides = {}) {
    const { viewer, ...rest } = overrides;
    return {
        id: "r1",
        status: "open",
        departureTime: new Date(NOW.getTime() + 3 * 60 * MIN).toISOString(),
        occupancy: 2,
        capacity: 4,
        seatsLeft: 2,
        fare: { estimatedTotal: 300, perPerson: 150, perPersonIfYouJoin: 100 },
        viewer: { isMember: false, isOrganizer: false, hasScheduleConflict: false, ...viewer },
        ...rest
    };
}

describe("joinEligibility", () => {
    test("only open rides you are not in and that don't clash can be joined", () => {
        assert.deepEqual(joinEligibility(ride()), { canJoin: true, reason: null });
    });

    for (const [name, overrides] of [
        ["full", { status: "full" }],
        ["departed", { status: "departed" }],
        ["cancelled", { status: "cancelled" }],
        ["already joined", { viewer: { isMember: true } }],
        ["schedule conflict", { viewer: { hasScheduleConflict: true } }]
    ]) {
        test(`not offered when ${name}`, () => {
            const result = joinEligibility(ride(overrides));
            assert.equal(result.canJoin, false);
            assert.ok(result.reason);
        });
    }

    test("the acknowledgement text matches docs/API.md", () => {
        assert.equal(
            JOIN_ACKNOWLEDGEMENT,
            "I understand that joining is a coordination commitment with other students, not a guaranteed taxi reservation."
        );
    });
});

describe("withdrawalContext", () => {
    const member = (overrides = {}) => ride({ ...overrides, viewer: { isMember: true, ...overrides.viewer } });
    const departingIn = (minutes, overrides = {}) =>
        member({ departureTime: new Date(NOW.getTime() + minutes * MIN).toISOString(), ...overrides });

    test("non-members get no withdrawal option", () => {
        assert.equal(withdrawalContext(ride(), NOW).canWithdraw, false);
    });

    test("late warning from 60 minutes (inclusive) before departure", () => {
        assert.equal(withdrawalContext(departingIn(61), NOW).isLate, false);
        assert.equal(withdrawalContext(departingIn(60), NOW).isLate, true);
        assert.equal(withdrawalContext(departingIn(1), NOW).isLate, true);
    });

    test("no withdrawal at or after departure, or for cancelled rides", () => {
        assert.equal(withdrawalContext(departingIn(0), NOW).canWithdraw, false);
        assert.equal(withdrawalContext(departingIn(-5), NOW).canWithdraw, false);
        assert.equal(withdrawalContext(member({ status: "departed" }), NOW).canWithdraw, false);
        assert.equal(withdrawalContext(member({ status: "cancelled" }), NOW).canWithdraw, false);
    });

    test("organizer handover and final-member cancellation warnings", () => {
        const organizerWithOthers = withdrawalContext(member({ viewer: { isOrganizer: true }, occupancy: 3 }), NOW);
        assert.equal(organizerWithOthers.isOrganizerHandover, true);
        assert.equal(organizerWithOthers.isFinalMember, false);

        const lastOne = withdrawalContext(member({ viewer: { isOrganizer: true }, occupancy: 1 }), NOW);
        assert.equal(lastOne.isOrganizerHandover, false);
        assert.equal(lastOne.isFinalMember, true);

        const participant = withdrawalContext(member({ occupancy: 3 }), NOW);
        assert.equal(participant.isOrganizerHandover, false);
        assert.equal(participant.isFinalMember, false);
    });
});

describe("private data display and removal", () => {
    const privateBlock = { pickupInstructions: "Gate 2", members: [], activity: [], accessUntil: "2026-12-21T05:00:00.000Z" };
    const response = { privateAccess: true, ride: { ...ride(), private: privateBlock } };

    test("shown only when privateAccess is true and the block exists", () => {
        assert.equal(privateDetailsOf(response, "r1", NOW), privateBlock);
        assert.equal(privateDetailsOf({ ...response, privateAccess: false }, "r1", NOW), null);
        assert.equal(privateDetailsOf({ privateAccess: true, ride: ride() }, "r1", NOW), null);
        assert.equal(privateDetailsOf(null, "r1", NOW), null);
    });

    test("never shown for a different ride (stale state from a previous page)", () => {
        assert.equal(privateDetailsOf(response, "r2", NOW), null);
    });

    test("hidden once the access window has passed", () => {
        assert.equal(privateDetailsOf(response, "r1", new Date("2026-12-21T04:59:59.999Z")), privateBlock);
        assert.equal(privateDetailsOf(response, "r1", new Date("2026-12-21T05:00:00.000Z")), null);
        assert.equal(privateDetailsOf({ privateAccess: true, ride: { ...ride(), private: { ...privateBlock, accessUntil: undefined } } }, "r1", NOW), null);
    });

    test("withoutPrivate drops the private block and the access flag", () => {
        const stripped = withoutPrivate(response);
        assert.equal(stripped.privateAccess, false);
        assert.equal("private" in stripped.ride, false);
        assert.equal(privateDetailsOf(stripped, "r1", NOW), null);
        assert.equal(response.ride.private, privateBlock, "the original object is not mutated");
    });
});

describe("messages and labels", () => {
    test("concurrent-change errors get clear messages and trigger a refresh", () => {
        for (const code of ["RIDE_FULL", "RIDE_UNAVAILABLE", "SCHEDULE_CONFLICT", "RIDE_CANCELLED"]) {
            assert.ok(actionErrorMessage({ code, status: 409, message: "x" }).length > 10);
            assert.equal(shouldRefreshAfter({ code, status: 409 }), true);
        }
        assert.equal(actionErrorMessage({ code: "SOMETHING_NEW", message: "Server says no." }), "Server says no.");
        assert.equal(shouldRefreshAfter({ code: "VALIDATION_ERROR", status: 400 }), false);
    });

    test("departed is never described as completed", () => {
        assert.equal(statusLabel("departed"), "Departed");
    });

    test("fare summary uses the right share for members and non-members", () => {
        assert.equal(fareSummary(ride()), "≈ ₹100 each if you join (₹300 total)");
        assert.equal(fareSummary(ride({ viewer: { isMember: true } })), "≈ ₹150 each (₹300 total)");
        assert.equal(fareSummary(ride({ fare: { estimatedTotal: null, perPerson: null, perPersonIfYouJoin: null } })), "No fare estimate");
        assert.equal(fareSummary(ride({ status: "cancelled", fare: { estimatedTotal: 400, perPerson: null, perPersonIfYouJoin: null } })), "₹400 total");
    });
});
