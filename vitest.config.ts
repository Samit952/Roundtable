import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["server/**/*.test.ts", "shared/**/*.test.ts", "web/src/**/*.test.{ts,tsx}"],
    environment: "node",
    // tokens.test.ts reads the colours.
    css: { include: /tokens\.css/ },
  },
});
