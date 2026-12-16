// PATCH /api/users/me integration tests against the isolated in-memory replica set.
const { test, describe, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { startTestDatabase } = require("../helpers/testDb");
const { createTestApp, getSessionToken, sessionCookieHeader } = require("../helpers/testApp");
const { User } = require("../../src/modules/users/user.model");
const { registerVerified } = require("../helpers/verifiedRegistration");

let db;
let app;
let cookie;
let userId;

before(async () => {
    db = await startTestDatabase();
    app = createTestApp();
});

after(async () => {
    await db?.stop();
});

beforeEach(async () => {
    await db.clear();
    const res = await registerVerified(app, {
        displayName: "Asha Nair",
        email: "asha@iiitkottayam.ac.in",
        password: "correct horse battery",
        contact: "98765 43210"
    });
    assert.equal(res.status, 201);
    userId = res.body.user.id;
    cookie = sessionCookieHeader(getSessionToken(res));
});

const patchMe = (body, withCookie = true) => {
    const req = request(app).patch("/api/users/me");
    return (withCookie ? req.set("Cookie", cookie) : req).send(body);
};

async function storedUser() {
    return User.findById(userId).select("+passwordHash").lean();
}

describe("PATCH /api/users/me", () => {
    test("requires authentication", async () => {
        const res = await patchMe({ displayName: "Hacker" }, false);
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, "UNAUTHENTICATED");
        assert.equal((await storedUser()).displayName, "Asha Nair");
    });

    test("updates and trims displayName and contact", async () => {
        const res = await patchMe({ displayName: "  Asha N.  ", contact: "  hostel B-12  " });

        assert.equal(res.status, 200);
        assert.equal(res.body.user.displayName, "Asha N.");
        assert.equal(res.body.user.contact, "hostel B-12");
        assert.doesNotMatch(res.text, /passwordHash|\$2[aby]\$/);

        const stored = await storedUser();
        assert.equal(stored.displayName, "Asha N.");
        assert.equal(stored.contact, "hostel B-12");
    });

    test("updating only one field leaves the other unchanged", async () => {
        const res = await patchMe({ displayName: "Asha N." });
        assert.equal(res.status, 200);
        assert.equal(res.body.user.contact, "98765 43210");
    });

    for (const contact of [null, "", "   "]) {
        test(`contact ${JSON.stringify(contact)} removes the contact`, async () => {
            const res = await patchMe({ contact });
            assert.equal(res.status, 200);
            assert.equal("contact" in res.body.user, false);
            assert.equal("contact" in (await storedUser()), false);
        });
    }

    test("an empty update is rejected", async () => {
        const res = await patchMe({});
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, "VALIDATION_ERROR");
        assert.ok(res.body.error.details.fields.body);
    });

    test("a non-object body is rejected", async () => {
        const res = await patchMe(["displayName"]);
        assert.equal(res.status, 400);
        assert.ok(res.body.error.details.fields.body);
    });

    test("invalid values are rejected and nothing changes", async () => {
        for (const body of [
            { displayName: "A" },
            { displayName: "a".repeat(81) },
            { displayName: null },
            { displayName: 42 },
            { displayName: "Asha\nNair" },
            { displayName: "Asha‮riaн" },
            { contact: "x".repeat(101) },
            { contact: 9876543210 },
            { contact: "call\u0000me" }
        ]) {
            const res = await patchMe(body);
            assert.equal(res.status, 400, JSON.stringify(body));
            assert.equal(res.body.error.code, "VALIDATION_ERROR");
        }
        const stored = await storedUser();
        assert.equal(stored.displayName, "Asha Nair");
        assert.equal(stored.contact, "98765 43210");
    });

    test("email, password, IDs and internal fields cannot be changed", async () => {
        const before = await storedUser();

        for (const [field, value] of [
            ["email", "attacker@example.com"],
            ["password", "new password 123"],
            ["passwordHash", "$2b$10$attackerhashattackerhashattackerhashattackerha"],
            ["scheduleVersion", 999],
            ["_id", "000000000000000000000000"],
            ["id", "000000000000000000000000"],
            ["createdAt", "2000-01-01T00:00:00.000Z"],
            ["role", "admin"]
        ]) {
            // Combined with a valid change, to prove nothing is partially applied.
            const res = await patchMe({ displayName: "Changed Name", [field]: value });
            assert.equal(res.status, 400, field);
            assert.equal(res.body.error.details.fields[field], "Unknown field.", field);
        }

        const after = await storedUser();
        assert.deepEqual(after, before);
    });
});
