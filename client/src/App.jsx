import HealthStatus from "./components/HealthStatus.jsx";

export default function App() {
    return (
        <div className="app">
            <header className="app-header">
                <h1 className="brand">CampusLoop</h1>
                <p className="tagline">Find co-travellers to and from IIIT Kottayam.</p>
            </header>

            <main className="app-main">
                <HealthStatus />
            </main>

            <footer className="app-footer">Milestone 1 · Application foundation</footer>
        </div>
    );
}
