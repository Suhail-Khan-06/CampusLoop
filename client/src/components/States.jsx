/** Loading, empty and error states used across pages. */

export function LoadingState({ label = "Loading…" }) {
    return (
        <div className="state" role="status" aria-live="polite">
            <div className="spinner" aria-hidden="true" />
            <p>{label}</p>
        </div>
    );
}

export function EmptyState({ title, children, action }) {
    return (
        <div className="state card">
            <p className="state-title">{title}</p>
            {children && <p>{children}</p>}
            {action}
        </div>
    );
}

export function Notice({ tone = "info", title, children, role }) {
    return (
        <div className={`notice notice-${tone}`} role={role ?? (tone === "error" ? "alert" : "status")}>
            {title && <span className="notice-title">{title}</span>}
            {children}
        </div>
    );
}

/** Banner for an ApiError (or any error with a message); offers a retry when given. */
export function ErrorState({ error, onRetry, title = "Something went wrong" }) {
    return (
        <Notice tone="error" title={title}>
            <p style={{ margin: 0 }}>{error?.message ?? "Please try again."}</p>
            {onRetry && (
                <button type="button" className="btn btn-sm" style={{ marginTop: "0.75rem" }} onClick={onRetry}>
                    Try again
                </button>
            )}
        </Notice>
    );
}
