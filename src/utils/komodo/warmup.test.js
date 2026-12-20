import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { warmKomodoCaches, warn } = vi.hoisted(() => ({ warmKomodoCaches: vi.fn(), warn: vi.fn() }));
vi.mock("utils/komodo/docker", () => ({ warmKomodoCaches }));
vi.mock("utils/logger", () => ({ default: () => ({ warn }) }));

import { WARMUP_INTERVAL, startKomodoWarmup } from "./warmup";

describe("utils/komodo/warmup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    warmKomodoCaches.mockResolvedValue(true);
  });

  afterEach(() => {
    clearInterval(globalThis.__homepageKomodoWarmup);
    delete globalThis.__homepageKomodoWarmup;
    vi.useRealTimers();
  });

  it("reads Komodo at once and then every interval, starting only once", async () => {
    startKomodoWarmup();
    startKomodoWarmup();
    expect(warmKomodoCaches).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(WARMUP_INTERVAL * 2);
    expect(warmKomodoCaches).toHaveBeenCalledTimes(3);
  });

  it("logs a failed read and keeps going", async () => {
    warmKomodoCaches.mockRejectedValueOnce(new Error("down"));
    startKomodoWarmup();
    await vi.advanceTimersByTimeAsync(0);

    expect(warn).toHaveBeenCalledWith(expect.any(String), "down");
    await vi.advanceTimersByTimeAsync(WARMUP_INTERVAL);
    expect(warmKomodoCaches).toHaveBeenCalledTimes(2);
  });
});
