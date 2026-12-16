// Session epoch: a counter that changes whenever the signed-in session changes
// (logout, expiry, signing in as someone). Every API request records the epoch
// it started in; a response that arrives after the epoch changed is discarded,
// and invalidating the session aborts every request still in flight. This way
// a slow response from a previous session can never restore its data.

let epoch = 0;
const inFlight = new Set();

export function currentEpoch() {
    return epoch;
}

export function isCurrentEpoch(value) {
    return value === epoch;
}

/** Starts a new session epoch and aborts every request from the old one. */
export function invalidateSession() {
    epoch += 1;
    for (const controller of inFlight) controller.abort();
    inFlight.clear();
    return epoch;
}

/** Registers a request's AbortController; returns a function that unregisters it. */
export function registerController(controller) {
    inFlight.add(controller);
    return () => inFlight.delete(controller);
}

/** Number of requests currently tracked (for tests). */
export function inFlightCount() {
    return inFlight.size;
}

/**
 * One-at-a-time guard for mutations (double clicks, repeated Enter).
 * run(fn) executes fn only if nothing is running; otherwise it resolves to
 * { skipped: true } without calling fn.
 */
export function createSubmitGuard() {
    let busy = false;
    return {
        get busy() {
            return busy;
        },
        async run(fn) {
            if (busy) return { skipped: true };
            busy = true;
            try {
                return { skipped: false, value: await fn() };
            } finally {
                busy = false;
            }
        }
    };
}
