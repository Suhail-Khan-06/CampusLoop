import { OTHER_LOCATION_ID } from "../lib/validation.js";

/**
 * Predefined location select with an "Other" option that reveals a free-text
 * place name. Value shape: { id, custom }.
 */
export function LocationField({ id, label, value, onChange, error, locations, guidance, placeholder = "Choose a location" }) {
    const isOther = value.id === OTHER_LOCATION_ID;
    const errorId = error ? `${id}-error` : undefined;
    const hintId = isOther && guidance ? `${id}-hint` : undefined;

    return (
        <div className="form-field">
            <label className="label" htmlFor={id}>
                {label}
            </label>
            <select
                id={id}
                className="select"
                value={value.id}
                aria-invalid={error && !isOther ? "true" : undefined}
                aria-describedby={!isOther ? errorId : undefined}
                onChange={(event) => onChange({ id: event.target.value, custom: event.target.value === OTHER_LOCATION_ID ? value.custom : "" })}
            >
                <option value="">{placeholder}</option>
                {locations.map((location) => (
                    <option key={location.id} value={location.id}>
                        {location.name}
                    </option>
                ))}
                <option value={OTHER_LOCATION_ID}>Other…</option>
            </select>
            {isOther && (
                <>
                    <label className="visually-hidden" htmlFor={`${id}-custom`}>
                        {label}: place name
                    </label>
                    <input
                        id={`${id}-custom`}
                        className="input"
                        placeholder="Type the place name"
                        maxLength={80}
                        value={value.custom}
                        aria-invalid={error ? "true" : undefined}
                        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
                        onChange={(event) => onChange({ id: OTHER_LOCATION_ID, custom: event.target.value })}
                    />
                    {guidance && (
                        <span className="hint" id={hintId}>
                            {guidance}
                        </span>
                    )}
                </>
            )}
            {error && (
                <span className="field-error" id={errorId}>
                    {error}
                </span>
            )}
        </div>
    );
}

/** Turns a location sent to the API (id or custom text) back into a form value. */
export function choiceFromApiValue(apiValue, locations) {
    if (!apiValue) return { id: "", custom: "" };
    return locations.some((l) => l.id === apiValue) ? { id: apiValue, custom: "" } : { id: OTHER_LOCATION_ID, custom: apiValue };
}
