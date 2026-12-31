import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["server/**/*.test.ts", "shared/**/*.test.ts", "web/src/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["server/setup.kit.ts"],
    // Many tests start real git and node programs, which takes much longer on a busy Windows PC. Only a test that hangs gets this far.
    testTimeout: 180_000,
    hookTimeout: 180_000,
    // tokens.test.ts reads the colours.
    css: { include: /tokens\.css/ },
  },
});
