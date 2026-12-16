import { Link } from "react-router";
import { EmptyState } from "../components/States.jsx";

export default function NotFoundPage() {
    return (
        <EmptyState
            title="Page not found"
            action={
                <Link to="/" className="btn btn-primary">
                    Explore rides
                </Link>
            }
        >
            The page you were looking for does not exist.
        </EmptyState>
    );
}
