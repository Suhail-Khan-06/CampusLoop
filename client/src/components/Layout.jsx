import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext.jsx";

const NAV_ITEMS = [
    { to: "/", label: "Explore rides", end: true },
    { to: "/my-rides", label: "My Rides" },
    { to: "/offer", label: "Offer a ride" },
    { to: "/profile", label: "Profile" }
];

function NavBar() {
    const { user, logout } = useAuth();
    const [open, setOpen] = useState(false);
    const location = useLocation();

    // Close the mobile menu after navigating.
    useEffect(() => setOpen(false), [location.pathname]);

    return (
        <header className="navbar">
            <nav className="navbar-inner" aria-label="Main">
                <Link to="/" className="brand">
                    CampusLoop
                </Link>
                <button
                    type="button"
                    className="btn btn-sm nav-toggle"
                    aria-expanded={open}
                    aria-controls="main-nav-links"
                    onClick={() => setOpen((v) => !v)}
                >
                    Menu
                </button>
                <ul id="main-nav-links" className={`nav-links${open ? " open" : ""}`}>
                    {NAV_ITEMS.map((item) => (
                        <li key={item.to}>
                            <NavLink to={item.to} end={item.end} className="nav-link">
                                {item.label}
                            </NavLink>
                        </li>
                    ))}
                    <li className="nav-user">
                        <span>{user?.displayName}</span>
                        <button type="button" className="btn btn-sm" onClick={logout}>
                            Log out
                        </button>
                    </li>
                </ul>
            </nav>
        </header>
    );
}

/**
 * Shell for signed-in pages. The page area is keyed by the session epoch so
 * every page remounts (dropping its state, including private ride details)
 * whenever the session changes.
 */
export function Layout() {
    const { epoch } = useAuth();
    return (
        <div className="app-shell">
            <NavBar />
            <main className="page" key={epoch}>
                <Outlet />
            </main>
            <footer className="app-footer">
                CampusLoop · Student ride coordination for IIIT Kottayam · All times are IST (UTC+05:30)
            </footer>
        </div>
    );
}

/** Shell for login/registration. */
export function AuthLayout() {
    const { epoch } = useAuth();
    return (
        <div className="app-shell">
            <main className="auth-wrapper" key={epoch}>
                <Outlet />
            </main>
        </div>
    );
}
