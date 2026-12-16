// Email delivery behind a tiny interface: { sendMail({ to, subject, text }) }.
// The app receives a mailer, so tests inject a fake one and never send email.
// Nothing here logs message contents (codes) or credentials.

const nodemailer = require("nodemailer");
const { DEFAULT_MAIL_SEND_TIMEOUT_MS } = require("./auth.config");

class MailDeliveryError extends Error {
    constructor(code) {
        super("Email delivery failed.");
        this.name = "MailDeliveryError";
        this.code = code; // e.g. "ETIMEDOUT", "EAUTH", "SEND_TIMEOUT"; never a message body
    }
}

/**
 * Nodemailer SMTP transport with bounded connection, greeting and socket
 * timeouts. `config` comes from parseSmtpConfig().
 */
function smtpTransportOptions(config) {
    return {
        host: config.host,
        port: config.port,
        secure: config.secure,
        // Without implicit TLS, insist on STARTTLS: if the server does not offer
        // it (or an attacker strips it), fail instead of sending the password
        // and the codes in cleartext. Certificate checks stay at their default.
        requireTLS: !config.secure,
        auth: { user: config.user, pass: config.pass },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000
    };
}

function createSmtpMailer(config) {
    const transport = nodemailer.createTransport(smtpTransportOptions(config));
    return {
        async sendMail({ to, subject, text }) {
            // Address object: Nodemailer encodes the display name safely.
            await transport.sendMail({ from: { name: config.fromName, address: config.user }, to, subject, text });
        }
    };
}

/** Used where no SMTP is configured (demo mode): every send fails as unavailable. */
function createUnavailableMailer() {
    return {
        unavailable: true,
        async sendMail() {
            throw new MailDeliveryError("UNAVAILABLE");
        }
    };
}

/**
 * Sends through `mailer`, failing with MailDeliveryError if the send rejects
 * or does not finish within `timeoutMs`, so a request never hangs on SMTP.
 */
async function deliver(mailer, message, timeoutMs = DEFAULT_MAIL_SEND_TIMEOUT_MS) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new MailDeliveryError("SEND_TIMEOUT")), timeoutMs);
    });
    try {
        await Promise.race([Promise.resolve().then(() => mailer.sendMail(message)), timeout]);
    } catch (error) {
        if (error instanceof MailDeliveryError) throw error;
        throw new MailDeliveryError(typeof error?.code === "string" ? error.code : "SEND_FAILED");
    } finally {
        clearTimeout(timer);
    }
}

module.exports = { MailDeliveryError, smtpTransportOptions, createSmtpMailer, createUnavailableMailer, deliver };
