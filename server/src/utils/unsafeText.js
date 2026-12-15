// Characters that are invisible or change how surrounding text is displayed:
// C0 controls (incl. newline, tab, NUL), DEL, C1 controls, and Unicode
// bidirectional marks/overrides/isolates (e.g. U+202E, which can make
// "abc‮txt.exe" display as "abcexe.txt").
const UNSAFE_TEXT_PATTERN = /[\u0000-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/;

// Same, but allows line breaks (\n) for multi-line fields such as notes.
const UNSAFE_MULTILINE_TEXT_PATTERN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/;

const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * Heuristic: does this text look like it contains an email address or a
 * phone number (10+ digits, ignoring spaces, dashes, dots, brackets and +)?
 * Used only for non-blocking warnings, never to reject input.
 */
function looksLikeContactInfo(text) {
    if (typeof text !== "string") return false;
    if (EMAIL_LIKE.test(text)) return true;
    return /\d{10,}/.test(text.replace(/[\s\-().+]/g, ""));
}

module.exports = { UNSAFE_TEXT_PATTERN, UNSAFE_MULTILINE_TEXT_PATTERN, looksLikeContactInfo };
