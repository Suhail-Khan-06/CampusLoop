const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const HttpError = require("../../utils/HttpError");
const isPlainObject = require("../../utils/isPlainObject");
const { User } = require("../users/user.model");
const { validateRegistrationInput, validateEmail, exceedsPasswordByteLimit } = require("../users/user.validation");
const { assertValidLoginInput } = require("./auth.validation");
const { INSTITUTIONAL_DOMAIN, OTP, isInstitutionalEmail } = require("./auth.config");
const { MailDeliveryError, deliver } = require("./mailer");
const challenges = require("./emailChallenge.service");

const BCRYPT_COST = 10;
const REGISTER = "register";

const invalidCredentials = () =>
    new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password.");

const institutionalEmailRequired = () =>
    new HttpError(400, "INSTITUTIONAL_EMAIL_REQUIRED", `Use your @${INSTITUTIONAL_DOMAIN} email address.`);

// A real bcrypt hash of a throwaway value, computed once on first use. When the
// email is unknown (or the password is over-long) we still run one bcrypt
// comparison against it, so the response time does not reveal which emails
// are registered.
let dummyHashPromise;
function getDummyHash() {
    dummyHashPromise ??= bcrypt.hash("campusloop-timing-equaliser", BCRYPT_COST);
    return dummyHashPromise;
}

function isDuplicateEmailError(error) {
    return error?.code === 11000 && (error.keyPattern?.email !== undefined || error.keyValue?.email !== undefined);
}

function validationError(message, fields) {
    return new HttpError(400, "VALIDATION_ERROR", message, { fields });
}

/** Body with exactly the allowed keys; returns the normalised email and the rest. */
function readBody(input, allowed, message) {
    if (!isPlainObject(input)) throw validationError(message, { body: "Request body must be a JSON object." });
    const errors = new Map(); // Map: "__proto__" safe (see user.validation.js)
    for (const key of Object.keys(input)) if (!allowed.includes(key)) errors.set(key, "Unknown field.");
    const email = validateEmail(input.email);
    if (email.error) errors.set("email", email.error);
    return { errors, email: email.value };
}

// ---------- step 1: request a code ----------

function codeEmail(code) {
    return {
        subject: "Your CampusLoop verification code",
        text:
            `Your CampusLoop verification code is ${code}.\n\n` +
            `It expires in ${OTP.ttlMs / 60000} minutes. Never share it with anyone.\n` +
            "If you did not try to register, you can ignore this email."
    };
}

function accountExistsEmail() {
    return {
        subject: "Your CampusLoop verification code",
        text:
            "Someone tried to register a CampusLoop account with this email address, " +
            "but an account already exists. Sign in with your password instead.\n\n" +
            "If this was not you, you can ignore this email."
    };
}

/**
 * Starts (or restarts) email verification. The response is the same whether
 * or not an account already exists; an existing owner gets a notice instead
 * of a code, with identical cooldowns and counters.
 */
async function requestRegistrationCode(input, { mailer, clock, otpSecret, mailSendTimeoutMs }) {
    const { errors, email } = readBody(input, ["email"], "Invalid email.");
    if (errors.size > 0) throw validationError("Invalid email.", Object.fromEntries(errors));
    if (!isInstitutionalEmail(email)) throw institutionalEmailRequired();
    if (mailer.unavailable) {
        throw new HttpError(503, "EMAIL_UNAVAILABLE", "Email verification is not available on this server.");
    }

    const accountExists = Boolean(await User.exists({ email }));
    const issuedAt = clock();
    const issued = await challenges.issueChallenge({
        email,
        purpose: REGISTER,
        sendCode: !accountExists,
        secret: otpSecret,
        now: issuedAt
    });

    try {
        await deliver(mailer, { to: email, ...(issued.code ? codeEmail(issued.code) : accountExistsEmail()) }, mailSendTimeoutMs);
    } catch (error) {
        if (!(error instanceof MailDeliveryError)) throw error;
        // Only this challenge is invalidated (bound to its id), never a newer one.
        await challenges.markDeliveryFailed({ email, purpose: REGISTER, challengeId: issued.challengeId, now: clock() });
        // The transport's error code only: never the message, address or credentials.
        console.warn(`EMAIL_DELIVERY_FAILED (${error.code})`);
        throw new HttpError(503, "EMAIL_DELIVERY_FAILED", "We could not send the email. Please try again.");
    }

    // Relative durations too, so clients with a wrong clock can still count down.
    return {
        message: "If this address can be used to register, a verification code has been sent to it.",
        expiresAt: issued.expiresAt.toISOString(),
        resendAvailableAt: issued.resendAvailableAt.toISOString(),
        expiresInSeconds: secondsFrom(issuedAt, issued.expiresAt),
        resendAvailableInSeconds: secondsFrom(issuedAt, issued.resendAvailableAt)
    };
}

function secondsFrom(from, to) {
    return Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000));
}

// ---------- step 2: verify the code ----------

const CODE_PATTERN = /^\d{6}$/;

async function verifyRegistrationCode(input, { clock, otpSecret }) {
    const { errors, email } = readBody(input, ["email", "code"], "Invalid verification request.");
    const code = isPlainObject(input) ? input.code : undefined;
    if (typeof code !== "string" || !CODE_PATTERN.test(code)) errors.set("code", "Enter the 6-digit code.");
    if (errors.size > 0) throw validationError("Invalid verification request.", Object.fromEntries(errors));
    if (!isInstitutionalEmail(email)) throw institutionalEmailRequired();

    const { proof, proofExpiresAt } = await challenges.verifyCode({ email, purpose: REGISTER, code, secret: otpSecret, clock });
    return {
        registrationProof: proof,
        proofExpiresAt: proofExpiresAt.toISOString(),
        proofExpiresInSeconds: OTP.proofTtlMs / 1000
    };
}

// ---------- step 3: create the account ----------

/**
 * Creates a verified account. One transaction consumes the single-use proof
 * and inserts the user; MongoDB's unique email index rejects duplicates and
 * any failure rolls both back. A pre-check would race; the index does not.
 */
async function registerUser(input, { clock, otpSecret }) {
    if (!isPlainObject(input)) {
        throw validationError("Invalid registration data.", { body: "Request body must be a JSON object." });
    }
    const { registrationProof, ...rest } = input;
    const result = validateRegistrationInput(rest);
    const errors = result.ok ? {} : { ...result.errors };
    if (typeof registrationProof !== "string" || registrationProof.length === 0) {
        errors.registrationProof = "Verify your email address first.";
    }
    if (result.ok && !isInstitutionalEmail(result.value.email)) {
        errors.email = `Use your @${INSTITUTIONAL_DOMAIN} email address.`;
    }
    if (Object.keys(errors).length > 0) throw validationError("Invalid registration data.", errors);

    const { displayName, email, password, contact } = result.value;
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST); // outside the transaction (slow)

    let user;
    try {
        await mongoose.connection.transaction(async (session) => {
            const now = clock();
            const consumed = await challenges.consumeProof({ email, purpose: REGISTER, proof: registrationProof, secret: otpSecret, now, session });
            if (!consumed) {
                throw new HttpError(400, "REGISTRATION_PROOF_INVALID", "Your email verification has expired or was already used. Please verify your email again.");
            }
            [user] = await User.create([{ displayName, email, passwordHash, contact, emailVerifiedAt: now }], { session });
        });
    } catch (error) {
        if (isDuplicateEmailError(error)) {
            throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists.");
        }
        throw error;
    }
    return user;
}

// ---------- sign in ----------

/**
 * Returns the user for a correct email/password of a VERIFIED institutional
 * account, otherwise throws the same generic 401 for every kind of failure.
 */
async function authenticate(input) {
    const { email, password } = assertValidLoginInput(input);
    // Depends only on the input, so it reveals nothing about accounts.
    if (!isInstitutionalEmail(email)) throw institutionalEmailRequired();

    // bcrypt only uses the first 72 bytes of a password. Without this check,
    // "<a registered 72-byte password>" + "anything" would be accepted.
    if (exceedsPasswordByteLimit(password)) {
        await bcrypt.compare("x", await getDummyHash());
        throw invalidCredentials();
    }

    // passwordHash is select:false, so it must be requested explicitly.
    const user = await User.findOne({ email }).select("+passwordHash");
    const hash = user ? user.passwordHash : await getDummyHash();
    const matches = await bcrypt.compare(password, hash);

    // Unverified (e.g. pre-verification) and demo accounts never sign in here.
    if (!user || !matches || !user.emailVerifiedAt || user.isDemo) {
        throw invalidCredentials();
    }
    return user;
}

module.exports = {
    BCRYPT_COST,
    requestRegistrationCode,
    verifyRegistrationCode,
    registerUser,
    authenticate
};
