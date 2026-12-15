import { useCallback, useEffect, useState } from "react";
import { fetchHealth } from "../api/health.js";

function StatusRow({ label, value, good }) {
    return (
        <div className="status-row">
            <span className="status-label">{label}</span>
            <span className={`badge ${good ? "badge-ok" : "badge-bad"}`}>{value}</span>
        </div>
    );
}

export default function HealthStatus() {
    const [state, setState] = useState({ status: "loading", data: null, error: null });

    const load = useCallback((signal) => {
        setState({ status: "loading", data: null, error: null });
        fetchHealth({ signal })
            .then((data) => setState({ status: "success", data, error: null }))
            .catch((error) => {
                if (error.name === "AbortError") return;
                setState({ status: "error", data: null, error: error.message });
            });
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        load(controller.signal);
        return () => controller.abort();
    }, [load]);

    return (
        <section className="card" aria-live="polite">
            <h2 className="card-title">System status</h2>

            {state.status === "loading" && <p className="muted">Checking backend…</p>}

            {state.status === "success" && (
                <>
                    <StatusRow label="API" value={state.data.status} good={state.data.status === "ok"} />
                    <StatusRow
                        label="Database"
                        value={state.data.database}
                        good={state.data.database === "connected"}
                    />
                </>
            )}

            {state.status === "error" && <p className="error-text">{state.error}</p>}

            <button
                type="button"
                className="button"
                onClick={() => load()}
                disabled={state.status === "loading"}
            >
                Check again
            </button>
        </section>
    );
}
