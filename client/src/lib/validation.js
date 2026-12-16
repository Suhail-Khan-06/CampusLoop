// Client-side form checks that mirror the backend limits, so most mistakes are
// caught before a request. The backend stays authoritative: its field errors
// are shown as well.

import { istLocalToDate, istLocalToIso } from "./time.js";

export const LIMITS = Object.freeze({
    displayNameMin: 2,
    displayNameMax: 80,
    emailMax: 254,
    contactMax: 100,
    passwordMinChars: 8,
    passwordMaxBytes: 72,
    customLocationMin: 2,
    customLocationMax: 80,
    minLeadMinutes: 15,
    maxLeadDays: 60,
    durationMin: 15,
    durationMax: 480,
    capacityMin: 2,
    capacityMax: 6,
    pickupMin: 5,
    pickupMax: 300,
    notesMax: 300,
    fareMin: 1,
    fareMax: 20000,
    reasonMax: 300
});

export const FLEXIBILITY_OPTIONS = Object.freeze([30, 60, 120, 240]);
export const DEFAULT_FLEXIBILITY = 60;
export const OTHER_LOCATION_ID = "other";

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;
const UNSAFE_TEXT = /[\u0000-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/;
const UNSAFE_MULTILINE_TEXT = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/;
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const MINUTE_MS = 60 * 1000;

/** Same heuristic as the server: an email address, or 10+ digits ignoring separators. */
export function looksLikeContactInfo(text) {
    if (typeof text !== "string") return false;
    if (EMAIL_LIKE.test(text)) return true;
    return /\d{10,}/.test(text.replace(/[\s\-().+]/g, ""));
}

function utf8Bytes(text) {
    return new TextEncoder().encode(text).length;
}

function normalizeMultiline(text) {
    return String(text ?? "").replace(/\r\n?/g, "\n").trim();
}

function hasErrors(errors) {
    return Object.keys(errors).length > 0;
}

// ---------- accounts ----------

function checkDisplayName(raw, errors) {
    const value = String(raw ?? "").trim();
    if (!value) errors.displayName = "Display name is required.";
    else if (value.length < LIMITS.displayNameMin || value.length > LIMITS.displayNameMax) {
        errors.displayName = `Display name must be ${LIMITS.displayNameMin}–${LIMITS.displayNameMax} characters.`;
    } else if (UNSAFE_TEXT.test(value)) errors.displayName = "Display name contains invisible or control characters.";
    return value;
}

function checkContact(raw, errors) {
    const value = String(raw ?? "").trim();
    if (value.length > LIMITS.contactMax) errors.contact = `Contact must be at most ${LIMITS.contactMax} characters.`;
    else if (UNSAFE_TEXT.test(value)) errors.contact = "Contact contains invisible or control characters.";
    return value;
}

export function validateLogin({ email, password }) {
    const errors = {};
    const value = String(email ?? "").trim().toLowerCase();
    if (!value) errors.email = "Email is required.";
    if (!password) errors.password = "Password is required.";
    return { errors, ok: !hasErrors(errors), value: { email: value, password: password ?? "" } };
}

export function validateRegistration({ displayName, email, password, contact }) {
    const errors = {};
    const name = checkDisplayName(displayName, errors);
    const mail = String(email ?? "").trim().toLowerCase();
    if (!mail) errors.email = "Email is required.";
    else if (mail.length > LIMITS.emailMax || !EMAIL_PATTERN.test(mail)) errors.email = "Enter a valid email address.";
    const pass = password ?? "";
    if (!pass) errors.password = "Password is required.";
    else if ([...pass].length < LIMITS.passwordMinChars) errors.password = `Password must be at least ${LIMITS.passwordMinChars} characters.`;
    else if (utf8Bytes(pass) > LIMITS.passwordMaxBytes) {
        errors.password = `Password must be at most ${LIMITS.passwordMaxBytes} bytes (non-English characters can use 2–4 bytes each).`;
    }
    const contactValue = checkContact(contact, errors);

    const value = { displayName: name, email: mail, password: pass };
    if (contactValue) value.contact = contactValue;
    return { errors, ok: !hasErrors(errors), value };
}

/** Profile update body: always both fields; an empty contact is sent as null (removes it). */
export function validateProfile({ displayName, contact }) {
    const errors = {};
    const name = checkDisplayName(displayName, errors);
    const contactValue = checkContact(contact, errors);
    return { errors, ok: !hasErrors(errors), value: { displayName: name, contact: contactValue || null } };
}

// ---------- locations ----------

export function normalizeLocationText(raw) {
    return String(raw ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Mirrors the server's location resolution using GET /api/locations data.
 * @param {{ id: string, custom?: string }} choice selected id, or "other" + custom text
 * @param {Array<{ id, name, aliases }>} locations predefined locations
 * @returns {{ value?: { key, name, isCustom }, error?: string, apiValue?: string }}
 */
export function resolveLocationChoice(choice, locations) {
    const id = choice?.id ?? "";
    if (!id) return { error: "Choose a location." };
    if (id !== OTHER_LOCATION_ID) {
        const location = locations.find((l) => l.id === id);
        if (!location) return { error: "Choose a location." };
        return { value: { key: location.id, name: location.name, isCustom: false }, apiValue: location.id };
    }
    const text = String(choice.custom ?? "").normalize("NFKC").trim().replace(/\s+/g, " ");
    if (!text) return { error: "Enter the place name." };
    const normalized = normalizeLocationText(text);
    const predefined = locations.find((l) =>
        [l.id, l.name, ...(l.aliases ?? [])].some((t) => normalizeLocationText(t) === normalized)
    );
    if (predefined) return { value: { key: predefined.id, name: predefined.name, isCustom: false }, apiValue: text };
    if (normalized === OTHER_LOCATION_ID) return { error: 'Enter the place name instead of "Other".' };
    if (text.length < LIMITS.customLocationMin || text.length > LIMITS.customLocationMax) {
        return { error: `Place name must be ${LIMITS.customLocationMin}–${LIMITS.customLocationMax} characters.` };
    }
    if (UNSAFE_TEXT.test(text)) return { error: "Place name contains invisible or control characters." };
    return { value: { key: `custom:${normalized}`, name: text, isCustom: true }, apiValue: text };
}

function checkRoute(origin, destination, campusId, errors) {
    if (!origin.value || !destination.value) return;
    if (origin.value.key === destination.value.key) {
        errors.destination = "Origin and destination must be different.";
    } else if (origin.value.key !== campusId && destination.value.key !== campusId) {
        errors.destination = "One end of the ride must be IIIT Kottayam.";
    }
}

// ---------- search ----------

/** @returns {{ ok, errors, params?: URLSearchParams }} */
export function validateSearch({ origin, destination, preferredLocal, flexibility }, { locations, campusId, now = new Date() }) {
    const errors = {};
    const o = resolveLocationChoice(origin, locations);
    const d = resolveLocationChoice(destination, locations);
    if (o.error) errors.origin = o.error;
    if (d.error) errors.destination = d.error;
    checkRoute(o, d, campusId, errors);
    const preferredTime = istLocalToIso(preferredLocal);
    if (!preferredTime) errors.preferredTime = "Choose a preferred date and time (IST).";
    const flex = Number(flexibility ?? DEFAULT_FLEXIBILITY);
    if (!FLEXIBILITY_OPTIONS.includes(flex)) errors.flexibility = "Choose a flexibility option.";
    // The backend never returns departed rides, so a window that has entirely
    // ended can never match. A window that is only partly past is still useful.
    if (preferredTime && !errors.flexibility) {
        const windowEnd = Date.parse(preferredTime) + flex * 60_000;
        if (windowEnd <= now.getTime()) {
            errors.preferredTime = `That time is already past, even allowing ±${flex} minutes flexibility. Choose a later time (IST).`;
        }
    }
    if (hasErrors(errors)) return { ok: false, errors };
    const params = new URLSearchParams({
        origin: o.apiValue,
        destination: d.apiValue,
        preferredTime,
        flexibility: String(flex)
    });
    return { ok: true, errors, params };
}

// ---------- ride creation ----------

function wholeNumber(raw) {
    const text = String(raw ?? "").trim();
    if (!/^\d+$/.test(text)) return null;
    return Number(text);
}

/**
 * Validates the offer-a-ride form and builds the exact POST /api/rides body.
 * Form values are the raw input strings.
 */
export function validateRideForm(form, { locations, campusId, now = new Date() }) {
    const errors = {};
    const o = resolveLocationChoice(form.origin, locations);
    const d = resolveLocationChoice(form.destination, locations);
    if (o.error) errors.origin = o.error;
    if (d.error) errors.destination = d.error;
    checkRoute(o, d, campusId, errors);

    const departureTime = istLocalToIso(form.departureLocal);
    const departure = istLocalToDate(form.departureLocal);
    if (!departureTime) errors.departureTime = "Choose a departure date and time (IST).";
    else {
        const lead = departure.getTime() - now.getTime();
        if (lead < LIMITS.minLeadMinutes * MINUTE_MS) errors.departureTime = "Departure must be at least 15 minutes from now.";
        else if (lead > LIMITS.maxLeadDays * 24 * 60 * MINUTE_MS) errors.departureTime = "Departure must be at most 60 days from now.";
    }

    const hours = wholeNumber(form.durationHours === "" ? "0" : form.durationHours);
    const mins = wholeNumber(form.durationMinutes === "" ? "0" : form.durationMinutes);
    const durationMinutes = hours === null || mins === null || mins > 59 ? null : hours * 60 + mins;
    if (durationMinutes === null) errors.durationMinutes = "Enter whole hours and minutes (0–59).";
    else if (durationMinutes < LIMITS.durationMin || durationMinutes > LIMITS.durationMax) {
        errors.durationMinutes = "Duration must be between 15 minutes and 8 hours.";
    }

    const capacity = wholeNumber(form.capacity);
    if (capacity === null || capacity < LIMITS.capacityMin || capacity > LIMITS.capacityMax) {
        errors.capacity = `Capacity must be ${LIMITS.capacityMin}–${LIMITS.capacityMax}, including you.`;
    }

    const pickupInstructions = normalizeMultiline(form.pickupInstructions);
    if (pickupInstructions.length < LIMITS.pickupMin || pickupInstructions.length > LIMITS.pickupMax) {
        errors.pickupInstructions = `Pickup instructions must be ${LIMITS.pickupMin}–${LIMITS.pickupMax} characters.`;
    } else if (UNSAFE_MULTILINE_TEXT.test(pickupInstructions)) {
        errors.pickupInstructions = "Pickup instructions contain invisible or control characters.";
    }

    const notes = normalizeMultiline(form.notes);
    if (notes.length > LIMITS.notesMax) errors.notes = `Notes must be at most ${LIMITS.notesMax} characters.`;
    else if (UNSAFE_MULTILINE_TEXT.test(notes)) errors.notes = "Notes contain invisible or control characters.";

    let estimatedFare;
    if (String(form.estimatedFare ?? "").trim() !== "") {
        estimatedFare = wholeNumber(form.estimatedFare);
        if (estimatedFare === null || estimatedFare < LIMITS.fareMin || estimatedFare > LIMITS.fareMax) {
            errors.estimatedFare = `Estimated fare must be a whole number of rupees, ${LIMITS.fareMin}–${LIMITS.fareMax}.`;
        }
    }

    if (hasErrors(errors)) return { ok: false, errors };

    const body = {
        origin: o.apiValue,
        destination: d.apiValue,
        departureTime,
        durationMinutes,
        capacity,
        pickupInstructions
    };
    if (notes) body.notes = notes;
    if (estimatedFare !== undefined) body.estimatedFare = estimatedFare;
    return { ok: true, errors, body };
}

/** Non-blocking warnings for public text that looks like contact details. */
export function contactWarnings(form) {
    const warnings = [];
    if (looksLikeContactInfo(form.notes)) {
        warnings.push("Your public notes look like they contain contact details. Everyone can see notes; members see contact details privately.");
    }
    for (const field of ["origin", "destination"]) {
        const choice = form[field];
        if (choice?.id === OTHER_LOCATION_ID && looksLikeContactInfo(choice.custom)) {
            warnings.push(`The custom ${field} looks like it contains contact details. Location names are public.`);
        }
    }
    return warnings;
}

// ---------- withdrawal ----------

export function validateReason(raw) {
    const reason = normalizeMultiline(raw);
    if (!reason) return { ok: false, error: "Please give a reason for withdrawing." };
    if (reason.length > LIMITS.reasonMax) return { ok: false, error: `Reason must be at most ${LIMITS.reasonMax} characters.` };
    if (UNSAFE_MULTILINE_TEXT.test(reason)) return { ok: false, error: "Reason contains invisible or control characters." };
    return { ok: true, reason };
}
