import { vi } from "vitest";

// One pinned instant for every test, so no known answer moves with the wall clock.
vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-29T12:00:00.000Z") });
