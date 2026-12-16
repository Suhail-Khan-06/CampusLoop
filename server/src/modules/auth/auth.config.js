// Institutional-verification settings and configuration checks.
// Pure functions: no database, no network, nothing logged.

const { EMAIL_PATTERN } = require("../users/user.constants");
const { assertStrongSecret } = require("./auth.tokens");

// Only addresses at exactly this domain may register or sign in (no subdomains).
const INSTITUTIONAL_DOMAIN = "iiitkottayam.ac.in";

const MINUTE_MS = 60 * 1000;

const OTP = Object.freeze({
    length: 6,
    ttlMs: 5 * MINUTE_MS, // a code is valid for 5 minutes
    resendCooldownMs: 60 * 1000, // 60 s between codes
    maxAttempts: 5, // wrong codes per challenge
    proofTtlMs: 10 * MINUTE_MS, // registration proof lifetime
    windowMs: 60 * MINUTE_MS, // per-email rate-limit window
    maxSendsPerWindow: 5, // code emails per email address per window
    maxVerificationsPerWindow: 10, // verification attempts per email address per window
    purgeGraceMs: 24 * 60 * MINUTE_MS // kept this long after everything in a challenge has ended
});

// Overall cap on one email send, on top of Nodemailer's own timeouts.
const DEFAULT_MAIL_SEND_TIMEOUT_MS = 20 * 1000;

/** Normalised (trimmed, lowercased) email whose domain is exactly the institutional domain. */
function isInstitutionalEmail(email) {
    if (typeof email !== "string" || !EMAIL_PATTERN.test(email)) return false;
    const at = email.lastIndexOf("@");
    return email.slice(at + 1) === INSTITUTIONAL_DOMAIN;
}

/** OTP_SECRET must be strong and must not reuse JWT_SECRET. */
function assertValidOtpSecret(otpSecret, jwtSecret) {
    assertStrongSecret(otpSecret, "OTP_SECRET");
    if (otpSecret === jwtSecret) {
        throw new Error("OTP_SECRET must be different from JWT_SECRET.");
    }
}

const LINE_BREAK = /[\r\n]/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Validates SMTP settings from the environment. Problems name the variable
 * only, never its value, so the result is safe to print.
 *
 * @returns {{ ok: true, config: object } | { ok: false, problems: string[] }}
 */
function parseSmtpConfig(source) {
    const problems = [];
    const host = (source.SMTP_HOST ?? "").trim();
    const portText = (source.SMTP_PORT ?? "").trim();
    const secureText = (source.SMTP_SECURE ?? "").trim().toLowerCase();
    const user = (source.SMTP_USER ?? "").trim();
    const pass = source.SMTP_PASS ?? "";
    const fromName = (source.MAIL_FROM_NAME ?? "CampusLoop").trim() || "CampusLoop";

    if (!host || CONTROL_CHARS.test(host)) problems.push("SMTP_HOST must be set to a host name.");
    const port = Number(portText);
    if (!/^\d+$/.test(portText) || !Number.isInteger(port) || port < 1 || port > 65535) {
        problems.push("SMTP_PORT must be an integer from 1 to 65535.");
    }
    if (secureText !== "true" && secureText !== "false") problems.push('SMTP_SECURE must be "true" or "false".');
    if (!user || !EMAIL_PATTERN.test(user.toLowerCase())) problems.push("SMTP_USER must be set to the sending email address.");
    if (!pass) problems.push("SMTP_PASS must be set.");
    if (LINE_BREAK.test(source.MAIL_FROM_NAME ?? "") || CONTROL_CHARS.test(fromName)) {
        problems.push("MAIL_FROM_NAME must not contain line breaks or control characters.");
    }

    if (problems.length > 0) return { ok: false, problems };
    return { ok: true, config: { host, port, secure: secureText === "true", user, pass, fromName } };
}

module.exports = {
    INSTITUTIONAL_DOMAIN,
    OTP,
    DEFAULT_MAIL_SEND_TIMEOUT_MS,
    isInstitutionalEmail,
    assertValidOtpSecret,
    parseSmtpConfig
};
