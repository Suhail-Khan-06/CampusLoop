import { cloneElement, isValidElement } from "react";

/**
 * Label + control + hint + error, wired up for screen readers. The single
 * child control receives id, aria-invalid and aria-describedby.
 */
export function FormField({ id, label, optional, hint, error, children }) {
    const hintId = hint ? `${id}-hint` : undefined;
    const errorId = error ? `${id}-error` : undefined;
    const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
    const control = isValidElement(children)
        ? cloneElement(children, { id, "aria-invalid": error ? "true" : undefined, "aria-describedby": describedBy })
        : children;

    return (
        <div className="form-field">
            <label className="label" htmlFor={id}>
                {label}
                {optional && <span className="optional"> (optional)</span>}
            </label>
            {control}
            {hint && (
                <span className="hint" id={hintId}>
                    {hint}
                </span>
            )}
            {error && (
                <span className="field-error" id={errorId}>
                    {error}
                </span>
            )}
        </div>
    );
}
