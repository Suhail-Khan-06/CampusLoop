import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext.jsx";
import { FormField } from "../components/FormField.jsx";
import { Notice } from "../components/States.jsx";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { auth } from "../lib/endpoints.js";
import { isAbortError } from "../lib/api.js";
import { LIMITS } from "../lib/validation.js";
import {
    INSTITUTIONAL_DOMAIN,
    OTP_LENGTH,
    formatCountdown,
    localDeadline,
    registrationErrorStep,
    secondsUntil,
    validateInstitutionalEmail,
    validateOtp,
    validateRegistrationDetails
} from "../lib/verification.js";

const STEPS = ["email", "code", "details"];
const STEP_TITLES = { email: "Verify your email", code: "Enter the code", details: "Finish your account" };

// Re-renders once a second while countdowns are visible.
function useNow(active) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!active) return undefined;
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [active]);
    return now;
}

const EMPTY_DETAILS = { displayName: "", password: "", contact: "" };

/**
 * Registration in three steps: institutional email → one-time code → account
 * details. The registration proof from step 2 lives only in this component's
 * state (memory): it is never put in a URL, localStorage, sessionStorage or a
 * cookie, and it is dropped when the user starts over or leaves the page.
 */
export default function RegisterPage() {
    const { register } = useAuth();
    const location = useLocation();
    const [step, setStep] = useState("email");
    const [emailInput, setEmailInput] = useState("");
    const [email, setEmail] = useState(""); // the normalised address codes were sent to
    // Deadlines are ms timestamps on this device's clock, built from durations
    // the server measured, so a wrong device clock does not break the countdowns.
    // The server alone decides whether a code or proof has expired.
    const [challenge, setChallenge] = useState(null); // { expiresAt, resendAvailableAt }
    const [code, setCode] = useState("");
    const [proof, setProof] = useState(null); // { token, expiresAt } — memory only
    const [details, setDetails] = useState(EMPTY_DETAILS);
    const [fieldErrors, setFieldErrors] = useState({});
    const [error, setError] = useState(null);
    const [info, setInfo] = useState(null);
    const [busy, run] = useSubmitGuard();
    const now = useNow(step !== "email");

    const resendIn = secondsUntil(challenge?.resendAvailableAt, now);
    const codeExpiresIn = challenge?.expiresAt ? secondsUntil(challenge.expiresAt, now) : null;
    const proofExpiresIn = proof ? secondsUntil(proof.expiresAt, now) : null;
    const proofMayHaveExpired = proof !== null && proofExpiresIn === 0;

    function clearMessages() {
        setFieldErrors({});
        setError(null);
        setInfo(null);
    }

    /** Back to step 1, discarding the code, the proof and the password. */
    function startOver(message = null) {
        setStep("email");
        setChallenge(null);
        setCode("");
        setProof(null);
        setDetails((d) => ({ ...d, password: "" }));
        setFieldErrors({});
        setInfo(null);
        setError(message);
    }

    function applyError(err, { onEmailStep = false } = {}) {
        if (err.code === "VALIDATION_ERROR") {
            const fields = err.fields ?? {};
            if (fields.registrationProof) {
                startOver(registrationErrorStep({ code: "REGISTRATION_PROOF_INVALID" }).message);
                return;
            }
            if (fields.email && !onEmailStep) {
                // The email field is only shown on step 1.
                setEmailInput(email);
                startOver();
                setFieldErrors({ email: fields.email });
                return;
            }
            setFieldErrors(fields);
            setError(err.message);
            return;
        }
        const outcome = registrationErrorStep(err);
        if (outcome.step === "email" && !onEmailStep) {
            startOver(outcome.message);
            return;
        }
        if (outcome.clearProof) setProof(null);
        if (outcome.step === "code") {
            setStep("code");
            // A code that can no longer be used is cleared so it is not resubmitted.
            if (err.code !== "OTP_INVALID" || err.details?.attemptsRemaining === 0) setCode("");
        }
        if (outcome.retryAfterSeconds) {
            const resendAvailableAt = localDeadline(outcome.retryAfterSeconds);
            setChallenge((c) => ({ expiresAt: c?.expiresAt ?? null, resendAvailableAt }));
        }
        setError(outcome.message);
    }

    async function sendCode(address) {
        clearMessages();
        try {
            const guarded = await run(() => auth.requestRegisterCode(address));
            if (guarded?.skipped) return;
            const result = guarded.value;
            setEmail(address);
            const receivedAt = Date.now();
            setChallenge({
                expiresAt: localDeadline(result.expiresInSeconds, result.expiresAt, receivedAt),
                resendAvailableAt: localDeadline(result.resendAvailableInSeconds, result.resendAvailableAt, receivedAt)
            });
            setCode("");
            setProof(null);
            setStep("code");
            setInfo(`If ${address} can be registered, a ${OTP_LENGTH}-digit code is on its way. Check your inbox (and spam folder).`);
        } catch (err) {
            if (isAbortError(err)) return;
            if (step === "email" && registrationErrorStep(err).codeMayBePending) {
                // A code was sent to this address moments ago: let the user enter it.
                setEmail(address);
                setStep("code");
                applyError(err);
                return;
            }
            applyError(err, { onEmailStep: step === "email" });
        }
    }

    function handleEmailSubmit(event) {
        event.preventDefault();
        const check = validateInstitutionalEmail(emailInput);
        clearMessages();
        if (!check.ok) {
            setFieldErrors({ email: check.error });
            return;
        }
        setEmailInput(check.email);
        sendCode(check.email);
    }

    async function handleCodeSubmit(event) {
        event.preventDefault();
        const check = validateOtp(code);
        clearMessages();
        if (!check.ok) {
            setFieldErrors({ code: check.error });
            return;
        }
        try {
            const guarded = await run(() => auth.verifyRegisterCode(email, check.code));
            if (guarded?.skipped) return;
            const result = guarded.value;
            setProof({ token: result.registrationProof, expiresAt: localDeadline(result.proofExpiresInSeconds, result.proofExpiresAt) });
            setCode("");
            setStep("details");
            setInfo(`${email} is verified. Finish creating your account.`);
        } catch (err) {
            if (isAbortError(err)) return;
            applyError(err);
        }
    }

    async function handleDetailsSubmit(event) {
        event.preventDefault();
        clearMessages();
        // Even if the local countdown has reached zero, the server decides; if the
        // proof really expired it answers REGISTRATION_PROOF_INVALID and we start over.
        if (!proof) {
            startOver(registrationErrorStep({ code: "REGISTRATION_PROOF_INVALID" }).message);
            return;
        }
        const check = validateRegistrationDetails(details);
        if (!check.ok) {
            setFieldErrors(check.errors);
            return;
        }
        try {
            await run(() => register({ email, registrationProof: proof.token, ...check.value }));
            // On success the session starts and GuestOnly redirects; the proof goes with this page.
        } catch (err) {
            if (isAbortError(err)) return;
            applyError(err);
        }
    }

    const updateDetails = (field) => (event) => setDetails((d) => ({ ...d, [field]: event.target.value }));
    const stepNumber = STEPS.indexOf(step) + 1;

    return (
        <div className="auth-card">
            <div className="auth-brand">
                <span className="brand">CampusLoop</span>
                <p className="muted">Coordinate shared trips with other students.</p>
            </div>
            <div className="card">
                <h1 className="card-title">Create an account</h1>
                <p className="muted small" aria-live="polite">
                    Step {stepNumber} of {STEPS.length}: {STEP_TITLES[step]}
                </p>
                {error && <Notice tone="error">{error}</Notice>}
                {info && !error && <Notice tone="info">{info}</Notice>}

                {step === "email" && (
                    <form onSubmit={handleEmailSubmit} noValidate style={{ marginTop: "1rem" }}>
                        <p className="muted small">
                            CampusLoop is only for IIIT Kottayam students. We will email a {OTP_LENGTH}-digit code to your
                            institutional address to confirm it is yours.
                        </p>
                        <FormField
                            id="reg-email"
                            label="Institutional email"
                            hint={`Must end in @${INSTITUTIONAL_DOMAIN}. Used to sign in; never shown to other students.`}
                            error={fieldErrors.email}
                        >
                            <input
                                className="input"
                                type="email"
                                autoComplete="email"
                                maxLength={LIMITS.emailMax}
                                value={emailInput}
                                onChange={(event) => setEmailInput(event.target.value)}
                                disabled={busy}
                            />
                        </FormField>
                        <div className="form-actions">
                            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
                                {busy ? "Sending code…" : "Send verification code"}
                            </button>
                        </div>
                    </form>
                )}

                {step === "code" && (
                    <form onSubmit={handleCodeSubmit} noValidate style={{ marginTop: "1rem" }}>
                        <p className="muted small">
                            Code sent to <strong>{email}</strong>.
                            {codeExpiresIn !== null &&
                                (codeExpiresIn > 0
                                    ? ` It expires in ${formatCountdown(codeExpiresIn)}.`
                                    : " This code has expired; request a new one.")}
                        </p>
                        <FormField id="reg-code" label="Verification code" hint={`The ${OTP_LENGTH} digits from the email.`} error={fieldErrors.code}>
                            <input
                                className="input"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={OTP_LENGTH + 2}
                                value={code}
                                onChange={(event) => setCode(event.target.value)}
                                disabled={busy}
                            />
                        </FormField>
                        <div className="form-actions">
                            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
                                {busy ? "Checking…" : "Verify code"}
                            </button>
                        </div>
                        <div className="btn-row" style={{ marginTop: "0.75rem" }}>
                            <button type="button" className="btn btn-sm" disabled={busy || resendIn > 0} onClick={() => sendCode(email)}>
                                {resendIn > 0 ? `Resend code in ${formatCountdown(resendIn)}` : "Resend code"}
                            </button>
                            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => startOver()}>
                                Use a different email
                            </button>
                        </div>
                    </form>
                )}

                {step === "details" && (
                    <form onSubmit={handleDetailsSubmit} noValidate style={{ marginTop: "1rem" }}>
                        <p className="muted small">
                            Signing up as <strong>{email}</strong>.
                            {proofExpiresIn !== null &&
                                (proofMayHaveExpired
                                    ? " Your verification may have expired. If creating the account fails, verify your email again."
                                    : ` Finish within ${formatCountdown(proofExpiresIn)}.`)}
                        </p>
                        <FormField id="reg-name" label="Display name" hint="Shown to other students." error={fieldErrors.displayName}>
                            <input
                                className="input"
                                autoComplete="nickname"
                                maxLength={LIMITS.displayNameMax}
                                value={details.displayName}
                                onChange={updateDetails("displayName")}
                                disabled={busy}
                            />
                        </FormField>
                        <FormField id="reg-password" label="Password" hint="At least 8 characters." error={fieldErrors.password}>
                            <input
                                className="input"
                                type="password"
                                autoComplete="new-password"
                                value={details.password}
                                onChange={updateDetails("password")}
                                disabled={busy}
                            />
                        </FormField>
                        <FormField
                            id="reg-contact"
                            label="Contact details"
                            optional
                            hint="For example a phone number. Only members of rides you join can see it."
                            error={fieldErrors.contact}
                        >
                            <input
                                className="input"
                                maxLength={LIMITS.contactMax}
                                value={details.contact}
                                onChange={updateDetails("contact")}
                                disabled={busy}
                            />
                        </FormField>
                        <div className="form-actions">
                            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
                                {busy ? "Creating account…" : "Create account"}
                            </button>
                        </div>
                        <div className="btn-row" style={{ marginTop: "0.75rem" }}>
                            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => startOver()}>
                                Start over with a different email
                            </button>
                        </div>
                    </form>
                )}

                <p className="auth-switch">
                    Already have an account? <Link to="/login" state={location.state}>Sign in</Link>
                </p>
            </div>
        </div>
    );
}
