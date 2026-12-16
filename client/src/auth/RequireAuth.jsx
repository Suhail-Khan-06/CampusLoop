import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./AuthContext.jsx";
import { LoadingState } from "../components/States.jsx";

/** Renders child routes only for a signed-in student; otherwise redirects to login. */
export function RequireAuth() {
    const { status } = useAuth();
    const location = useLocation();

    if (status === "loading") return <LoadingState label="Checking your session…" />;
    if (status !== "authenticated") {
        return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
    }
    return <Outlet />;
}

/** Login and registration: signed-in students are sent on to where they were going. */
export function GuestOnly() {
    const { status } = useAuth();
    const location = useLocation();

    if (status === "loading") return <LoadingState label="Checking your session…" />;
    if (status === "authenticated") {
        const from = typeof location.state?.from === "string" ? location.state.from : "/";
        return <Navigate to={from.startsWith("/") ? from : "/"} replace />;
    }
    return <Outlet />;
}
