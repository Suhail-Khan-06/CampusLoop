// Pure validation tests. No database is involved.
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");

const {
    validateRegistrationInput,
    assertValidRegistrationInput,
    validateProfileUpdateInput,
    assertValidProfileUpdateInput,
    exceedsPasswordByteLimit
} = require("../../src/modules/users/user.validation");
const HttpError = require("../../src/utils/HttpError");

function validInput(overrides = {}) {
    return {
        displayName: "Asha Nair",
        email: "asha@iiitkottayam.ac.in",
        password: "correct horse",
        ...overrides
    };
}

function errorsFor(input) {
    const result = validateRegistrationInput(input);
    assert.equal(result.ok, false, "expected validation to fail");
    return result.errors;
}

function valueFor(input) {
    const result = validateRegistrationInput(input);
    assert.equal(result.ok, true, `expected validation to pass: ${JSON.stringify(result.errors)}`);
    return result.value;
}

describe("valid input", () => {
    test("accepts a valid registration and returns normalised values", () => {
        const value = valueFor(validInput({ contact: "  +91 98765 43210  " }));
        assert.deepEqual(value, {
            displayName: "Asha Nair",
            email: "asha@iiitkottayam.ac.in",
            password: "correct horse",
            contact: "+91 98765 43210"
        });
    });

    test("contact is optional and omitted when not provided", () => {
        const value = valueFor(validInput());
        assert.equal("contact" in value, false);
    });
});

describe("required fields", () => {
    test("reports every missing required field", () => {
        const errors = errorsFor({});
        assert.ok(errors.displayName);
        assert.ok(errors.email);
        assert.ok(errors.password);
        assert.equal(errors.contact, undefined);
    });

    test("treats null and whitespace-only values as missing", () => {
        const errors = errorsFor({ displayName: "   ", email: null, password: "" });
        assert.match(errors.displayName, /required/);
        assert.match(errors.email, /required/);
        assert.match(errors.password, /required/);
    });
});

describe("email", () => {
    test("trims and lowercases the email", () => {
        const value = valueFor(validInput({ email: "  Asha.Nair@IIITKottayam.AC.IN  " }));
        assert.equal(value.email, "asha.nair@iiitkottayam.ac.in");
    });

    for (const email of [
        "plainaddress",
        "@no-local.com",
        "no-domain@",
        "no-tld@domain",
        "two@@ats.com",
        "a@b@c.com",
        "spaces in@local.com",
        "dot@.leading.com",
        "dot@trailing.com.",
        "double@dots..com"
    ]) {
        test(`rejects invalid format: ${JSON.stringify(email)}`, () => {
            assert.match(errorsFor(validInput({ email })).email, /valid format/);
        });
    }

    test("rejects emails longer than 254 characters", () => {
        const email = `user@${"a".repeat(246)}.com`; // 255 chars
        assert.equal(email.length, 255);
        assert.match(errorsFor(validInput({ email })).email, /254/);
    });

    test("rejects a local part longer than 64 characters", () => {
        const email = `${"a".repeat(65)}@example.com`;
        assert.match(errorsFor(validInput({ email })).email, /valid format/);
    });
});

describe("display name", () => {
    test("trims surrounding whitespace", () => {
        assert.equal(valueFor(validInput({ displayName: "  Asha  " })).displayName, "Asha");
    });

    test("rejects 1 character and accepts 2", () => {
        assert.ok(errorsFor(validInput({ displayName: "A" })).displayName);
        assert.equal(valueFor(validInput({ displayName: "Al" })).displayName, "Al");
    });

    test("accepts 80 characters and rejects 81", () => {
        assert.equal(valueFor(validInput({ displayName: "a".repeat(80) })).displayName.length, 80);
        assert.ok(errorsFor(validInput({ displayName: "a".repeat(81) })).displayName);
    });

    test("length limits apply after trimming", () => {
        assert.ok(errorsFor(validInput({ displayName: "   A   " })).displayName);
    });
});

describe("password", () => {
    test("rejects 7 characters and accepts 8", () => {
        assert.match(errorsFor(validInput({ password: "1234567" })).password, /at least 8/);
        assert.equal(valueFor(validInput({ password: "12345678" })).password, "12345678");
    });

    test("is never trimmed or altered", () => {
        const password = "  spaced out  ";
        assert.equal(valueFor(validInput({ password })).password, password);
    });

    test("leading/trailing spaces count towards the minimum length", () => {
        assert.equal(valueFor(validInput({ password: "  abcd  " })).password, "  abcd  ");
    });

    test("accepts exactly 72 ASCII bytes and rejects 73", () => {
        assert.equal(valueFor(validInput({ password: "a".repeat(72) })).password.length, 72);
        assert.match(errorsFor(validInput({ password: "a".repeat(73) })).password, /72 bytes/);
    });

    test("measures multibyte characters in UTF-8 bytes, not characters", () => {
        // "€" is 3 bytes in UTF-8.
        assert.ok(valueFor(validInput({ password: "€".repeat(24) }))); // 72 bytes
        assert.match(errorsFor(validInput({ password: "€".repeat(25) })).password, /72 bytes/); // 75 bytes

        // 72 characters but 73 bytes ("é" is 2 bytes).
        const mixed = "a".repeat(71) + "é";
        assert.equal(mixed.length, 72);
        assert.match(errorsFor(validInput({ password: mixed })).password, /72 bytes/);

        // Emoji are 4 bytes each.
        assert.ok(valueFor(validInput({ password: "😀".repeat(18) }))); // 72 bytes
        assert.match(errorsFor(validInput({ password: "😀".repeat(19) })).password, /72 bytes/); // 76 bytes
    });

    test("counts an emoji as one character for the minimum length", () => {
        // 7 emoji = 7 characters (14 UTF-16 code units), so it is too short.
        assert.match(errorsFor(validInput({ password: "😀".repeat(7) })).password, /at least 8/);
        assert.ok(valueFor(validInput({ password: "😀".repeat(8) })));
    });
});

describe("contact", () => {
    test("null, undefined and blank contact are treated as not provided", () => {
        for (const contact of [null, undefined, "", "   "]) {
            const value = valueFor(validInput({ contact }));
            assert.equal("contact" in value, false, `contact=${JSON.stringify(contact)}`);
        }
    });

    test("accepts 100 characters and rejects 101", () => {
        assert.equal(valueFor(validInput({ contact: "x".repeat(100) })).contact.length, 100);
        assert.match(errorsFor(validInput({ contact: "x".repeat(101) })).contact, /100/);
    });

    test("rejects a non-string contact", () => {
        assert.match(errorsFor(validInput({ contact: 9876543210 })).contact, /string/);
    });
});

describe("input types", () => {
    for (const body of [null, undefined, "text", 42, true, [], ["a"]]) {
        test(`rejects a non-object body: ${JSON.stringify(body)}`, () => {
            assert.ok(errorsFor(body).body);
        });
    }

    for (const bad of [123, true, ["Asha"], { name: "Asha" }]) {
        test(`rejects wrongly typed fields: ${JSON.stringify(bad)}`, () => {
            const errors = errorsFor({ displayName: bad, email: bad, password: bad });
            assert.match(errors.displayName, /string/);
            assert.match(errors.email, /string/);
            assert.match(errors.password, /string/);
        });
    }
});

describe("client-controlled internal fields", () => {
    for (const field of ["passwordHash", "scheduleVersion", "_id", "id", "role", "createdAt", "__v"]) {
        test(`rejects ${field}`, () => {
            const errors = errorsFor(validInput({ [field]: "anything" }));
            assert.equal(errors[field], "Unknown field.");
        });
    }

    test("a prototype-pollution style key is rejected, not copied", () => {
        const input = JSON.parse('{"displayName":"Asha","email":"a@b.co","password":"12345678","__proto__":{"admin":true}}');
        const result = validateRegistrationInput(input);
        assert.equal(result.ok, false);
        assert.ok(Object.hasOwn(result.errors, "__proto__"));
        assert.equal(Object.getOwnPropertyDescriptor(result.errors, "__proto__").value, "Unknown field.");
        assert.equal(Object.getPrototypeOf(result.errors), Object.prototype);
    });

    test("the returned value only ever contains allowlisted keys", () => {
        const value = valueFor(validInput({ contact: "123" }));
        assert.deepEqual(Object.keys(value).sort(), ["contact", "displayName", "email", "password"]);
    });
});

describe("assertValidRegistrationInput", () => {
    test("returns the normalised value when valid", () => {
        const value = assertValidRegistrationInput(validInput({ email: "ASHA@EXAMPLE.COM" }));
        assert.equal(value.email, "asha@example.com");
    });

    test("throws HttpError 400 VALIDATION_ERROR with field details when invalid", () => {
        assert.throws(
            () => assertValidRegistrationInput({ email: "bad", passwordHash: "x" }),
            (error) => {
                assert.ok(error instanceof HttpError);
                assert.equal(error.statusCode, 400);
                assert.equal(error.code, "VALIDATION_ERROR");
                assert.ok(error.details.fields.displayName);
                assert.ok(error.details.fields.email);
                assert.ok(error.details.fields.password);
                assert.equal(error.details.fields.passwordHash, "Unknown field.");
                return true;
            }
        );
    });
});

describe("control and invisible formatting characters (M2 hardening)", () => {
    const unsafe = [
        ["newline", "Asha\nNair"],
        ["tab", "Asha\tNair"],
        ["NUL", "Asha\u0000Nair"],
        ["DEL", "Asha\u007FNair"],
        ["C1 control", "Asha\u0085Nair"],
        ["right-to-left override", "Asha‮Nair"],
        ["right-to-left mark", "Asha‏Nair"],
        ["bidi isolate", "Asha⁦Nair"]
    ];

    for (const [label, text] of unsafe) {
        test(`display name rejects ${label}`, () => {
            assert.match(errorsFor(validInput({ displayName: text })).displayName, /control or invisible/);
        });
        test(`contact rejects ${label}`, () => {
            assert.match(errorsFor(validInput({ contact: text })).contact, /control or invisible/);
        });
    }

    test("ordinary Unicode names and punctuation are still accepted", () => {
        for (const displayName of ["Ásha Nāir", "അശ നായർ", "O'Brien-Smith", "李 明", "Asha 😀"]) {
            assert.equal(valueFor(validInput({ displayName })).displayName, displayName);
        }
        assert.equal(valueFor(validInput({ contact: "+91 98765-43210 (WhatsApp)" })).contact, "+91 98765-43210 (WhatsApp)");
    });

    test("passwords are not subject to this rule", () => {
        assert.equal(valueFor(validInput({ password: "tab\there!!" })).password, "tab\there!!");
    });
});

describe("exceedsPasswordByteLimit", () => {
    test("is false at 72 bytes and true at 73", () => {
        assert.equal(exceedsPasswordByteLimit("a".repeat(72)), false);
        assert.equal(exceedsPasswordByteLimit("a".repeat(73)), true);
        assert.equal(exceedsPasswordByteLimit("€".repeat(25)), true);
    });
});

describe("validateProfileUpdateInput", () => {
    function profileErrors(input) {
        const result = validateProfileUpdateInput(input);
        assert.equal(result.ok, false);
        return result.errors;
    }

    function profileValue(input) {
        const result = validateProfileUpdateInput(input);
        assert.equal(result.ok, true, JSON.stringify(result.errors));
        return result.value;
    }

    test("accepts and trims displayName and contact", () => {
        assert.deepEqual(profileValue({ displayName: "  New Name ", contact: " 123 " }), {
            set: { displayName: "New Name", contact: "123" },
            unset: []
        });
    });

    test("accepts a single field", () => {
        assert.deepEqual(profileValue({ displayName: "Only Name" }), { set: { displayName: "Only Name" }, unset: [] });
    });

    test("null or blank contact means remove it", () => {
        for (const contact of [null, "", "  "]) {
            assert.deepEqual(profileValue({ contact }), { set: {}, unset: ["contact"] });
        }
    });

    test("requires at least one field", () => {
        assert.ok(profileErrors({}).body);
    });

    test("displayName cannot be removed or emptied", () => {
        assert.ok(profileErrors({ displayName: null }).displayName);
        assert.ok(profileErrors({ displayName: "   " }).displayName);
    });

    for (const field of ["email", "password", "passwordHash", "scheduleVersion", "_id", "id", "createdAt", "updatedAt", "role"]) {
        test(`rejects ${field}`, () => {
            assert.equal(profileErrors({ displayName: "Valid Name", [field]: "x" })[field], "Unknown field.");
        });
    }

    test("rejects a __proto__ key as an ordinary unknown field", () => {
        const errors = profileErrors(JSON.parse('{"displayName":"Valid Name","__proto__":{"x":1}}'));
        assert.ok(Object.hasOwn(errors, "__proto__"));
    });

    test("rejects non-object bodies", () => {
        for (const body of [null, [], "x", 1]) {
            assert.ok(profileErrors(body).body);
        }
    });

    test("assertValidProfileUpdateInput throws 400 VALIDATION_ERROR", () => {
        assert.throws(
            () => assertValidProfileUpdateInput({ email: "a@b.co" }),
            (error) => error instanceof HttpError && error.statusCode === 400 && error.code === "VALIDATION_ERROR"
        );
    });
});
