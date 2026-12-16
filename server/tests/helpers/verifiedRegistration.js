// Registers accounts through the REAL verification flow:
// request-code → (code read from the fake mailer) → verify-code → register.
const assert = require("node:assert/strict");
const request = require("supertest");

/** Runs request-code and verify-code; returns the registration proof. */
async function obtainRegistrationProof(app, email) {
    const requested = await request(app).post("/api/auth/register/request-code").send({ email });
    assert.equal(requested.status, 202, JSON.stringify(requested.body));
    const normalized = email.trim().toLowerCase();
    const code = app.testMailer.latestCode(normalized);
    assert.ok(code, `a code was emailed to ${normalized}`);
    const verified = await request(app).post("/api/auth/register/verify-code").send({ email, code });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    return verified.body.registrationProof;
}

/**
 * POST /api/auth/register for `body` after obtaining a proof for body.email.
 * Returns the supertest response (not asserted), so callers can check errors.
 */
async function registerVerified(app, body) {
    const registrationProof = await obtainRegistrationProof(app, body.email);
    return request(app).post("/api/auth/register").send({ ...body, registrationProof });
}

module.exports = { obtainRegistrationProof, registerVerified };
