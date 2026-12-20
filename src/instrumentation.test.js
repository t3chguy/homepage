import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { startKomodoWarmup } = vi.hoisted(() => ({ startKomodoWarmup: vi.fn() }));
vi.mock("utils/komodo/warmup", () => ({ startKomodoWarmup }));

describe("instrumentation", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    delete process.env.NEXTAUTH_SECRET;
    delete process.env.NEXTAUTH_URL;
    delete process.env.HOMEPAGE_AUTH_SECRET;
    delete process.env.HOMEPAGE_EXTERNAL_URL;
    process.env.NEXT_RUNTIME = "nodejs";
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("starts reading Komodo in the background in the Node.js runtime only", async () => {
    const { register } = await import("./instrumentation");

    await register();
    expect(startKomodoWarmup).toHaveBeenCalledTimes(1);

    startKomodoWarmup.mockClear();
    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect(startKomodoWarmup).not.toHaveBeenCalled();
  });

  it("maps HOMEPAGE_* auth envs to their NextAuth equivalents", async () => {
    process.env.HOMEPAGE_AUTH_SECRET = "secret";
    process.env.HOMEPAGE_EXTERNAL_URL = "https://homepage.example";
    const { register } = await import("./instrumentation");

    register();

    expect(process.env.NEXTAUTH_SECRET).toBe("secret");
    expect(process.env.NEXTAUTH_URL).toBe("https://homepage.example");
  });

  it("does not override explicitly configured NextAuth envs", async () => {
    process.env.HOMEPAGE_AUTH_SECRET = "secret";
    process.env.HOMEPAGE_EXTERNAL_URL = "https://homepage.example";
    process.env.NEXTAUTH_SECRET = "explicit-secret";
    process.env.NEXTAUTH_URL = "https://explicit.example";
    const { register } = await import("./instrumentation");

    register();

    expect(process.env.NEXTAUTH_SECRET).toBe("explicit-secret");
    expect(process.env.NEXTAUTH_URL).toBe("https://explicit.example");
  });

  it("is a no-op outside the node runtime", async () => {
    process.env.NEXT_RUNTIME = "edge";
    process.env.HOMEPAGE_EXTERNAL_URL = "https://homepage.example";
    const { register } = await import("./instrumentation");

    register();

    expect(process.env.NEXTAUTH_URL).toBeUndefined();
  });
});
