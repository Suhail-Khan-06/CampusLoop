import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { exploreRequestKey, exploreView, isBrowseResponse, isSearchResponse, UNEXPECTED_RESPONSE_MESSAGE } from "./explore.js";

// Response shapes exactly as the backend returns them (server ride.service.js, docs/API.md).
const ride = { id: "r1", departureTime: "2026-12-19T04:30:00.000Z" };
const browseResponse = { mode: "browse", windowEnd: "2026-12-23T04:30:00.000Z", rides: [ride] };
const searchResponse = {
    mode: "search",
    criteria: {
        origin: { key: "iiit-kottayam", name: "IIIT Kottayam", isCustom: false },
        destination: { key: "kottayam-railway-station", name: "Kottayam Railway Station", isCustom: false },
        preferredTime: "2026-12-19T04:30:00.000Z",
        flexibilityMinutes: 60,
        windowStart: "2026-12-19T03:30:00.000Z",
        windowEnd: "2026-12-19T05:30:00.000Z"
    },
    rides: [ride]
};

const BROWSE = exploreRequestKey("");
const SEARCH = exploreRequestKey(
    "origin=iiit-kottayam&destination=kottayam-railway-station&preferredTime=2026-12-19T10%3A00%3A00%2B05%3A30&flexibility=60"
);

describe("BUG-003 regression: results from a previous request are never rendered", () => {
    test("right after Search, a stored browse result is shown as loading, not read as a search response", () => {
        // This is the exact state of the render that crashed: URL already says "search",
        // results still hold the ready browse response.
        const stale = { key: BROWSE, status: "ready", data: browseResponse };
        assert.deepEqual(exploreView(stale, SEARCH), { kind: "loading" });
    });

    test("right after Clear search (or Back), a stored search result is shown as loading", () => {
        const stale = { key: SEARCH, status: "ready", data: searchResponse };
        assert.deepEqual(exploreView(stale, BROWSE), { kind: "loading" });
    });

    test("a result from a different search is also not shown", () => {
        const otherSearch = exploreRequestKey("origin=iiit-kottayam&destination=kochi&preferredTime=x&flexibility=30");
        assert.deepEqual(exploreView({ key: otherSearch, status: "ready", data: searchResponse }, SEARCH), { kind: "loading" });
    });

    test("an error from a previous request is not shown for the new one", () => {
        assert.deepEqual(exploreView({ key: BROWSE, status: "error", error: { message: "x" } }, SEARCH), { kind: "loading" });
    });

    test("even if keys matched, a browse body for a search request is an error state, not a crash", () => {
        const view = exploreView({ key: SEARCH, status: "ready", data: browseResponse }, SEARCH);
        assert.equal(view.kind, "invalid");
        assert.equal(view.error.message, UNEXPECTED_RESPONSE_MESSAGE);
    });
});

describe("exploreView states", () => {
    test("initial and loading states", () => {
        assert.deepEqual(exploreView({ key: null, status: "loading" }, BROWSE), { kind: "loading" });
        assert.deepEqual(exploreView({ key: SEARCH, status: "loading" }, SEARCH), { kind: "loading" });
        assert.deepEqual(exploreView(undefined, SEARCH), { kind: "loading" });
    });

    test("successful search exposes the search window and rides", () => {
        assert.deepEqual(exploreView({ key: SEARCH, status: "ready", data: searchResponse }, SEARCH), {
            kind: "ready",
            mode: "search",
            windowStart: "2026-12-19T03:30:00.000Z",
            windowEnd: "2026-12-19T05:30:00.000Z",
            rides: [ride]
        });
    });

    test("successful browse exposes the browse window and rides", () => {
        assert.deepEqual(exploreView({ key: BROWSE, status: "ready", data: browseResponse }, BROWSE), {
            kind: "ready",
            mode: "browse",
            windowStart: null,
            windowEnd: "2026-12-23T04:30:00.000Z",
            rides: [ride]
        });
    });

    test("empty results are a ready state with no rides (rendered as the empty state)", () => {
        const view = exploreView({ key: SEARCH, status: "ready", data: { ...searchResponse, rides: [] } }, SEARCH);
        assert.equal(view.kind, "ready");
        assert.deepEqual(view.rides, []);
    });

    test("failed requests pass the error through", () => {
        const error = { status: 400, code: "VALIDATION_ERROR", message: "Invalid search." };
        assert.deepEqual(exploreView({ key: SEARCH, status: "error", error }, SEARCH), { kind: "error", error });
    });

    test("unexpected response shapes become an 'invalid' error state", () => {
        const bad = [
            null,
            "text",
            [],
            { mode: "search", rides: [] }, // no criteria (the field the crash read)
            { ...searchResponse, criteria: { ...searchResponse.criteria, windowStart: undefined } },
            { ...searchResponse, criteria: { ...searchResponse.criteria, windowEnd: "not a date" } },
            { ...searchResponse, rides: undefined },
            { ...searchResponse, mode: "other" }
        ];
        for (const data of bad) {
            assert.equal(exploreView({ key: SEARCH, status: "ready", data }, SEARCH).kind, "invalid", JSON.stringify(data));
        }
        for (const data of [null, { mode: "browse", rides: [] }, { ...browseResponse, rides: {} }, searchResponse]) {
            assert.equal(exploreView({ key: BROWSE, status: "ready", data }, BROWSE).kind, "invalid", JSON.stringify(data));
        }
    });
});

describe("response shape checks match docs/API.md", () => {
    test("documented shapes are accepted", () => {
        assert.equal(isSearchResponse(searchResponse), true);
        assert.equal(isBrowseResponse(browseResponse), true);
    });

    test("one shape is never mistaken for the other", () => {
        assert.equal(isSearchResponse(browseResponse), false);
        assert.equal(isBrowseResponse(searchResponse), false);
    });

    test("request keys distinguish browse from every search", () => {
        assert.notEqual(BROWSE, SEARCH);
        assert.equal(exploreRequestKey(""), exploreRequestKey(undefined));
    });
});
