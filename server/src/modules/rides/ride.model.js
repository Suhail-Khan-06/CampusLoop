const mongoose = require("mongoose");
const {
    CAPACITY_MIN,
    CAPACITY_MAX,
    DURATION_MIN_MINUTES,
    DURATION_MAX_MINUTES,
    PICKUP_MIN,
    PICKUP_MAX,
    NOTES_MAX,
    FARE_MIN,
    FARE_MAX,
    MINUTE_MS,
    ACTIVITY_TYPES
} = require("./ride.constants");

const { Schema } = mongoose;
const integer = { validator: Number.isInteger, message: "{PATH} must be an integer." };

const locationSchema = new Schema(
    {
        key: { type: String, required: true }, // "iiit-kottayam" or "custom:<normalised name>"
        name: { type: String, required: true }, // display name
        isCustom: { type: Boolean, required: true }
    },
    { _id: false }
);

// Order matters: members[0] is the organizer. There is no separate organizer
// field that could disagree with the membership list.
const memberSchema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: "User", required: true },
        joinedAt: { type: Date, required: true }
    },
    { _id: false }
);

const activitySchema = new Schema(
    {
        type: { type: String, enum: ACTIVITY_TYPES, required: true },
        user: { type: Schema.Types.ObjectId, ref: "User", required: true },
        at: { type: Date, required: true },
        reason: { type: String }, // withdrawals (M4B)
        isLate: { type: Boolean } // late withdrawals (M4B)
    },
    { _id: false }
);

const rideSchema = new Schema(
    {
        origin: { type: locationSchema, required: true },
        destination: { type: locationSchema, required: true },
        departureTime: { type: Date, required: true }, // UTC
        durationMinutes: { type: Number, required: true, min: DURATION_MIN_MINUTES, max: DURATION_MAX_MINUTES, validate: integer },
        arrivalTime: { type: Date, required: true }, // UTC, always departure + duration (server-calculated)
        capacity: { type: Number, required: true, min: CAPACITY_MIN, max: CAPACITY_MAX, validate: integer },
        members: { type: [memberSchema], default: [] },
        createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
        // Private: excluded from queries unless explicitly selected.
        pickupInstructions: { type: String, required: true, trim: true, minlength: PICKUP_MIN, maxlength: PICKUP_MAX, select: false },
        notes: { type: String, trim: true, maxlength: NOTES_MAX },
        estimatedFare: { type: Number, min: FARE_MIN, max: FARE_MAX, validate: integer },
        // Only active/cancelled is stored. open/full/departed are derived.
        status: { type: String, enum: ["active", "cancelled"], default: "active", required: true },
        cancellation: {
            type: new Schema(
                {
                    at: { type: Date, required: true },
                    by: { type: Schema.Types.ObjectId, ref: "User" },
                    reason: { type: String }
                },
                { _id: false }
            ),
            default: undefined
        },
        activity: { type: [activitySchema], default: [] }
    },
    { timestamps: true }
);

// Document-level invariants. (Atomic conditional updates in M4B must enforce
// the same rules in their filters, because update validators do not run this.)
rideSchema.pre("validate", function checkInvariants() {
    const count = this.members.length;
    const min = this.status === "cancelled" ? 0 : 1;
    if (count < min || count > this.capacity) {
        this.invalidate(
            "members",
            this.status === "cancelled"
                ? `A cancelled ride can have 0–${this.capacity} members.`
                : `An active ride must have 1–${this.capacity} members.`
        );
    }

    const ids = this.members.map((member) => String(member.user));
    if (new Set(ids).size !== ids.length) {
        this.invalidate("members", "A student can only be a member once.");
    }

    if (this.departureTime && this.arrivalTime && this.durationMinutes !== undefined) {
        const expected = this.departureTime.getTime() + this.durationMinutes * MINUTE_MS;
        if (this.arrivalTime.getTime() !== expected) {
            this.invalidate("arrivalTime", "arrivalTime must equal departureTime + durationMinutes.");
        }
    }

    if (this.status === "cancelled" && !this.cancellation) {
        this.invalidate("cancellation", "A cancelled ride needs cancellation details.");
    }
});

// Route search: exact origin/destination, active, by departure time.
rideSchema.index({ "origin.key": 1, "destination.key": 1, status: 1, departureTime: 1 });
// A user's schedule: overlap checks filter by member, status and time range.
rideSchema.index({ "members.user": 1, status: 1, departureTime: 1, arrivalTime: 1 });
// Browse: upcoming active rides by departure.
rideSchema.index({ status: 1, departureTime: 1 });

const Ride = mongoose.model("Ride", rideSchema);

module.exports = { Ride };
