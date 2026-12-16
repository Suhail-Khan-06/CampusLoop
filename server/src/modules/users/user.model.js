const mongoose = require("mongoose");
const {
    DISPLAY_NAME_MIN,
    DISPLAY_NAME_MAX,
    EMAIL_MAX,
    CONTACT_MAX,
    EMAIL_PATTERN
} = require("./user.constants");

// Fields that must never leave the server.
const INTERNAL_FIELDS = ["passwordHash", "scheduleVersion", "emailVerifiedAt", "isDemo", "__v"];

function hideInternalFields(doc, ret) {
    for (const field of INTERNAL_FIELDS) {
        delete ret[field];
    }
    if (ret._id !== undefined) {
        ret.id = String(ret._id);
        delete ret._id;
    }
    return ret;
}

const userSchema = new mongoose.Schema(
    {
        displayName: {
            type: String,
            required: true,
            trim: true,
            minlength: DISPLAY_NAME_MIN,
            maxlength: DISPLAY_NAME_MAX
        },
        email: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
            maxlength: EMAIL_MAX,
            match: EMAIL_PATTERN,
            // NOTE: `unique` asks MongoDB to build a unique index. It is not a
            // validator: validate()/validateSync() cannot detect duplicates.
            // Duplicates surface as a duplicate-key error (code 11000) on save.
            unique: true
        },
        passwordHash: {
            type: String,
            required: true,
            // Excluded from query results unless explicitly requested with
            // .select("+passwordHash"). Has no effect on documents created in
            // memory, which is why toJSON/toObject also strip it.
            select: false
        },
        contact: {
            type: String,
            trim: true,
            maxlength: CONTACT_MAX
        },
        // Set only when the account is created with a valid, single-use
        // registration proof (institutional email ownership was verified).
        // Accounts without it cannot sign in or use any protected route.
        // Existing documents are never backfilled.
        emailVerifiedAt: {
            type: Date
        },
        // Fictional reviewer accounts that only exist in the isolated local demo
        // mode. Rejected everywhere whenever demo mode is off.
        isDemo: {
            type: Boolean,
            default: false
        },
        // Incremented inside ride transactions to serialise concurrent changes
        // to one user's schedule (see docs/SPEC.md, Concurrency).
        scheduleVersion: {
            type: Number,
            default: 0,
            min: 0,
            validate: {
                validator: Number.isInteger,
                message: "scheduleVersion must be an integer."
            }
        }
    },
    {
        timestamps: true,
        toJSON: { transform: hideInternalFields },
        toObject: { transform: hideInternalFields }
    }
);

/**
 * OWN-ACCOUNT serializer: what a signed-in user sees about THEMSELVES
 * (GET /api/auth/me, PATCH /api/users/me, register/login responses).
 *
 * It includes email and contact, so it must NOT be used to show one student
 * to another (ride members, organizers, search results). Those views need
 * their own, narrower serializer in the rides module.
 *
 * Built from an allowlist so new internal fields are never exposed by
 * accident. Accepts a Mongoose document or a plain object.
 */
function toOwnAccount(user) {
    const account = {
        id: String(user._id ?? user.id),
        displayName: user.displayName,
        email: user.email,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt
    };
    if (user.contact) {
        account.contact = user.contact;
    }
    return account;
}

const User = mongoose.model("User", userSchema);

module.exports = { User, toOwnAccount };
