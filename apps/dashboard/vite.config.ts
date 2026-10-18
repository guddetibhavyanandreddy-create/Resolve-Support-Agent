import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the browser talks to Vite, and Vite forwards /admin to the API.
    // That avoids CORS problems while you build.
    proxy: { "/admin": "http://localhost:3000" },
  },
  test: { environment: "jsdom", testTimeout: 20_000 },
});
