import { beforeEach, describe, expect, it, vi } from "vitest";

const { httpProxy, cache } = vi.hoisted(() => {
  const store = new Map();
  return {
    httpProxy: vi.fn(),
    cache: {
      get: vi.fn((k) => store.get(k)),
      put: vi.fn((k, v) => store.set(k, v)),
      del: vi.fn((k) => store.delete(k)),
      _reset: () => store.clear(),
    },
  };
});

vi.mock("utils/proxy/http", () => ({ httpProxy }));
vi.mock("memory-cache", () => ({ default: cache, ...cache }));
vi.mock("utils/logger", () => ({ default: () => ({ debug: vi.fn(), error: vi.fn() }) }));

import beszelWidget from "widgets/beszel/widget";
import beszelRequest, { loginMapping, statsEndpoint, systemEndpoint } from "./client";

const ok = (body) => [200, "application/json", Buffer.from(JSON.stringify(body))];

describe("utils/beszel/client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cache._reset();
  });

  it("picks the login collection from version and superuser", () => {
    expect(loginMapping({})).toBe("authv1");
    expect(loginMapping({ version: 2 })).toBe("authv2");
    expect(loginMapping({ version: "2", superuser: "false" })).toBe("authUser");
    expect(loginMapping({ version: 2, superuser: false })).toBe("authUser");
    expect(beszelWidget.mappings.authUser.endpoint).toBe("collections/users/auth-with-password");
  });

  it("logs regular users in through the users collection", async () => {
    httpProxy.mockResolvedValueOnce(ok({ token: "t" })).mockResolvedValueOnce(ok({ items: [1] }));

    await beszelRequest(
      beszelWidget,
      { url: "http://beszel/", username: "u", password: "p", version: 2, superuser: false },
      "collections/systems/records",
      "id",
    );

    expect(httpProxy.mock.calls[0][0]).toBe("http://beszel/api/collections/users/auth-with-password");
    expect(httpProxy.mock.calls[1][1].headers.Authorization).toBe("Bearer t");
  });

  it("uses an API key without logging in", async () => {
    httpProxy.mockResolvedValueOnce(ok({ items: [] }));

    const [status] = await beszelRequest(beszelWidget, { url: "http://beszel", key: "apikey" }, "x", "id");

    expect(status).toBe(200);
    expect(httpProxy).toHaveBeenCalledTimes(1);
    expect(httpProxy.mock.calls[0][1].headers.Authorization).toBe("Bearer apikey");
  });

  it("returns the login failure", async () => {
    httpProxy.mockResolvedValueOnce([400, "application/json", Buffer.from(JSON.stringify({ message: "bad" }))]);

    const [status, data] = await beszelRequest(beszelWidget, { url: "http://beszel" }, "x", "id");

    expect(status).toBe(400);
    expect(data).toEqual({ message: "bad" });
  });

  it("builds system and stats filters by id or name, escaping quotes", () => {
    expect(decodeURIComponent(systemEndpoint("it's"))).toBe(
      "collections/systems/records?filter=id='it\\'s' || name='it\\'s'&perPage=1&skipTotal=1",
    );
    expect(decodeURIComponent(statsEndpoint("nas", 30))).toBe(
      "collections/system_stats/records?filter=type='1m' && (system='nas' || system.name='nas')&sort=-created&perPage=30&skipTotal=1&fields=created,stats",
    );
    expect(statsEndpoint("nas", 10000)).toContain("perPage=500");
    expect(statsEndpoint("nas", "x")).toContain("perPage=1&");
  });
});
