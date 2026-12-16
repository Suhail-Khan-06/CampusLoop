import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { FormField } from "../components/FormField.jsx";
import { LocationField, choiceFromApiValue } from "../components/LocationField.jsx";
import { RideCard } from "../components/RideBits.jsx";
import { EmptyState, ErrorState, LoadingState, Notice } from "../components/States.jsx";
import { useLocations } from "../hooks/useLocations.js";
import { isAbortError } from "../lib/api.js";
import { exploreRequestKey, exploreView } from "../lib/explore.js";
import { rides as ridesApi } from "../lib/endpoints.js";
import { dateToIstLocal, formatIst } from "../lib/time.js";
import { DEFAULT_FLEXIBILITY, FLEXIBILITY_OPTIONS, validateSearch } from "../lib/validation.js";

const SEARCH_KEYS = ["origin", "destination", "preferredTime", "flexibility"];

function formFromQuery(query, locations, campusId) {
    const preferred = query.get("preferredTime") ?? "";
    return {
        origin: query.has("origin") ? choiceFromApiValue(query.get("origin"), locations) : { id: campusId, custom: "" },
        destination: choiceFromApiValue(query.get("destination"), locations),
        preferredLocal: /\+05:30$/.test(preferred) ? preferred.slice(0, 16) : preferred ? dateToIstLocal(preferred) : "",
        flexibility: query.get("flexibility") ?? String(DEFAULT_FLEXIBILITY)
    };
}

function SearchForm({ locations, campusId, guidance, query, onSearch, onClear, searching }) {
    const [form, setForm] = useState(() => formFromQuery(query, locations, campusId));
    const [errors, setErrors] = useState({});

    const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value }));

    function handleSubmit(event) {
        event.preventDefault();
        const result = validateSearch(form, { locations, campusId });
        setErrors(result.errors);
        if (result.ok) onSearch(result.params);
    }

    function handleClear() {
        setErrors({});
        setForm(formFromQuery(new URLSearchParams(), locations, campusId));
        onClear();
    }

    return (
        <form className="card" onSubmit={handleSubmit} noValidate aria-label="Search rides">
            <h2 className="card-title">Search for a ride</h2>
            <div className="form-row">
                <LocationField
                    id="search-origin"
                    label="From"
                    value={form.origin}
                    onChange={set("origin")}
                    error={errors.origin}
                    locations={locations}
                    guidance={guidance}
                />
                <LocationField
                    id="search-destination"
                    label="To"
                    value={form.destination}
                    onChange={set("destination")}
                    error={errors.destination}
                    locations={locations}
                    guidance={guidance}
                />
            </div>
            <div className="form-row">
                <FormField id="search-time" label="Preferred departure (IST)" error={errors.preferredTime}>
                    <input
                        className="input"
                        type="datetime-local"
                        value={form.preferredLocal}
                        onChange={(event) => set("preferredLocal")(event.target.value)}
                    />
                </FormField>
                <FormField id="search-flex" label="Flexibility" hint="How far either side of your preferred time you can leave." error={errors.flexibility}>
                    <select className="select" value={form.flexibility} onChange={(event) => set("flexibility")(event.target.value)}>
                        {FLEXIBILITY_OPTIONS.map((minutes) => (
                            <option key={minutes} value={String(minutes)}>
                                ± {minutes < 60 ? `${minutes} minutes` : `${minutes / 60} hour${minutes > 60 ? "s" : ""}`}
                            </option>
                        ))}
                    </select>
                </FormField>
            </div>
            <div className="form-actions btn-row">
                <button type="submit" className="btn btn-primary">
                    Search
                </button>
                {searching && (
                    <button type="button" className="btn" onClick={handleClear}>
                        Clear search
                    </button>
                )}
            </div>
        </form>
    );
}

function Results({ view, searching, onRetry }) {
    if (view.kind === "loading") return <LoadingState label={searching ? "Searching rides…" : "Loading upcoming rides…"} />;
    if (view.kind === "error" || view.kind === "invalid") {
        return <ErrorState error={view.error} onRetry={onRetry} title={searching ? "Search failed" : "Could not load rides"} />;
    }

    const heading = searching ? "Matching rides" : "Upcoming rides (next 7 days)";
    const description = searching
        ? `Available rides on this route departing between ${formatIst(view.windowStart)} and ${formatIst(view.windowEnd)}, closest to your preferred time first.`
        : `Active rides departing before ${formatIst(view.windowEnd)}, soonest first. Full rides are shown too.`;

    return (
        <section className="section" aria-live="polite">
            <h2>{heading}</h2>
            <p className="muted small">{description}</p>
            {view.rides.length === 0 ? (
                <EmptyState
                    title={searching ? "No matching rides" : "No upcoming rides yet"}
                    action={
                        <Link to="/offer" className="btn btn-primary">
                            Offer a ride
                        </Link>
                    }
                >
                    {searching
                        ? "Try a wider flexibility or a different time, or offer this ride yourself."
                        : "Nobody has offered a ride in the next 7 days. You can be the first."}
                </EmptyState>
            ) : (
                <ul className="ride-list">
                    {view.rides.map((ride) => (
                        <li key={ride.id}>
                            <RideCard ride={ride} />
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

export default function ExplorePage() {
    const locs = useLocations();
    const [searchParams, setSearchParams] = useSearchParams();
    const [reload, setReload] = useState(0);
    // Each stored result remembers which request produced it (see lib/explore.js).
    const [results, setResults] = useState({ key: null, status: "loading" });

    // Only the known search keys are forwarded to the API.
    const queryString = useMemo(() => {
        const query = new URLSearchParams();
        for (const key of SEARCH_KEYS) if (searchParams.has(key)) query.set(key, searchParams.get(key));
        return query.toString();
    }, [searchParams]);
    const searching = queryString !== "";
    const requestKey = exploreRequestKey(queryString);
    const view = exploreView(results, requestKey);

    useEffect(() => {
        const controller = new AbortController();
        setResults({ key: requestKey, status: "loading" });
        const request = searching ? ridesApi.search(new URLSearchParams(queryString), controller.signal) : ridesApi.browse(controller.signal);
        request
            .then((data) => setResults({ key: requestKey, status: "ready", data }))
            .catch((error) => {
                if (!isAbortError(error)) setResults({ key: requestKey, status: "error", error });
            });
        return () => controller.abort();
    }, [queryString, searching, requestKey, reload]);

    return (
        <>
            <div className="page-header">
                <h1>Explore rides</h1>
                <p>Find students travelling between IIIT Kottayam and nearby places. All times are in IST.</p>
            </div>

            {locs.status === "loading" && <LoadingState label="Loading locations…" />}
            {locs.status === "error" && <ErrorState error={locs.error} onRetry={locs.retry} title="Could not load locations" />}
            {locs.status === "ready" && (
                <SearchForm
                    key={queryString /* re-syncs the form with back/forward navigation */}
                    locations={locs.data.predefined}
                    campusId={locs.data.campusLocationId}
                    guidance={locs.data.guidance?.customLocation}
                    query={new URLSearchParams(queryString)}
                    onSearch={(params) => setSearchParams(params)}
                    onClear={() => setSearchParams({})}
                    searching={searching}
                />
            )}

            {searching && view.kind === "error" && view.error?.code === "VALIDATION_ERROR" && (
                <Notice tone="warning">The search link contains invalid values. Adjust the search or clear it to browse.</Notice>
            )}
            <Results view={view} searching={searching} onRetry={() => setReload((n) => n + 1)} />
        </>
    );
}
