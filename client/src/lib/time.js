// IST helpers. CampusLoop shows and accepts times in IST (UTC+05:30)
// regardless of the device's own timezone. Nothing here uses the device's
// local time: inputs are parsed and outputs formatted with explicit offsets.

export const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parseLocal(local) {
    if (typeof local !== "string") return null;
    const match = LOCAL_PATTERN.exec(local);
    if (!match) return null;
    const [year, month, day, hour, minute] = match.slice(1).map(Number);
    if (hour > 23 || minute > 59) return null;
    const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute));
    // Reject impossible dates such as 2026-02-30 (Date.UTC would roll them over).
    if (utcGuess.getUTCFullYear() !== year || utcGuess.getUTCMonth() !== month - 1 || utcGuess.getUTCDate() !== day) return null;
    return utcGuess.getTime();
}

/**
 * "2026-12-20T09:30" (a datetime-local value meant as IST) →
 * "2026-12-20T09:30:00+05:30". Returns null for invalid input.
 */
export function istLocalToIso(local) {
    return parseLocal(local) === null ? null : `${local}:00+05:30`;
}

/** The instant a datetime-local value (meant as IST) refers to, or null. */
export function istLocalToDate(local) {
    const wallClockAsUtc = parseLocal(local);
    return wallClockAsUtc === null ? null : new Date(wallClockAsUtc - IST_OFFSET_MS);
}

function toDate(value) {
    if (value instanceof Date) return value;
    if (typeof value === "string" || typeof value === "number") {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }
    return null;
}

/** An instant → datetime-local value in IST ("YYYY-MM-DDTHH:mm"). */
export function dateToIstLocal(value) {
    const date = toDate(value);
    if (!date) return "";
    return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16);
}

function istParts(value) {
    const date = toDate(value);
    if (!date) return null;
    const shifted = new Date(date.getTime() + IST_OFFSET_MS);
    const hours24 = shifted.getUTCHours();
    return {
        weekday: WEEKDAYS[shifted.getUTCDay()],
        day: shifted.getUTCDate(),
        month: MONTHS[shifted.getUTCMonth()],
        year: shifted.getUTCFullYear(),
        hours12: hours24 % 12 === 0 ? 12 : hours24 % 12,
        minutes: String(shifted.getUTCMinutes()).padStart(2, "0"),
        meridiem: hours24 < 12 ? "AM" : "PM"
    };
}

/** "9:30 AM" in IST. */
export function formatIstTime(value) {
    const p = istParts(value);
    return p ? `${p.hours12}:${p.minutes} ${p.meridiem}` : "—";
}

/** "Sun 20 Dec 2026" in IST. */
export function formatIstDate(value) {
    const p = istParts(value);
    return p ? `${p.weekday} ${p.day} ${p.month} ${p.year}` : "—";
}

/** "Sun 20 Dec 2026, 9:30 AM IST". */
export function formatIst(value) {
    const p = istParts(value);
    return p ? `${formatIstDate(value)}, ${formatIstTime(value)} IST` : "—";
}

/**
 * min/max for the departure datetime-local input: 15 minutes (rounded up to
 * the next whole minute) to 60 days from now, in IST.
 */
export function departureBounds(now = new Date()) {
    const earliest = Math.ceil((now.getTime() + 15 * MINUTE_MS) / MINUTE_MS) * MINUTE_MS;
    const latest = Math.floor((now.getTime() + 60 * DAY_MS) / MINUTE_MS) * MINUTE_MS;
    return { min: dateToIstLocal(earliest), max: dateToIstLocal(latest) };
}

/** Estimated arrival (Date) for a departure (datetime-local, IST) plus duration, or null. */
export function arrivalPreview(departureLocal, durationMinutes) {
    const departure = istLocalToDate(departureLocal);
    if (!departure || !Number.isInteger(durationMinutes) || durationMinutes <= 0) return null;
    return new Date(departure.getTime() + durationMinutes * MINUTE_MS);
}

/** Splits minutes into { hours, minutes }. */
export function splitDuration(totalMinutes) {
    return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}

/** "1 h 30 min", "45 min". */
export function formatDuration(totalMinutes) {
    if (!Number.isFinite(totalMinutes)) return "—";
    const { hours, minutes } = splitDuration(totalMinutes);
    if (hours === 0) return `${minutes} min`;
    return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}
