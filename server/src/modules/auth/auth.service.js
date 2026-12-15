const bcrypt = require("bcryptjs");
const HttpError = require("../../utils/HttpError");
const { User } = require("../users/user.model");
const { assertValidRegistrationInput, exceedsPasswordByteLimit } = require("../users/user.validation");
const { assertValidLoginInput } = require("./auth.validation");

const BCRYPT_COST = 10;

const invalidCredentials = () =>
    new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password.");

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

/**
 * Creates a user. Uniqueness is enforced by MongoDB's unique index on email,
 * not by a "does it exist?" query first: a pre-check would race with a
 * concurrent registration, whereas the index rejects the second insert
 * atomically (duplicate-key error 11000), which we turn into a 409.
 */
async function registerUser(input) {
    const { displayName, email, password, contact } = assertValidRegistrationInput(input);
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

    try {
        return await User.create({ displayName, email, passwordHash, contact });
    } catch (error) {
        if (isDuplicateEmailError(error)) {
            throw new HttpError(409, "EMAIL_TAKEN", "An account with this email already exists.");
        }
        throw error;
    }
}

/**
 * Returns the user for a correct email/password, otherwise throws the same
 * generic 401 for every kind of failure.
 */
async function authenticate(input) {
    const { email, password } = assertValidLoginInput(input);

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

    if (!user || !matches) {
        throw invalidCredentials();
    }
    return user;
}

module.exports = { BCRYPT_COST, registerUser, authenticate };
