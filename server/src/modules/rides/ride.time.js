// Time handling. Everything is stored as UTC Date objects. Input must carry an
// explicit UTC offset, and output is given both in UTC and in IST (UTC+05:30).

const { IST_OFFSET_MINUTES, MINUTE_MS } = require("./ride.constants");

const ISO_WITH_OFFSET =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/;

function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate(); // month is 1-based here
}

/**
 * Parses "YYYY-MM-DDTHH:mm[:ss[.sss]](Z|±HH:mm)" strictly.
 * Rejects missing offsets (ambiguous) and impossible values such as
 * 2026-02-30, 24:00 or +05:60 instead of letting Date roll them over.
 * @returns {Date|null}
 */
function parseOffsetDateTime(text) {
    if (typeof text !== "string") return null;
    const match = ISO_WITH_OFFSET.exec(text);
    if (!match) return null;

    const [, y, mo, d, h, mi, s = "0", frac = "0", zone, sign, oh, om] = match;
    const year = Number(y);
    const month = Number(mo);
    const day = Number(d);
    const hour = Number(h);
    const minute = Number(mi);
    const second = Number(s);
    const millis = Number(frac.padEnd(3, "0"));

    if (month < 1 || month > 12) return null;
    if (day < 1 || day > daysInMonth(year, month)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;

    let offsetMinutes = 0;
    if (zone !== "Z") {
        const offsetHours = Number(oh);
        const offsetMins = Number(om);
        if (offsetHours > 14 || offsetMins > 59) return null;
        offsetMinutes = (sign === "-" ? -1 : 1) * (offsetHours * 60 + offsetMins);
    }

    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, millis) - offsetMinutes * MINUTE_MS;
    return new Date(utcMs);
}

/**
 * Query strings decode "+" as a space, so "…T09:30:00+05:30" can arrive as
 * "…T09:30:00 05:30". Restore the "+" in the offset position only.
 */
function restorePlusInOffset(text) {
    return typeof text === "string" ? text.replace(/(T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?) (\d{2}:\d{2})$/, "$1+$2") : text;
}

/** Formats a Date as IST, e.g. "2026-12-20T09:30:00+05:30". */
function toIstIso(date) {
    if (!date) return null;
    const shifted = new Date(date.getTime() + IST_OFFSET_MINUTES * MINUTE_MS);
    return shifted.toISOString().replace(/\.\d{3}Z$/, "+05:30");
}

module.exports = { parseOffsetDateTime, restorePlusInOffset, toIstIso };
