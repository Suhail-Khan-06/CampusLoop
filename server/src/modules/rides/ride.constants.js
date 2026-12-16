const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

module.exports = Object.freeze({
    MINUTE_MS,
    HOUR_MS,
    DAY_MS,
    MIN_DEPARTURE_LEAD_MS: 15 * MINUTE_MS,
    MAX_DEPARTURE_LEAD_MS: 60 * DAY_MS,
    DURATION_MIN_MINUTES: 15,
    DURATION_MAX_MINUTES: 8 * 60,
    CAPACITY_MIN: 2,
    CAPACITY_MAX: 6,
    PICKUP_MIN: 5,
    PICKUP_MAX: 300,
    NOTES_MAX: 300,
    FARE_MIN: 1,
    FARE_MAX: 20000,
    FLEXIBILITY_OPTIONS: Object.freeze([30, 60, 120, 240]),
    DEFAULT_FLEXIBILITY: 60,
    BROWSE_WINDOW_MS: 7 * DAY_MS,
    PRIVATE_ACCESS_AFTER_ARRIVAL_MS: 24 * HOUR_MS,
    SEARCH_RESULT_LIMIT: 50,
    BROWSE_RESULT_LIMIT: 100,
    IST_OFFSET_MINUTES: 330,
    CREATE_FIELDS: Object.freeze([
        "origin",
        "destination",
        "departureTime",
        "durationMinutes",
        "capacity",
        "pickupInstructions",
        "notes",
        "estimatedFare"
    ]),
    SEARCH_FIELDS: Object.freeze(["origin", "destination", "preferredTime", "flexibility"]),
    // Membership (M4B)
    LATE_WITHDRAWAL_WINDOW_MS: 60 * MINUTE_MS, // withdrawing ≤ 60 min before departure is "late"
    WITHDRAWAL_REASON_MAX: 300,
    JOIN_FIELDS: Object.freeze(["acknowledgeCoordinationOnly"]),
    LEAVE_FIELDS: Object.freeze(["reason"]),
    // My Rides (M5)
    MY_RIDES_VIEWS: Object.freeze(["upcoming", "past"]),
    MY_RIDES_LIMIT: 100,
    ACTIVITY_TYPES: Object.freeze(["created", "joined", "withdrew", "promoted", "cancelled"])
});
