const jwt = require("jsonwebtoken");

const JWT_ALGORITHM = "HS256";
const SESSION_DURATION_SECONDS = 24 * 60 * 60; // 24 hours
const MIN_SECRET_LENGTH = 32;
const PLACEHOLDER_PATTERN = /[<>]|change[-_ ]?me|replace|placeholder|your[-_ ]?(jwt[-_ ]?)?secret|example/i;

/**
 * Throws if the JWT secret is missing or obviously weak. Called at server
 * startup and again before every sign/verify, so a misconfigured app fails
 * closed instead of issuing guessable tokens.
 */
function assertStrongSecret(secret, name) {
    if (typeof secret !== "string" || secret.length === 0) {
        throw new Error(`${name} is not set. Generate one (see server/.env.example) and add it to server/.env.`);
    }
    if (secret.length < MIN_SECRET_LENGTH) {
        throw new Error(`${name} must be at least ${MIN_SECRET_LENGTH} characters.`);
    }
    if (PLACEHOLDER_PATTERN.test(secret) || new Set(secret).size < 10) {
        throw new Error(`${name} looks like a placeholder or is not random enough. Generate a random value.`);
    }
}

function assertValidJwtSecret(secret) {
    assertStrongSecret(secret, "JWT_SECRET");
}

/** Creates a signed session token whose subject is the user's id. */
function signSessionToken(userId, secret) {
    assertValidJwtSecret(secret);
    return jwt.sign({ sub: String(userId) }, secret, {
        algorithm: JWT_ALGORITHM,
        expiresIn: SESSION_DURATION_SECONDS
    });
}

/**
 * Verifies signature, algorithm and expiry. Throws (jsonwebtoken errors) when
 * the token is invalid. Only HS256 is accepted, which blocks "alg: none" and
 * algorithm-substitution tokens.
 */
function verifySessionToken(token, secret) {
    assertValidJwtSecret(secret);
    return jwt.verify(token, secret, { algorithms: [JWT_ALGORITHM] });
}

module.exports = {
    JWT_ALGORITHM,
    SESSION_DURATION_SECONDS,
    assertStrongSecret,
    assertValidJwtSecret,
    signSessionToken,
    verifySessionToken
};
