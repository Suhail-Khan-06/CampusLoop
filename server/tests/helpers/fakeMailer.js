// A recording mailer for tests. Never sends anything.

/**
 * @param {object} [behaviour]
 * @param {(message) => (void|Promise<void>)} [behaviour.onSend] runs for every
 *   send; throw (or reject) to simulate a delivery failure, or return a promise
 *   that never settles to simulate a hanging SMTP server.
 */
function createFakeMailer(behaviour = {}) {
    const sent = [];
    return {
        sent,
        onSend: behaviour.onSend,
        async sendMail(message) {
            sent.push({ ...message });
            if (this.onSend) await this.onSend(message);
        },
        /** Messages sent to `email`, oldest first. */
        messagesTo(email) {
            return sent.filter((m) => m.to === email);
        },
        /** The 6-digit code in the latest message to `email`, or undefined. */
        latestCode(email) {
            const messages = this.messagesTo(email);
            const last = messages[messages.length - 1];
            return last?.text.match(/\b(\d{6})\b/)?.[1];
        },
        clear() {
            sent.length = 0;
        }
    };
}

/** A controllable clock: starts at real "now" and only moves when told to. */
function createFakeClock(start = new Date()) {
    let current = start.getTime();
    const clock = () => new Date(current);
    clock.advance = (ms) => {
        current += ms;
    };
    clock.set = (date) => {
        current = date.getTime();
    };
    return clock;
}

module.exports = { createFakeMailer, createFakeClock };
