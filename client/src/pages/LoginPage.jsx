import { useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext.jsx";
import { FormField } from "../components/FormField.jsx";
import { Notice } from "../components/States.jsx";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { isAbortError } from "../lib/api.js";
import { validateLogin } from "../lib/validation.js";

export default function LoginPage() {
    const { login, notice, restoreError } = useAuth();
    const location = useLocation();
    const [form, setForm] = useState({ email: "", password: "" });
    const [fieldErrors, setFieldErrors] = useState({});
    const [error, setError] = useState(null);
    const [busy, run] = useSubmitGuard();

    const update = (field) => (event) => setForm((f) => ({ ...f, [field]: event.target.value }));

    async function handleSubmit(event) {
        event.preventDefault();
        const check = validateLogin(form);
        setFieldErrors(check.errors);
        setError(null);
        if (!check.ok) return;
        try {
            await run(() => login(check.value));
            // On success the session changes and GuestOnly redirects.
        } catch (err) {
            if (isAbortError(err)) return;
            // Inputs are kept; only the password is cleared after wrong credentials.
            if (err.code === "INVALID_CREDENTIALS") setForm((f) => ({ ...f, password: "" }));
            setFieldErrors(err.fields ?? {});
            setError(err.message);
        }
    }

    return (
        <div className="auth-card">
            <div className="auth-brand">
                <span className="brand">CampusLoop</span>
                <p className="muted">Find co-travellers to and from IIIT Kottayam.</p>
            </div>
            <div className="card">
                <h1 className="card-title">Sign in</h1>
                {notice && <Notice tone="warning">{notice}</Notice>}
                {restoreError && <Notice tone="error">{restoreError}</Notice>}
                {location.state?.registered && <Notice tone="success">Account created. Please sign in.</Notice>}
                {error && <Notice tone="error">{error}</Notice>}
                <form onSubmit={handleSubmit} noValidate style={{ marginTop: "1rem" }}>
                    <FormField id="login-email" label="Email" error={fieldErrors.email}>
                        <input className="input" type="email" autoComplete="email" value={form.email} onChange={update("email")} />
                    </FormField>
                    <FormField id="login-password" label="Password" error={fieldErrors.password}>
                        <input
                            className="input"
                            type="password"
                            autoComplete="current-password"
                            value={form.password}
                            onChange={update("password")}
                        />
                    </FormField>
                    <div className="form-actions">
                        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
                            {busy ? "Signing in…" : "Sign in"}
                        </button>
                    </div>
                </form>
                <p className="auth-switch">
                    New to CampusLoop? <Link to="/register" state={location.state}>Create an account</Link>
                </p>
            </div>
        </div>
    );
}
