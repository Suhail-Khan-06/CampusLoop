// One function per backend endpoint (see docs/API.md). Paths are relative so
// the Vite dev proxy (and a same-origin deployment) handles them.

import { apiRequest } from "./api.js";

const json = (method, body) => ({ method, body: body ?? {} });

export const auth = {
    // 401 here just means "not signed in", not "your session expired".
    me: (signal) => apiRequest("/api/auth/me", { signal, skipSessionExpiry: true }),
    login: (credentials) => apiRequest("/api/auth/login", { ...json("POST", credentials), skipSessionExpiry: true }),
    register: (account) => apiRequest("/api/auth/register", { ...json("POST", account), skipSessionExpiry: true }),
    logout: () => apiRequest("/api/auth/logout", { ...json("POST", {}), skipSessionExpiry: true })
};

export const users = {
    updateMe: (changes) => apiRequest("/api/users/me", json("PATCH", changes))
};

export const locations = {
    list: (signal) => apiRequest("/api/locations", { signal })
};

export const rides = {
    browse: (signal) => apiRequest("/api/rides", { signal }),
    search: (params, signal) => apiRequest(`/api/rides?${params.toString()}`, { signal }),
    get: (id, signal) => apiRequest(`/api/rides/${encodeURIComponent(id)}`, { signal }),
    create: (body) => apiRequest("/api/rides", json("POST", body)),
    join: (id) => apiRequest(`/api/rides/${encodeURIComponent(id)}/join`, json("POST", { acknowledgeCoordinationOnly: true })),
    leave: (id, reason) => apiRequest(`/api/rides/${encodeURIComponent(id)}/leave`, json("POST", { reason }))
};

export const me = {
    rides: (view, signal) => apiRequest(`/api/me/rides?${new URLSearchParams({ view }).toString()}`, { signal })
};
