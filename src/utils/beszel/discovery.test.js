import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, beszelRequest, cache, error } = vi.hoisted(() => {
  const store = new Map();
  return {
    state: { config: null, systems: [], status: 200 },
    beszelRequest: vi.fn(),
    error: vi.fn(),
    cache: {
      get: vi.fn((key) => store.get(key) ?? null),
      put: vi.fn((key, value) => store.set(key, value)),
      _reset: () => store.clear(),
    },
  };
});

vi.mock("memory-cache", () => ({ default: cache }));
vi.mock("utils/config/beszel", () => ({ default: () => state.config }));
vi.mock("utils/beszel/client", () => ({
  default: beszelRequest,
  beszelDefinition: { api: "{url}/api/{endpoint}" },
  tokenCacheKey: "beszelProxyHandler__token",
}));
vi.mock("utils/logger", () => ({ default: () => ({ error }) }));

import { servicesFromBeszel } from "./discovery";

describe("utils/beszel/discovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cache._reset();
    state.config = { url: "http://beszel:8090/", key: "token" };
    state.systems = [
      { id: "a1", name: "nas" },
      { id: "b2", name: "pi" },
    ];
    beszelRequest.mockImplementation(async () => [200, Buffer.from(JSON.stringify({ items: state.systems }))]);
  });

  it("is empty without beszel.yaml", async () => {
    state.config = null;
    expect(await servicesFromBeszel()).toEqual([]);
    expect(beszelRequest).not.toHaveBeenCalled();
  });

  it("makes one service per system with a Beszel widget and a link to its page", async () => {
    const [group] = await servicesFromBeszel();

    expect(group.name).toBe("Servers");
    expect(group.services).toEqual([
      expect.objectContaining({
        name: "nas",
        href: "http://beszel:8090/system/a1",
        icon: "mdi-server",
        widget: {
          type: "beszel",
          url: "http://beszel:8090/",
          key: "token",
          version: 2,
          systemId: "nas",
          metric: "info",
        },
      }),
      expect.objectContaining({ name: "pi" }),
    ]);
    expect(beszelRequest.mock.calls[0][1]).toEqual(expect.objectContaining({ version: 2, key: "token" }));
  });

  it("takes the group, metric, icon, login and a list of systems from beszel.yaml", async () => {
    state.config = {
      url: "http://beszel",
      username: "u",
      password: "p",
      superuser: false,
      group: "Hosts",
      metric: "cpu",
      icon: "beszel",
      systems: ["pi"],
    };

    const [group] = await servicesFromBeszel();

    expect(group.name).toBe("Hosts");
    expect(group.services).toHaveLength(1);
    expect(group.services[0]).toEqual(
      expect.objectContaining({
        name: "pi",
        icon: "beszel",
        widget: expect.objectContaining({ username: "u", password: "p", superuser: false, metric: "cpu" }),
      }),
    );
  });

  it("asks Beszel at most once while the list is cached", async () => {
    await servicesFromBeszel();
    await servicesFromBeszel();
    expect(beszelRequest).toHaveBeenCalledTimes(1);
  });

  it("logs and returns nothing when Beszel cannot be read", async () => {
    beszelRequest.mockResolvedValueOnce([401, Buffer.from("{}")]);

    expect(await servicesFromBeszel()).toEqual([]);
    expect(error).toHaveBeenCalledWith(expect.any(String), "HTTP 401 listing systems");
  });
});
