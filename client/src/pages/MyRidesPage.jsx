import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { RideCard } from "../components/RideBits.jsx";
import { EmptyState, ErrorState, LoadingState, Notice } from "../components/States.jsx";
import { isAbortError } from "../lib/api.js";
import { me } from "../lib/endpoints.js";

const VIEWS = [
    { id: "upcoming", label: "Upcoming" },
    { id: "past", label: "Past" }
];

export default function MyRidesPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const view = searchParams.get("view") === "past" ? "past" : "upcoming";
    const [state, setState] = useState({ status: "loading" });
    const [reload, setReload] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        setState({ status: "loading" });
        me.rides(view, controller.signal)
            .then((data) => setState({ status: "ready", data }))
            .catch((error) => {
                if (!isAbortError(error)) setState({ status: "error", error });
            });
        return () => controller.abort();
    }, [view, reload]);

    return (
        <>
            <div className="page-header">
                <h1>My Rides</h1>
                <p>Rides you are currently a member of. Times are in IST.</p>
            </div>

            <div className="tabs" role="tablist" aria-label="Ride timeframe">
                {VIEWS.map((v) => (
                    <button
                        key={v.id}
                        type="button"
                        role="tab"
                        className="tab"
                        aria-selected={view === v.id}
                        onClick={() => setSearchParams(v.id === "upcoming" ? {} : { view: v.id })}
                    >
                        {v.label}
                    </button>
                ))}
            </div>

            <Notice tone="info">
                Only rides you currently belong to are listed. Rides you withdrew from and cancelled rides are not included in history yet.
                {view === "past" && " Past means the scheduled departure time has passed; it does not confirm the trip took place."}
            </Notice>

            <section className="section" aria-live="polite">
                {state.status === "loading" && <LoadingState label="Loading your rides…" />}
                {state.status === "error" && <ErrorState error={state.error} onRetry={() => setReload((n) => n + 1)} title="Could not load your rides" />}
                {state.status === "ready" &&
                    (state.data.rides.length === 0 ? (
                        <EmptyState
                            title={view === "upcoming" ? "No upcoming rides" : "No past rides"}
                            action={
                                view === "upcoming" && (
                                    <div className="btn-row" style={{ justifyContent: "center" }}>
                                        <Link to="/" className="btn btn-primary">
                                            Explore rides
                                        </Link>
                                        <Link to="/offer" className="btn">
                                            Offer a ride
                                        </Link>
                                    </div>
                                )
                            }
                        >
                            {view === "upcoming" ? "Join a ride or offer one, and it will appear here." : "Rides you belonged to will appear here after their departure time."}
                        </EmptyState>
                    ) : (
                        <ul className="ride-list">
                            {state.data.rides.map((ride) => (
                                <li key={ride.id}>
                                    <RideCard ride={ride} showRole />
                                </li>
                            ))}
                        </ul>
                    ))}
            </section>
        </>
    );
}
