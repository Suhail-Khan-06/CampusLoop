// Helpers for the institutional email verification flow on the registration
// page. They mirror the backend rules so mistakes are caught before a request;
// the backend stays authoritative.
//
// The registration proof returned by verify-code is kept only in React state
// (memory). It is never written to localStorage/sessionStorage, a cookie or a URL.

import { LIMITS, validateProfile } from "./validation.js";

export const INSTITUTIONAL_DOMAIN = "iiitkottayam.ac.in";
export const OTP_LENGTH = 6;

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;
const OTP_PATTERN = /^\d{6}$/;

function utf8Bytes(text) {
    return new TextEncoder().encode(text).length;
}

/** Step 1: only an address at exactly the institutional domain (no subdomains). */
export function validateInstitutionalEmail(raw, domain = INSTITUTIONAL_DOMAIN) {
    const email = String(raw ?? "").trim().toLowerCase();
    let error = null;
    if (!email) error = "Email is required.";
    else if (email.length > LIMITS.emailMax || !EMAIL_PATTERN.test(email)) error = "Enter a valid email address.";
    else if (email.slice(email.lastIndexOf("@") + 1) !== domain) error = `Use your @${domain} email address.`;
    return { ok: error === null, email, error };
}

/** Step 2: exactly six digits; spaces (e.g. pasted "123 456") are ignored. */
export function validateOtp(raw) {
    const code = String(raw ?? "").replace(/\s+/g, "");
    if (!code) return { ok: false, code, error: "Enter the 6-digit code from the email." };
    if (!OTP_PATTERN.test(code)) return { ok: false, code, error: "The code is exactly 6 digits." };
    return { ok: true, code, error: null };
}

/** Step 3: display name, password and optional contact (the email is already verified). */
export function validateRegistrationDetails({ displayName, password, contact }) {
    const profile = validateProfile({ displayName, contact });
    const errors = { ...profile.errors };
    const pass = password ?? "";
    if (!pass) errors.password = "Password is required.";
    else if ([...pass].length < LIMITS.passwordMinChars) errors.password = `Password must be at least ${LIMITS.passwordMinChars} characters.`;
    else if (utf8Bytes(pass) > LIMITS.passwordMaxBytes) {
        errors.password = `Password must be at most ${LIMITS.passwordMaxBytes} bytes (non-English characters can use 2–4 bytes each).`;
    }
    const value = { displayName: profile.value.displayName, password: pass };
    if (profile.value.contact) value.contact = profile.value.contact;
    return { errors, ok: Object.keys(errors).length === 0, value };
}

/**
 * A deadline on THIS device's clock: `seconds` (a duration measured by the
 * server) after `now`, the moment the response arrived. Countdowns built this
 * way are right even when the device clock is wrong. Falls back to the
 * server's absolute ISO time when no duration is given.
 */
export function localDeadline(seconds, fallbackIso, now = Date.now()) {
    if (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0) return now + seconds * 1000;
    const absolute = Date.parse(fallbackIso ?? "");
    return Number.isNaN(absolute) ? null : absolute;
}

/** Whole seconds from `now` until the target (ms timestamp or ISO string); never negative, 0 for invalid input. */
export function secondsUntil(target, now = Date.now()) {
    const targetMs = typeof target === "number" ? target : Date.parse(target ?? "");
    if (!Number.isFinite(targetMs)) return 0;
    const nowMs = now instanceof Date ? now.getTime() : now;
    return Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
}

/** 75 -> "1:15", 5 -> "0:05". */
export function formatCountdown(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const minutes = Math.floor(total / 60);
    const rest = String(total % 60).padStart(2, "0");
    return `${minutes}:${rest}`;
}

/**
 * Where the registration flow should go after an API error, and what to say.
 * step: "email" (start over / retry sending), "code" (stay on code entry),
 * "details" (stay on the final form), or null for errors shown in place.
 * clearProof: the proof (if any) must be discarded.
 */
export function registrationErrorStep(error) {
    const code = error?.code;
    switch (code) {
        case "REGISTRATION_PROOF_INVALID":
            return {
                step: "email",
                clearProof: true,
                message: "Your email verification has expired or was already used. Please verify your email again."
            };
        case "EMAIL_TAKEN":
            return { step: "email", clearProof: true, message: "An account with this email already exists. Try signing in instead." };
        case "EMAIL_DELIVERY_FAILED":
            return { step: "email", clearProof: true, message: "We could not send the email. Please try again in a moment." };
        case "EMAIL_UNAVAILABLE":
            return { step: "email", clearProof: true, message: "Email delivery is not available on this server right now, so registration cannot continue." };
        case "INSTITUTIONAL_EMAIL_REQUIRED":
            return { step: "email", clearProof: true, message: error.message || `Use your @${INSTITUTIONAL_DOMAIN} email address.` };
        case "OTP_RESEND_COOLDOWN":
        case "OTP_SEND_LIMIT": {
            const retry = error.details?.retryAfterSeconds;
            const retryAfterSeconds = typeof retry === "number" && retry > 0 ? retry : 0;
            const when = retryAfterSeconds ? ` You can request another code in ${formatCountdown(retryAfterSeconds)}.` : "";
            return {
                step: null,
                clearProof: false,
                message: `${error.message}${when}`,
                retryAfterSeconds,
                // Only a cooldown means a code was sent moments ago and can be entered;
                // after the hourly limit there may be no usable code at all.
                codeMayBePending: code === "OTP_RESEND_COOLDOWN"
            };
        }
        case "OTP_INVALID": {
            const remaining = error.details?.attemptsRemaining;
            if (remaining === 0) {
                return { step: "code", clearProof: true, message: "That code is not correct and no attempts are left. Request a new code." };
            }
            const suffix = typeof remaining === "number" ? ` ${remaining} attempt${remaining === 1 ? "" : "s"} left.` : "";
            return { step: "code", clearProof: true, message: `That code is not correct.${suffix}` };
        }
        case "OTP_EXPIRED":
            return { step: "code", clearProof: true, message: "This code has expired. Request a new code." };
        case "OTP_ATTEMPTS_EXCEEDED":
            return { step: "code", clearProof: true, message: "Too many incorrect attempts for this code. Request a new code." };
        case "OTP_VERIFY_LIMIT":
            return { step: "code", clearProof: true, message: error.message || "Too many verification attempts. Try again later." };
        default:
            return { step: null, clearProof: false, message: error?.message || "Something went wrong. Please try again." };
    }
}
