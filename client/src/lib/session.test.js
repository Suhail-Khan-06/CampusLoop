import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { currentEpoch, isCurrentEpoch, invalidateSession, registerController, inFlightCount, createSubmitGuard } from "./session.js";

describe("session epoch", () => {
    test("invalidating starts a new epoch; old epochs are no longer current", () => {
        const before = currentEpoch();
        const after = invalidateSession();
        assert.equal(after, before + 1);
        assert.equal(isCurrentEpoch(before), false);
        assert.equal(isCurrentEpoch(after), true);
    });

    test("invalidating aborts and forgets every registered controller", () => {
        const a = new AbortController();
        const b = new AbortController();
        registerController(a);
        const unregisterB = registerController(b);
        unregisterB(); // finished request
        invalidateSession();
        assert.equal(a.signal.aborted, true);
        assert.equal(b.signal.aborted, false, "finished requests are not touched");
        assert.equal(inFlightCount(), 0);
    });
});

describe("createSubmitGuard", () => {
    test("only one submission runs at a time; extra clicks are skipped", async () => {
        const guard = createSubmitGuard();
        let calls = 0;
        let finish;
        const work = () =>
            new Promise((resolve) => {
                calls += 1;
                finish = () => resolve("done");
            });

        const first = guard.run(work);
        assert.equal(guard.busy, true);
        const second = await guard.run(work);
        const third = await guard.run(work);
        assert.deepEqual(second, { skipped: true });
        assert.deepEqual(third, { skipped: true });
        finish();
        assert.deepEqual(await first, { skipped: false, value: "done" });
        assert.equal(calls, 1);
        assert.equal(guard.busy, false);
    });

    test("the guard is released after a failure, so the user can retry", async () => {
        const guard = createSubmitGuard();
        await assert.rejects(guard.run(async () => {
            throw new Error("409");
        }));
        assert.equal(guard.busy, false);
        assert.deepEqual(await guard.run(async () => 1), { skipped: false, value: 1 });
    });
});
