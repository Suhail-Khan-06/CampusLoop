import { BrowserRouter, Route, Routes } from "react-router";
import { AuthProvider } from "./auth/AuthContext.jsx";
import { GuestOnly, RequireAuth } from "./auth/RequireAuth.jsx";
import { AuthLayout, Layout } from "./components/Layout.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import RegisterPage from "./pages/RegisterPage.jsx";
import ProfilePage from "./pages/ProfilePage.jsx";
import ExplorePage from "./pages/ExplorePage.jsx";
import OfferRidePage from "./pages/OfferRidePage.jsx";
import RideDetailsPage from "./pages/RideDetailsPage.jsx";
import MyRidesPage from "./pages/MyRidesPage.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";

export default function App() {
    return (
        <BrowserRouter>
            <AuthProvider>
                <Routes>
                    <Route element={<GuestOnly />}>
                        <Route element={<AuthLayout />}>
                            <Route path="/login" element={<LoginPage />} />
                            <Route path="/register" element={<RegisterPage />} />
                        </Route>
                    </Route>
                    <Route element={<RequireAuth />}>
                        <Route element={<Layout />}>
                            <Route index element={<ExplorePage />} />
                            <Route path="/offer" element={<OfferRidePage />} />
                            <Route path="/rides/:id" element={<RideDetailsPage />} />
                            <Route path="/my-rides" element={<MyRidesPage />} />
                            <Route path="/profile" element={<ProfilePage />} />
                            <Route path="*" element={<NotFoundPage />} />
                        </Route>
                    </Route>
                </Routes>
            </AuthProvider>
        </BrowserRouter>
    );
}
