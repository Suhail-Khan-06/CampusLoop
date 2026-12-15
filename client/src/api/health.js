/**
 * Calls the backend health endpoint through the Vite proxy.
 * Throws an Error with a readable message on failure.
 */
export async function fetchHealth({ signal } = {}) {
    let response;
    try {
        response = await fetch("/api/health", { signal });
    } catch (error) {
        if (error.name === "AbortError") throw error;
        throw new Error("Could not reach the API. Is the backend running on port 5000?");
    }

    const body = await response.json().catch(() => null);

    if (!response.ok) {
        // Backend errors follow { error: { code, message, details? } }.
        const message = body?.error?.message || `API responded with status ${response.status}.`;
        throw new Error(message);
    }

    if (!body) {
        throw new Error("API returned an unexpected response.");
    }

    return body;
}
