import { defineConfig } from "vitest/config";

// PGlite (a real Postgres engine) takes a few seconds to start on slower machines.
export default defineConfig({ test: { hookTimeout: 60_000, testTimeout: 30_000 } });
