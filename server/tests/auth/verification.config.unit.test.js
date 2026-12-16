const { describe, test } = require("node:test");
const assert = require("node:assert/strict");

const {
    INSTITUTIONAL_DOMAIN,
    isInstitutionalEmail,
    assertValidOtpSecret,
    parseSmtpConfig
} = require("../../src/modules/auth/auth.config");
const { MailDeliveryError, smtpTransportOptions, createUnavailableMailer, deliver } = require("../../src/modules/auth/mailer");
const { TEST_JWT_SECRET, TEST_OTP_SECRET } = require("../helpers/testApp");

describe("isInstitutionalEmail (exact domain match)", () => {
    test("accepts the institutional domain", () => {
        assert.equal(INSTITUTIONAL_DOMAIN, "iiitkottayam.ac.in");
        assert.equal(isInstitutionalEmail("asha.24bcs01@iiitkottayam.ac.in"), true);
    });

    for (const email of [
        "asha@IIITKOTTAYAM.AC.IN", // callers normalise first; un-normalised input is rejected
        "asha@cs.iiitkottayam.ac.in", // subdomain
        "asha@iiitkottayam.ac.in.evil.com", // look-alike suffix
        "asha@eviliiitkottayam.ac.in", // look-alike prefix
        "asha@iiitkottayam.ac", // truncated
        "iiitkottayam.ac.in@gmail.com", // domain in the local part
        "asha@gmail.com",
        "asha@iiitkottayam.ac.in@gmail.com", // two @
        "",
        null
    ]) {
        test(`rejects ${JSON.stringify(email)}`, () => {
            assert.equal(isInstitutionalEmail(email), false);
        });
    }
});

describe("assertValidOtpSecret", () => {
    test("accepts a strong secret different from JWT_SECRET", () => {
        assert.doesNotThrow(() => assertValidOtpSecret(TEST_OTP_SECRET, TEST_JWT_SECRET));
    });
    test("rejects missing, short and placeholder secrets, naming OTP_SECRET only", () => {
        for (const bad of [undefined, "", "short", "<generate-a-different-random-secret>", "a".repeat(40)]) {
            assert.throws(() => assertValidOtpSecret(bad, TEST_JWT_SECRET), /OTP_SECRET/);
        }
    });
    test("rejects reuse of JWT_SECRET", () => {
        assert.throws(() => assertValidOtpSecret(TEST_JWT_SECRET, TEST_JWT_SECRET), /different from JWT_SECRET/);
    });
});

describe("parseSmtpConfig", () => {
    const valid = {
        SMTP_HOST: "smtp.example.test",
        SMTP_PORT: "465",
        SMTP_SECURE: "true",
        SMTP_USER: "sender@example.test",
        SMTP_PASS: "not-a-real-password-value",
        MAIL_FROM_NAME: "CampusLoop"
    };

    test("accepts a complete configuration", () => {
        const result = parseSmtpConfig(valid);
        assert.equal(result.ok, true);
        assert.equal(result.config.port, 465);
        assert.equal(result.config.secure, true);
        assert.equal(result.config.fromName, "CampusLoop");
    });

    test("MAIL_FROM_NAME is optional", () => {
        const { MAIL_FROM_NAME, ...rest } = valid;
        assert.equal(parseSmtpConfig(rest).config.fromName, "CampusLoop");
    });

    const cases = [
        ["missing host", { SMTP_HOST: "" }, "SMTP_HOST"],
        ["non-numeric port", { SMTP_PORT: "smtp" }, "SMTP_PORT"],
        ["port 0", { SMTP_PORT: "0" }, "SMTP_PORT"],
        ["port 65536", { SMTP_PORT: "65536" }, "SMTP_PORT"],
        ["fractional port", { SMTP_PORT: "465.5" }, "SMTP_PORT"],
        ["secure not a boolean", { SMTP_SECURE: "yes" }, "SMTP_SECURE"],
        ["missing user", { SMTP_USER: undefined }, "SMTP_USER"],
        ["user not an address", { SMTP_USER: "sender" }, "SMTP_USER"],
        ["missing password", { SMTP_PASS: "" }, "SMTP_PASS"],
        ["header injection in the sender name", { MAIL_FROM_NAME: "CampusLoop\r\nBcc: victim@example.test" }, "MAIL_FROM_NAME"]
    ];
    for (const [name, change, variable] of cases) {
        test(`rejects ${name}, naming ${variable} but never a value`, () => {
            const source = { ...valid, ...change };
            const result = parseSmtpConfig(source);
            assert.equal(result.ok, false);
            assert.ok(result.problems.some((p) => p.includes(variable)), JSON.stringify(result.problems));
            const text = result.problems.join(" ");
            assert.ok(!text.includes(valid.SMTP_PASS), "the password never appears in problems");
            assert.ok(!text.includes(valid.SMTP_USER), "values never appear in problems");
        });
    }
});

describe("SMTP transport options", () => {
    const base = { host: "smtp.example.test", port: 587, user: "sender@example.test", pass: "placeholder", fromName: "CampusLoop" };

    test("without implicit TLS, STARTTLS is required (no cleartext downgrade)", () => {
        const options = smtpTransportOptions({ ...base, secure: false });
        assert.equal(options.secure, false);
        assert.equal(options.requireTLS, true);
        assert.equal(options.tls, undefined); // certificate verification stays at Nodemailer's default
    });

    test("with implicit TLS (port 465) the connection is TLS from the start", () => {
        const options = smtpTransportOptions({ ...base, port: 465, secure: true });
        assert.equal(options.secure, true);
        assert.equal(options.requireTLS, false);
    });

    test("connection, greeting and socket timeouts are bounded", () => {
        const options = smtpTransportOptions({ ...base, secure: false });
        for (const key of ["connectionTimeout", "greetingTimeout", "socketTimeout"]) {
            assert.ok(Number.isInteger(options[key]) && options[key] > 0 && options[key] <= 20_000, key);
        }
    });
});

describe("deliver (bounded email sends)", () => {
    test("resolves when the mailer resolves", async () => {
        const sent = [];
        await deliver({ sendMail: async (m) => sent.push(m) }, { to: "a@b.test", subject: "s", text: "t" }, 1000);
        assert.equal(sent.length, 1);
    });

    test("a rejected send becomes MailDeliveryError with only the transport's error code", async () => {
        const failing = {
            sendMail: async () => {
                throw Object.assign(new Error("535 auth failed for secret-user"), { code: "EAUTH" });
            }
        };
        await assert.rejects(deliver(failing, { to: "a@b.test", subject: "s", text: "t" }, 1000), (error) => {
            assert.ok(error instanceof MailDeliveryError);
            assert.equal(error.code, "EAUTH");
            assert.ok(!error.message.includes("secret-user"));
            return true;
        });
    });

    test("a hanging transport fails within the cap instead of hanging the request", async () => {
        const hanging = { sendMail: () => new Promise(() => {}) };
        const started = Date.now();
        await assert.rejects(deliver(hanging, { to: "a@b.test", subject: "s", text: "t" }, 50), (error) => {
            assert.equal(error.code, "SEND_TIMEOUT");
            return true;
        });
        assert.ok(Date.now() - started < 2000);
    });

    test("the unavailable mailer (no SMTP) always fails as UNAVAILABLE", async () => {
        await assert.rejects(deliver(createUnavailableMailer(), { to: "a@b.test", subject: "s", text: "t" }), {
            code: "UNAVAILABLE"
        });
    });
});
