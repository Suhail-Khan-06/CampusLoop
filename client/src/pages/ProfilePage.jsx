import { useState } from "react";
import { useAuth } from "../auth/AuthContext.jsx";
import { FormField } from "../components/FormField.jsx";
import { Notice } from "../components/States.jsx";
import { useSubmitGuard } from "../hooks/useSubmitGuard.js";
import { isAbortError } from "../lib/api.js";
import { users } from "../lib/endpoints.js";
import { LIMITS, validateProfile } from "../lib/validation.js";

export default function ProfilePage() {
    const { user, updateUser } = useAuth();
    const [form, setForm] = useState({ displayName: user.displayName, contact: user.contact ?? "" });
    const [fieldErrors, setFieldErrors] = useState({});
    const [error, setError] = useState(null);
    const [saved, setSaved] = useState(false);
    const [busy, run] = useSubmitGuard();

    const update = (field) => (event) => {
        setSaved(false);
        setForm((f) => ({ ...f, [field]: event.target.value }));
    };

    async function save(changes) {
        setError(null);
        setSaved(false);
        try {
            const result = await run(() => users.updateMe(changes));
            if (result.skipped) return;
            const updated = result.value.user;
            updateUser(updated);
            setForm({ displayName: updated.displayName, contact: updated.contact ?? "" });
            setFieldErrors({});
            setSaved(true);
        } catch (err) {
            if (isAbortError(err)) return;
            setFieldErrors(err.fields ?? {}); // inputs are kept for correction
            setError(err.message);
        }
    }

    function handleSubmit(event) {
        event.preventDefault();
        const check = validateProfile(form);
        setFieldErrors(check.errors);
        if (check.ok) save(check.value);
    }

    function removeContact() {
        setForm((f) => ({ ...f, contact: "" }));
        save({ contact: null });
    }

    return (
        <div className="page-narrow">
            <div className="page-header">
                <h1>Profile</h1>
                <p>Your display name is public. Your contact details are shown only to members of rides you belong to.</p>
            </div>
            <div className="card">
                {saved && <Notice tone="success">Profile saved.</Notice>}
                {error && <Notice tone="error">{error}</Notice>}
                <form onSubmit={handleSubmit} noValidate style={{ marginTop: saved || error ? "1rem" : 0 }}>
                    <FormField id="profile-email" label="Email" hint="Your email cannot be changed and is never shown to other students.">
                        <input className="input" type="email" value={user.email} readOnly disabled />
                    </FormField>
                    <FormField id="profile-name" label="Display name" error={fieldErrors.displayName}>
                        <input className="input" maxLength={LIMITS.displayNameMax} value={form.displayName} onChange={update("displayName")} />
                    </FormField>
                    <FormField id="profile-contact" label="Contact details" optional hint="Leave empty to remove it." error={fieldErrors.contact}>
                        <input className="input" maxLength={LIMITS.contactMax} value={form.contact} onChange={update("contact")} />
                    </FormField>
                    <div className="form-actions btn-row">
                        <button type="submit" className="btn btn-primary" disabled={busy}>
                            {busy ? "Saving…" : "Save changes"}
                        </button>
                        {user.contact && (
                            <button type="button" className="btn" onClick={removeContact} disabled={busy}>
                                Remove contact details
                            </button>
                        )}
                    </div>
                </form>
            </div>
        </div>
    );
}
