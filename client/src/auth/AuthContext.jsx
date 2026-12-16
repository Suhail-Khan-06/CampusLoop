import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { auth } from "../lib/endpoints.js";
import { isAbortError, onSessionExpired } from "../lib/api.js";
import { currentEpoch, invalidateSession } from "../lib/session.js";

const AuthContext = createContext(null);

const SESSION_EXPIRED_NOTICE = "Your session has expired. Please sign in again.";

/**
 * Holds the signed-in student (never passwords or tokens; the session lives in
 * an httpOnly cookie). Every session change — sign-in, sign-out, expiry, or a
 * different account — calls invalidateSession(), which aborts in-flight
 * requests and makes any late responses from the old session be discarded.
 * `epoch` is used as a React key so pages remount and drop their state.
 */
export function AuthProvider({ children }) {
    const [state, setState] = useState(() => ({
        status: "loading", // loading | authenticated | anonymous
        user: null,
        epoch: currentEpoch(),
        notice: null,
        restoreError: null
    }));
    const userIdRef = useRef(null);

    const startSession = useCallback((user) => {
        const epoch = invalidateSession();
        userIdRef.current = user.id;
        setState({ status: "authenticated", user, epoch, notice: null, restoreError: null });
    }, []);

    const endSession = useCallback((notice = null) => {
        const epoch = invalidateSession();
        userIdRef.current = null;
        setState({ status: "anonymous", user: null, epoch, notice, restoreError: null });
    }, []);

    // Restore an existing session on first load.
    useEffect(() => {
        const controller = new AbortController();
        auth.me(controller.signal)
            .then((data) => {
                userIdRef.current = data.user.id;
                setState((s) => ({ ...s, status: "authenticated", user: data.user }));
            })
            .catch((error) => {
                if (isAbortError(error)) return;
                const unreachable = error.code === "NETWORK_ERROR" || error.status >= 500;
                setState((s) => ({
                    ...s,
                    status: "anonymous",
                    user: null,
                    restoreError: unreachable ? error.message : null
                }));
            });
        return () => controller.abort();
    }, []);

    // An authenticated request got 401 UNAUTHENTICATED: the session is over.
    useEffect(
        () =>
            onSessionExpired(() => {
                if (userIdRef.current !== null) endSession(SESSION_EXPIRED_NOTICE);
            }),
        [endSession]
    );

    const login = useCallback(
        async (credentials) => {
            const data = await auth.login(credentials);
            startSession(data.user);
            return data.user;
        },
        [startSession]
    );

    const register = useCallback(
        async (account) => {
            const data = await auth.register(account);
            startSession(data.user);
            return data.user;
        },
        [startSession]
    );

    // Local demo mode only (the endpoint does not exist on a normal server).
    const demoLogin = useCallback(
        async (accountId) => {
            const data = await auth.demoLogin(accountId);
            startSession(data.user);
            return data.user;
        },
        [startSession]
    );

    /** Clears all local state first, then asks the server to clear the cookie. */
    const logout = useCallback(async () => {
        endSession(null);
        try {
            await auth.logout();
        } catch (error) {
            if (isAbortError(error)) return;
            setState((s) => ({
                ...s,
                notice: "You were signed out here, but the server could not be reached to clear the session cookie. Sign out again once you are back online."
            }));
        }
    }, [endSession]);

    /** After a profile update. A different account id is treated as a new session. */
    const updateUser = useCallback(
        (user) => {
            if (userIdRef.current !== user.id) {
                startSession(user);
                return;
            }
            setState((s) => ({ ...s, user }));
        },
        [startSession]
    );

    const clearNotice = useCallback(() => setState((s) => ({ ...s, notice: null })), []);

    const value = useMemo(
        () => ({ ...state, login, register, demoLogin, logout, updateUser, clearNotice }),
        [state, login, register, demoLogin, logout, updateUser, clearNotice]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) throw new Error("useAuth must be used inside <AuthProvider>.");
    return context;
}
