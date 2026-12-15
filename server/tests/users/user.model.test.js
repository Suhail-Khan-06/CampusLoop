// User schema tests. Documents are built in memory and checked with
// document.validate(), which runs schema validators without a database.
// Nothing here connects to MongoDB.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const { User, toPublicUser } = require("../../src/modules/users/user.model");

function buildUser(overrides = {}) {
    return new User({
        displayName: "Asha Nair",
        email: "asha@iiitkottayam.ac.in",
        passwordHash: "not-a-real-hash",
        ...overrides
    });
}

/** Returns the validation errors keyed by path, or undefined when valid. */
async function validationErrors(doc) {
    try {
        await doc.validate();
        return undefined;
    } catch (error) {
        assert.ok(error instanceof mongoose.Error.ValidationError, "expected a ValidationError");
        return error.errors;
    }
}

describe("User schema", () => {
    test("does not require a database connection for these tests", () => {
        assert.equal(mongoose.connection.readyState, 0);
    });

    test("a valid user passes validation and gets defaults", async () => {
        const user = buildUser();
        assert.equal(await validationErrors(user), undefined);
        assert.equal(user.scheduleVersion, 0);
        assert.ok(user._id instanceof mongoose.Types.ObjectId);
    });

    test("requires displayName, email and passwordHash", async () => {
        const errors = await validationErrors(new User({}));
        assert.ok(errors.displayName);
        assert.ok(errors.email);
        assert.ok(errors.passwordHash);
        assert.equal(errors.contact, undefined);
        assert.equal(errors.scheduleVersion, undefined);
    });

    test("trims and lowercases email; trims displayName and contact", async () => {
        const user = buildUser({
            displayName: "  Asha  ",
            email: "  ASHA@Example.COM ",
            contact: "  9876543210  "
        });
        assert.equal(await validationErrors(user), undefined);
        assert.equal(user.email, "asha@example.com");
        assert.equal(user.displayName, "Asha");
        assert.equal(user.contact, "9876543210");
    });

    test("rejects an invalid email format", async () => {
        assert.ok((await validationErrors(buildUser({ email: "not-an-email" }))).email);
    });

    test("enforces displayName length 2–80", async () => {
        assert.ok((await validationErrors(buildUser({ displayName: "A" }))).displayName);
        assert.equal(await validationErrors(buildUser({ displayName: "Al" })), undefined);
        assert.equal(await validationErrors(buildUser({ displayName: "a".repeat(80) })), undefined);
        assert.ok((await validationErrors(buildUser({ displayName: "a".repeat(81) }))).displayName);
    });

    test("enforces email max length 254", async () => {
        const email = `user@${"a".repeat(246)}.com`;
        assert.ok((await validationErrors(buildUser({ email }))).email);
    });

    test("contact is optional, max 100 characters", async () => {
        assert.equal(await validationErrors(buildUser({ contact: "x".repeat(100) })), undefined);
        assert.ok((await validationErrors(buildUser({ contact: "x".repeat(101) }))).contact);
    });

    test("scheduleVersion must be a non-negative integer", async () => {
        assert.ok((await validationErrors(buildUser({ scheduleVersion: -1 }))).scheduleVersion);
        assert.ok((await validationErrors(buildUser({ scheduleVersion: 1.5 }))).scheduleVersion);
        assert.equal(await validationErrors(buildUser({ scheduleVersion: 3 })), undefined);
    });

    test("has no role or account-type fields", () => {
        for (const field of ["role", "isAdmin", "accountType", "isOrganizer"]) {
            assert.equal(User.schema.path(field), undefined, field);
        }
    });

    test("passwordHash is excluded from queries by default (select: false)", () => {
        assert.equal(User.schema.path("passwordHash").options.select, false);
    });

    test("email has a unique index (an index, not a validator)", () => {
        const emailIndex = User.schema
            .indexes()
            .find(([fields]) => fields.email === 1);
        assert.ok(emailIndex, "expected an index on email");
        assert.equal(emailIndex[1].unique, true);
    });

    test("uses Mongoose timestamps", () => {
        assert.ok(User.schema.path("createdAt"));
        assert.ok(User.schema.path("updatedAt"));
    });
});

describe("public representation", () => {
    const user = buildUser({ contact: "9876543210", scheduleVersion: 4 });

    for (const [name, serialise] of [
        ["toJSON()", () => user.toJSON()],
        ["toObject()", () => user.toObject()],
        ["JSON.stringify()", () => JSON.parse(JSON.stringify(user))],
        ["toPublicUser()", () => toPublicUser(user)]
    ]) {
        test(`${name} hides internal fields of a newly created document`, () => {
            const output = serialise();
            assert.equal("passwordHash" in output, false);
            assert.equal("scheduleVersion" in output, false);
            assert.equal("__v" in output, false);
            assert.equal("_id" in output, false);
            assert.equal(output.id, user._id.toString());
            assert.equal(output.displayName, "Asha Nair");
            assert.equal(output.email, "asha@iiitkottayam.ac.in");
            assert.equal(output.contact, "9876543210");
        });
    }

    test("toPublicUser() returns only allowlisted keys", () => {
        assert.deepEqual(
            Object.keys(toPublicUser(user)).sort(),
            ["contact", "createdAt", "displayName", "email", "id", "updatedAt"]
        );
    });

    test("toPublicUser() omits contact when not set", () => {
        assert.equal("contact" in toPublicUser(buildUser()), false);
    });
});
