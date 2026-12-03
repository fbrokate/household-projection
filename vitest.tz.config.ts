import { defineConfig } from "vitest/config";

// The calendar-date proofs, run by `npm run test:tz` under two non-UTC zones.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/__tests__/**/*.tz.test.ts"],
    setupFiles: ["./src/__tests__/setup.ts"],
    allowOnly: false,
  },
});
