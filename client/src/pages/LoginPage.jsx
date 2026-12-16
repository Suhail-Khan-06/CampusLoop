import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext.jsx";
import { FormField } from "../components/FormField.jsx";
import { Notice } from "../components/States.jsx";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { isAbortError } from "../lib/api.js";
import { auth } from "../lib/endpoints.js";
import { validateLogin } from "../lib/validation.js";
import { INSTITUTIONAL_DOMAIN } from "../lib/verification.js";

/** Shown only when the server reports local demo mode (never on a normal server). */
function DemoSignIn({ accounts, disabled, onChoose }) {
    return (
        <div className="card" style={{ marginTop: "1rem" }}>
            <h2 className="card-title">Local demo accounts</h2>
            <Notice tone="warning">
                This server is running in local demo mode with fictional accounts and a temporary database. Nothing here is
                real or saved.
            </Notice>
            <div className="btn-row" style={{ marginTop: "0.75rem" }}>
                {accounts.map((account) => (
                    <button key={account.id} type="button" className="btn btn-sm" disabled={disabled} onClick={() => onChoose(account.id)}>
                        Sign in as {account.displayName}
                    </button>
                ))}
            </div>
        </div>
    );
}

export default function LoginPage() {
    const { login, demoLogin, notice, restoreError } = useAuth();
    const location = useLocation();
    const [form, setForm] = useState({ email: "", password: "" });
    const [fieldErrors, setFieldErrors] = useState({});
    const [error, setError] = useState(null);
    const [busy, run] = useSubmitGuard();
    const [demoAccounts, setDemoAccounts] = useState([]);

    useEffect(() => {
        const controller = new AbortController();
        auth.options(controller.signal)
            .then((options) => {
                if (options?.demoMode === true && Array.isArray(options.demoAccounts)) setDemoAccounts(options.demoAccounts);
            })
            .catch(() => {}); // Optional: the login form works without it.
        return () => controller.abort();
    }, []);

    async function handleDemo(accountId) {
        setError(null);
        setFieldErrors({});
        try {
            await run(() => demoLogin(accountId));
        } catch (err) {
            if (isAbortError(err)) return;
            setError(err.message);
        }
    }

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
                    <FormField id="login-email" label="Email" hint={`Your @${INSTITUTIONAL_DOMAIN} address.`} error={fieldErrors.email}>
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
            {demoAccounts.length > 0 && <DemoSignIn accounts={demoAccounts} disabled={busy} onChoose={handleDemo} />}
        </div>
    );
}
