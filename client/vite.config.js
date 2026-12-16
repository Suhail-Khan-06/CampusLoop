import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development, requests to /api are forwarded to the Express backend, so the
// browser sees one origin and no CORS setup is needed.
export default defineConfig({
    plugins: [react()],
    server: {
        port: 5173,
        proxy: {
            "/api": {
                // 127.0.0.1 (not "localhost") so it also reaches the demo server,
                // which listens on IPv4 loopback only.
                target: "http://127.0.0.1:5000",
                changeOrigin: true
            }
        }
    }
});
