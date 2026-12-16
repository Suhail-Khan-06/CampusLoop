import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
    validateLogin,
    validateRegistration,
    validateProfile,
    resolveLocationChoice,
    validateSearch,
    validateRideForm,
    contactWarnings,
    validateReason,
    looksLikeContactInfo
} from "./validation.js";

const locations = [
    { id: "iiit-kottayam", name: "IIIT Kottayam", aliases: ["iiit", "campus"] },
    { id: "kottayam-railway-station", name: "Kottayam Railway Station", aliases: ["ktym", "kottayam station"] },
    { id: "kochi", name: "Kochi", aliases: ["cochin"] }
];
const ctx = { locations, campusId: "iiit-kottayam", now: new Date("2026-12-20T04:00:00.000Z") }; // 09:30 IST

function rideForm(overrides = {}) {
    return {
        origin: { id: "iiit-kottayam", custom: "" },
        destination: { id: "kottayam-railway-station", custom: "" },
        departureLocal: "2026-12-21T09:30",
        durationHours: "1",
        durationMinutes: "0",
        capacity: "4",
        pickupInstructions: "Main gate",
        notes: "",
        estimatedFare: "",
        ...overrides
    };
}

describe("account forms", () => {
    test("login requires email and password and normalises the email", () => {
        assert.deepEqual(validateLogin({ email: "", password: "" }).errors, { email: "Email is required.", password: "Password is required." });
        assert.equal(validateLogin({ email: " Asha@Example.COM ", password: "x" }).value.email, "asha@example.com");
    });

    test("registration mirrors the backend limits", () => {
        const ok = validateRegistration({ displayName: " Asha ", email: "asha@example.com", password: "correct horse", contact: "" });
        assert.equal(ok.ok, true);
        assert.deepEqual(ok.value, { displayName: "Asha", email: "asha@example.com", password: "correct horse" });

        const bad = validateRegistration({ displayName: "A", email: "nope", password: "short", contact: "x".repeat(101) });
        assert.deepEqual(Object.keys(bad.errors).sort(), ["contact", "displayName", "email", "password"]);
    });

    test("passwords are measured in UTF-8 bytes (72 max) and never trimmed", () => {
        assert.equal(validateRegistration({ displayName: "Asha", email: "a@b.co", password: "a".repeat(72) }).ok, true);
        assert.ok(validateRegistration({ displayName: "Asha", email: "a@b.co", password: "a".repeat(73) }).errors.password);
        assert.ok(validateRegistration({ displayName: "Asha", email: "a@b.co", password: "é".repeat(37) }).errors.password); // 74 bytes
        assert.equal(validateRegistration({ displayName: "Asha", email: "a@b.co", password: "  spaced  " }).value.password, "  spaced  ");
    });

    test("profile: empty contact is sent as null (removes it)", () => {
        assert.deepEqual(validateProfile({ displayName: "Asha", contact: "   " }).value, { displayName: "Asha", contact: null });
        assert.deepEqual(validateProfile({ displayName: "Asha", contact: " 98470 " }).value, { displayName: "Asha", contact: "98470" });
        assert.ok(validateProfile({ displayName: "Bad‮name", contact: "" }).errors.displayName);
    });
});

describe("locations", () => {
    test("predefined choices send their id", () => {
        assert.deepEqual(resolveLocationChoice({ id: "kochi" }, locations), {
            value: { key: "kochi", name: "Kochi", isCustom: false },
            apiValue: "kochi"
        });
    });

    test("Other text that matches an alias resolves to the predefined location", () => {
        assert.equal(resolveLocationChoice({ id: "other", custom: "  Cochin " }, locations).value.key, "kochi");
    });

    test("custom places are normalised; 'Other' itself and bad lengths are rejected", () => {
        assert.deepEqual(resolveLocationChoice({ id: "other", custom: "  Pala   Town " }, locations).value, {
            key: "custom:pala town",
            name: "Pala Town",
            isCustom: true
        });
        assert.ok(resolveLocationChoice({ id: "other", custom: "other" }, locations).error);
        assert.ok(resolveLocationChoice({ id: "other", custom: "x" }, locations).error);
        assert.ok(resolveLocationChoice({ id: "other", custom: "" }, locations).error);
        assert.ok(resolveLocationChoice({ id: "" }, locations).error);
    });
});

describe("search form", () => {
    test("builds URLSearchParams with an explicit IST offset (the + is encoded)", () => {
        const result = validateSearch(
            { origin: { id: "iiit-kottayam" }, destination: { id: "other", custom: "Pala & Co" }, preferredLocal: "2026-12-21T09:30", flexibility: "120" },
            ctx
        );
        assert.equal(result.ok, true);
        assert.equal(result.params.get("preferredTime"), "2026-12-21T09:30:00+05:30");
        assert.equal(result.params.get("destination"), "Pala & Co");
        assert.equal(result.params.toString(), "origin=iiit-kottayam&destination=Pala+%26+Co&preferredTime=2026-12-21T09%3A30%3A00%2B05%3A30&flexibility=120");
    });

    test("route rules and required fields", () => {
        const sameEnds = validateSearch({ origin: { id: "kochi" }, destination: { id: "kochi" }, preferredLocal: "2026-12-21T09:30" }, ctx);
        assert.equal(sameEnds.errors.destination, "Origin and destination must be different.");
        const noCampus = validateSearch({ origin: { id: "kochi" }, destination: { id: "kottayam-railway-station" }, preferredLocal: "2026-12-21T09:30" }, ctx);
        assert.equal(noCampus.errors.destination, "One end of the ride must be IIIT Kottayam.");
        const missing = validateSearch({ origin: { id: "" }, destination: { id: "" }, preferredLocal: "" }, ctx);
        assert.deepEqual(Object.keys(missing.errors).sort(), ["destination", "origin", "preferredTime"]);
    });

    // ctx.now is 2026-12-20 09:30 IST.
    const route = { origin: { id: "iiit-kottayam" }, destination: { id: "kottayam-railway-station" } };

    test("a window that has entirely ended is rejected with a clear message", () => {
        // 08:00 IST ± 60 min ends at 09:00 IST, before now.
        const past = validateSearch({ ...route, preferredLocal: "2026-12-20T08:00", flexibility: "60" }, ctx);
        assert.equal(past.ok, false);
        assert.equal(past.errors.preferredTime, "That time is already past, even allowing ±60 minutes flexibility. Choose a later time (IST).");
        // A date days ago is rejected too.
        assert.equal(validateSearch({ ...route, preferredLocal: "2026-12-01T10:00", flexibility: "240" }, ctx).ok, false);
    });

    test("boundary: a window ending exactly now is rejected; one ending a minute later is accepted", () => {
        // 08:30 IST + 60 min = 09:30 IST = now.
        assert.equal(validateSearch({ ...route, preferredLocal: "2026-12-20T08:30", flexibility: "60" }, ctx).ok, false);
        assert.equal(validateSearch({ ...route, preferredLocal: "2026-12-20T08:31", flexibility: "60" }, ctx).ok, true);
    });

    test("a partly past window is allowed, and wider flexibility can keep it open", () => {
        // 09:00 IST ± 60 min runs until 10:00 IST.
        assert.equal(validateSearch({ ...route, preferredLocal: "2026-12-20T09:00", flexibility: "60" }, ctx).ok, true);
        // 07:00 IST: ± 120 min ends at 09:00 (past), ± 240 min ends at 11:00 (open).
        assert.equal(validateSearch({ ...route, preferredLocal: "2026-12-20T07:00", flexibility: "120" }, ctx).ok, false);
        assert.equal(validateSearch({ ...route, preferredLocal: "2026-12-20T07:00", flexibility: "240" }, ctx).ok, true);
    });
});

describe("offer-a-ride form", () => {
    test("builds the exact POST /api/rides body", () => {
        const result = validateRideForm(rideForm({ notes: "  Two bags  ", estimatedFare: "300", durationHours: "1", durationMinutes: "30" }), ctx);
        assert.equal(result.ok, true);
        assert.deepEqual(result.body, {
            origin: "iiit-kottayam",
            destination: "kottayam-railway-station",
            departureTime: "2026-12-21T09:30:00+05:30",
            durationMinutes: 90,
            capacity: 4,
            pickupInstructions: "Main gate",
            notes: "Two bags",
            estimatedFare: 300
        });
    });

    test("optional notes and fare are omitted when empty", () => {
        const { body } = validateRideForm(rideForm(), ctx);
        assert.equal("notes" in body, false);
        assert.equal("estimatedFare" in body, false);
    });

    test("departure must be 15 minutes to 60 days ahead", () => {
        assert.ok(validateRideForm(rideForm({ departureLocal: "2026-12-20T09:44" }), ctx).errors.departureTime);
        assert.equal(validateRideForm(rideForm({ departureLocal: "2026-12-20T09:45" }), ctx).ok, true);
        assert.equal(validateRideForm(rideForm({ departureLocal: "2027-02-18T09:30" }), ctx).ok, true);
        assert.ok(validateRideForm(rideForm({ departureLocal: "2027-02-18T09:31" }), ctx).errors.departureTime);
        assert.ok(validateRideForm(rideForm({ departureLocal: "" }), ctx).errors.departureTime);
    });

    test("duration 15–480 minutes, capacity 2–6, pickup 5–300, notes ≤ 300, fare 1–20000", () => {
        assert.ok(validateRideForm(rideForm({ durationHours: "0", durationMinutes: "14" }), ctx).errors.durationMinutes);
        assert.equal(validateRideForm(rideForm({ durationHours: "8", durationMinutes: "0" }), ctx).ok, true);
        assert.ok(validateRideForm(rideForm({ durationHours: "8", durationMinutes: "1" }), ctx).errors.durationMinutes);
        assert.ok(validateRideForm(rideForm({ durationMinutes: "60" }), ctx).errors.durationMinutes);
        assert.ok(validateRideForm(rideForm({ capacity: "1" }), ctx).errors.capacity);
        assert.ok(validateRideForm(rideForm({ capacity: "7" }), ctx).errors.capacity);
        assert.ok(validateRideForm(rideForm({ pickupInstructions: "Gate" }), ctx).errors.pickupInstructions);
        assert.ok(validateRideForm(rideForm({ pickupInstructions: "x".repeat(301) }), ctx).errors.pickupInstructions);
        assert.ok(validateRideForm(rideForm({ notes: "x".repeat(301) }), ctx).errors.notes);
        assert.ok(validateRideForm(rideForm({ estimatedFare: "0" }), ctx).errors.estimatedFare);
        assert.ok(validateRideForm(rideForm({ estimatedFare: "12.5" }), ctx).errors.estimatedFare);
        assert.ok(validateRideForm(rideForm({ estimatedFare: "20001" }), ctx).errors.estimatedFare);
    });

    test("contact-information warnings for notes and custom locations (non-blocking)", () => {
        const warnings = contactWarnings(rideForm({ notes: "Call 98470 12345", destination: { id: "other", custom: "asha@example.com" } }));
        assert.equal(warnings.length, 2);
        assert.deepEqual(contactWarnings(rideForm({ notes: "Two bags" })), []);
        assert.equal(looksLikeContactInfo("+91 (98470) 12-345"), true);
        assert.equal(looksLikeContactInfo("Gate 4, 9 am"), false);
    });
});

describe("withdrawal reason", () => {
    test("required, trimmed, at most 300 characters", () => {
        assert.equal(validateReason("   ").ok, false);
        assert.deepEqual(validateReason("  Exam moved  "), { ok: true, reason: "Exam moved" });
        assert.equal(validateReason("x".repeat(300)).ok, true);
        assert.equal(validateReason("x".repeat(301)).ok, false);
        assert.equal(validateReason("bad\u0000").ok, false);
    });
});
