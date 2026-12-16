import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext.jsx";
import { FormField } from "../components/FormField.jsx";
import { Notice } from "../components/States.jsx";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { isAbortError } from "../lib/api.js";
import { LIMITS, validateRegistration } from "../lib/validation.js";

export default function RegisterPage() {
    const { register } = useAuth();
    const location = useLocation();
    const [form, setForm] = useState({ displayName: "", email: "", password: "", contact: "" });
    const [fieldErrors, setFieldErrors] = useState({});
    const [error, setError] = useState(null);
    const [busy, run] = useSubmitGuard();

    const update = (field) => (event) => setForm((f) => ({ ...f, [field]: event.target.value }));

    async function handleSubmit(event) {
        event.preventDefault();
        const check = validateRegistration(form);
        setFieldErrors(check.errors);
        setError(null);
        if (!check.ok) return;
        try {
            await run(() => register(check.value));
        } catch (err) {
            if (isAbortError(err)) return;
            setFieldErrors(err.code === "EMAIL_TAKEN" ? { email: err.message } : (err.fields ?? {}));
            setError(err.code === "EMAIL_TAKEN" ? null : err.message);
        }
    }

    return (
        <div className="auth-card">
            <div className="auth-brand">
                <span className="brand">CampusLoop</span>
                <p className="muted">Coordinate shared trips with other students.</p>
            </div>
            <div className="card">
                <h1 className="card-title">Create an account</h1>
                <Notice tone="info">
                    CampusLoop is for coordinating shared travel between students. Institutional identity verification is not
                    implemented yet, so use your judgement when meeting co-travellers.
                </Notice>
                {error && <Notice tone="error">{error}</Notice>}
                <form onSubmit={handleSubmit} noValidate style={{ marginTop: "1rem" }}>
                    <FormField id="reg-name" label="Display name" hint="Shown to other students." error={fieldErrors.displayName}>
                        <input className="input" autoComplete="nickname" maxLength={LIMITS.displayNameMax} value={form.displayName} onChange={update("displayName")} />
                    </FormField>
                    <FormField id="reg-email" label="Email" hint="Used to sign in. Never shown to other students." error={fieldErrors.email}>
                        <input className="input" type="email" autoComplete="email" value={form.email} onChange={update("email")} />
                    </FormField>
                    <FormField id="reg-password" label="Password" hint="At least 8 characters." error={fieldErrors.password}>
                        <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={update("password")} />
                    </FormField>
                    <FormField
                        id="reg-contact"
                        label="Contact details"
                        optional
                        hint="For example a phone number. Only members of rides you join can see it."
                        error={fieldErrors.contact}
                    >
                        <input className="input" maxLength={LIMITS.contactMax} value={form.contact} onChange={update("contact")} />
                    </FormField>
                    <div className="form-actions">
                        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
                            {busy ? "Creating account…" : "Create account"}
                        </button>
                    </div>
                </form>
                <p className="auth-switch">
                    Already have an account? <Link to="/login" state={location.state}>Sign in</Link>
                </p>
            </div>
        </div>
    );
}
