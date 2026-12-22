import { defineConfig } from "vitest/config";

export default defineConfig({ test: { setupFiles: ["../node/test/setup.ts"] } });
