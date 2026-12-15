// Location normalisation, aliases and route rules. No database.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const {
    PREDEFINED_LOCATIONS,
    normalizeLocationText,
    resolveLocation,
    validateRoute
} = require("../../src/modules/locations/locations");
const { createTestApp } = require("../helpers/testApp");

const keyOf = (text) => resolveLocation(text).value?.key;

describe("normalizeLocationText", () => {
    test("trims, collapses whitespace and lowercases", () => {
        assert.equal(normalizeLocationText("   Kottayam \t  Railway\n Station  "), "kottayam railway station");
    });

    test("applies Unicode NFKC (e.g. full-width letters)", () => {
        assert.equal(normalizeLocationText("ＰＡＬＡ"), "pala");
    });
});

describe("predefined locations and aliases", () => {
    test("every id, name and alias resolves to its own location", () => {
        for (const location of PREDEFINED_LOCATIONS) {
            for (const text of [location.id, location.name, ...location.aliases]) {
                assert.equal(keyOf(text), location.id, text);
                assert.equal(keyOf(`  ${text.toUpperCase()}  `), location.id, `${text} (upper case, padded)`);
            }
        }
    });

    test("resolved predefined locations use the canonical name", () => {
        assert.deepEqual(resolveLocation("  palai ").value, { key: "pala", name: "Pala", isCustom: false });
    });

    test("Kochi city and Cochin International Airport are distinct", () => {
        for (const text of ["Kochi", "kochi city", "Cochin"]) assert.equal(keyOf(text), "kochi", text);
        for (const text of ["Cochin International Airport", "Kochi Airport", "CIAL", "COK"]) {
            assert.equal(keyOf(text), "cochin-airport", text);
        }
    });

    test("no fuzzy matching: near-misses become custom locations", () => {
        for (const text of ["Kotayam", "Pala bus stand", "Kochi Airprt"]) {
            const { value } = resolveLocation(text);
            assert.equal(value.isCustom, true, text);
        }
    });
});

describe("custom locations", () => {
    test("are normalised for matching and keep a tidy display name", () => {
        assert.deepEqual(resolveLocation("  Kumaranalloor    Junction ").value, {
            key: "custom:kumaranalloor junction",
            name: "Kumaranalloor Junction",
            isCustom: true
        });
        assert.equal(keyOf("KUMARANALLOOR junction"), "custom:kumaranalloor junction");
    });

    test('"Other" is not a location', () => {
        assert.match(resolveLocation("Other").error, /place name/);
        assert.ok(resolveLocation(" other ").error);
    });

    test("length limits 2–80 characters", () => {
        assert.ok(resolveLocation("A").error);
        assert.equal(resolveLocation("Ab").value.isCustom, true);
        assert.equal(resolveLocation("x".repeat(80)).value.isCustom, true);
        assert.ok(resolveLocation("x".repeat(81)).error);
    });

    test("control and invisible characters are rejected", () => {
        assert.ok(resolveLocation("Bus‮stand").error);
        assert.ok(resolveLocation("Bus\u0000stand").error);
    });

    test("missing and non-string values are rejected", () => {
        for (const value of [undefined, null, "", "   ", 42, ["Pala"], { name: "Pala" }]) {
            assert.ok(resolveLocation(value).error, JSON.stringify(value));
        }
    });
});

describe("validateRoute", () => {
    const loc = (text) => resolveLocation(text).value;

    test("one end must be IIIT Kottayam (either direction)", () => {
        assert.deepEqual(validateRoute(loc("IIIT Kottayam"), loc("Pala")), {});
        assert.deepEqual(validateRoute(loc("Pala"), loc("IIITK")), {});
        assert.deepEqual(validateRoute(loc("IIIT Kottayam"), loc("Some Custom Place")), {});
        assert.ok(validateRoute(loc("Pala"), loc("Kochi")).route);
    });

    test("origin and destination must differ (after aliases)", () => {
        assert.ok(validateRoute(loc("IIIT Kottayam"), loc("iiitk")).destination);
    });
});

describe("GET /api/locations", () => {
    test("is public and lists locations, Other and contact-information guidance", async () => {
        const res = await request(createTestApp()).get("/api/locations");

        assert.equal(res.status, 200);
        assert.equal(res.body.campusLocationId, "iiit-kottayam");
        const ids = res.body.locations.map((l) => l.id);
        assert.deepEqual(ids, [
            "iiit-kottayam",
            "pala",
            "kottayam-town",
            "kottayam-railway-station",
            "ettumanoor-railway-station",
            "kochi",
            "cochin-airport",
            "ernakulam-junction",
            "other"
        ]);
        assert.equal(res.body.locations.find((l) => l.id === "other").requiresCustomName, true);
        assert.match(res.body.guidance.customLocation, /contact details/);
        assert.match(res.body.guidance.publicNotes, /contact details/);
    });
});
