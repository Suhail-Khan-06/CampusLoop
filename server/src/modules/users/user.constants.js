// Limits shared by the User schema and the registration validator, so the two
// can never disagree.

const DISPLAY_NAME_MIN = 2;
const DISPLAY_NAME_MAX = 80;
const EMAIL_MAX = 254;
const CONTACT_MAX = 100;
const PASSWORD_MIN_CHARS = 8;
const PASSWORD_MAX_BYTES = 72; // bcrypt ignores everything after 72 bytes

// Pragmatic format check: local part (1–64 chars, no whitespace or "@"), one
// "@", and a domain made of non-empty dot-separated labels. This checks shape
// only; it cannot prove that the mailbox exists or belongs to the user.
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

// The only fields a client may send when registering.
const REGISTRATION_FIELDS = Object.freeze(["displayName", "email", "password", "contact"]);

// The only fields a user may change on their own profile.
const PROFILE_UPDATE_FIELDS = Object.freeze(["displayName", "contact"]);

module.exports = {
    DISPLAY_NAME_MIN,
    DISPLAY_NAME_MAX,
    EMAIL_MAX,
    CONTACT_MAX,
    PASSWORD_MIN_CHARS,
    PASSWORD_MAX_BYTES,
    EMAIL_PATTERN,
    REGISTRATION_FIELDS,
    PROFILE_UPDATE_FIELDS
};
