// Pure ride presentation rules. The backend is authoritative; these only
// decide what to show and which actions to offer.

export const STATUS_LABELS = Object.freeze({
    open: "Open",
    full: "Full",
    departed: "Departed", // the scheduled time has passed; never "completed"
    cancelled: "Cancelled"
});

export function statusLabel(status) {
    return STATUS_LABELS[status] ?? status;
}

const rupees = (amount) => `₹${amount.toLocaleString("en-IN")}`;

/** Human-readable fare line for a public ride. */
export function fareSummary(ride) {
    const fare = ride?.fare;
    if (!fare || fare.estimatedTotal === null || fare.estimatedTotal === undefined) return "No fare estimate";
    if (ride.viewer?.isMember && fare.perPerson !== null) {
        return `≈ ${rupees(fare.perPerson)} each (${rupees(fare.estimatedTotal)} total)`;
    }
    if (fare.perPersonIfYouJoin !== null && fare.perPersonIfYouJoin !== undefined) {
        return `≈ ${rupees(fare.perPersonIfYouJoin)} each if you join (${rupees(fare.estimatedTotal)} total)`;
    }
    if (fare.perPerson !== null && fare.perPerson !== undefined) {
        return `≈ ${rupees(fare.perPerson)} each (${rupees(fare.estimatedTotal)} total)`;
    }
    return `${rupees(fare.estimatedTotal)} total`;
}

export function seatsSummary(ride) {
    return `${ride.occupancy} of ${ride.capacity} seats taken · ${ride.seatsLeft} left`;
}
