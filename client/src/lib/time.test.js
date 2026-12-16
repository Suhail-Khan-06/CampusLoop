import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
    istLocalToIso,
    istLocalToDate,
    dateToIstLocal,
    formatIst,
    formatIstTime,
    formatIstDate,
    departureBounds,
    arrivalPreview,
    formatDuration
} from "./time.js";

describe("IST input conversion", () => {
    test("a datetime-local value becomes ISO with an explicit +05:30 offset", () => {
        assert.equal(istLocalToIso("2026-12-20T09:30"), "2026-12-20T09:30:00+05:30");
        assert.equal(istLocalToIso("2026-12-20T00:00"), "2026-12-20T00:00:00+05:30");
    });

    test("the instant is IST, not the device's timezone", () => {
        // 09:30 IST is 04:00 UTC, whatever process.env.TZ is.
        assert.equal(istLocalToDate("2026-12-20T09:30").toISOString(), "2026-12-20T04:00:00.000Z");
        // Just after midnight IST is the previous day in UTC.
        assert.equal(istLocalToDate("2026-12-20T00:15").toISOString(), "2026-12-19T18:45:00.000Z");
    });

    test("impossible or malformed values are rejected", () => {
        for (const bad of ["", "2026-02-30T10:00", "2026-13-01T10:00", "2026-12-20T24:00", "2026-12-20 09:30", "2026-12-20", null, undefined]) {
            assert.equal(istLocalToIso(bad), null, String(bad));
            assert.equal(istLocalToDate(bad), null, String(bad));
        }
    });

    test("leap day is accepted only in leap years", () => {
        assert.equal(istLocalToIso("2028-02-29T10:00"), "2028-02-29T10:00:00+05:30");
        assert.equal(istLocalToIso("2027-02-29T10:00"), null);
    });

    test("round-trip: instant → IST datetime-local → same instant", () => {
        const instant = new Date("2026-12-19T18:45:00.000Z");
        assert.equal(dateToIstLocal(instant), "2026-12-20T00:15");
        assert.equal(istLocalToDate(dateToIstLocal(instant)).getTime(), instant.getTime());
    });
});

describe("IST display", () => {
    test("formats UTC instants in IST with an explicit label", () => {
        assert.equal(formatIst("2026-12-20T04:00:00.000Z"), "Sun 20 Dec 2026, 9:30 AM IST");
        assert.equal(formatIstTime("2026-12-20T12:45:00.000Z"), "6:15 PM");
        assert.equal(formatIstTime("2026-12-19T18:30:00.000Z"), "12:00 AM");
        assert.equal(formatIstTime("2026-12-20T06:30:00.000Z"), "12:00 PM");
        assert.equal(formatIstDate("2026-12-19T18:45:00.000Z"), "Sun 20 Dec 2026");
    });

    test("accepts IST-offset strings from the API too", () => {
        assert.equal(formatIst("2026-12-20T09:30:00+05:30"), "Sun 20 Dec 2026, 9:30 AM IST");
    });

    test("invalid values show a dash instead of crashing", () => {
        assert.equal(formatIst("nope"), "—");
        assert.equal(formatIst(null), "—");
    });
});

describe("departure bounds and arrival preview", () => {
    test("min is 15 minutes ahead (rounded up), max is 60 days ahead, both in IST", () => {
        const now = new Date("2026-12-20T04:00:30.000Z"); // 09:30:30 IST
        const { min, max } = departureBounds(now);
        assert.equal(min, "2026-12-20T09:46");
        assert.equal(max, "2027-02-18T09:30");
    });

    test("arrival preview adds the duration to the IST departure", () => {
        assert.equal(arrivalPreview("2026-12-20T23:30", 90).toISOString(), "2026-12-20T19:30:00.000Z");
        assert.equal(formatIst(arrivalPreview("2026-12-20T23:30", 90)), "Mon 21 Dec 2026, 1:00 AM IST");
        assert.equal(arrivalPreview("bad", 60), null);
        assert.equal(arrivalPreview("2026-12-20T09:30", 0), null);
    });

    test("durations are readable", () => {
        assert.equal(formatDuration(45), "45 min");
        assert.equal(formatDuration(60), "1 h");
        assert.equal(formatDuration(150), "2 h 30 min");
    });
});
