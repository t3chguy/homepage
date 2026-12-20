import { beforeEach, describe, expect, it, vi } from "vitest";

const { httpProxy } = vi.hoisted(() => ({ httpProxy: vi.fn() }));

vi.mock("utils/proxy/http", () => ({ httpProxy }));

import komodoRead from "./client";

const config = { url: "http://komodo:9120", key: "K-key", secret: "S-secret" };

describe("utils/komodo/client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("posts the request type and params to the read endpoint with api key headers", async () => {
    httpProxy.mockResolvedValueOnce([200, "application/json", Buffer.from(JSON.stringify([{ name: "a" }]))]);

    const result = await komodoRead(config, "ListContainers", { server: "srv" });

    expect(result).toEqual([{ name: "a" }]);
    expect(httpProxy).toHaveBeenCalledWith("http://komodo:9120/read", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": "K-key",
        "X-Api-Secret": "S-secret",
      },
      body: JSON.stringify({ type: "ListContainers", params: { server: "srv" } }),
    });
  });

  it("keeps a path prefix in the configured url", async () => {
    httpProxy.mockResolvedValueOnce([200, "application/json", Buffer.from("{}")]);

    await komodoRead({ ...config, url: "https://example.com/komodo/" }, "ListServers");

    expect(httpProxy.mock.calls[0][0]).toBe("https://example.com/komodo/read");
  });

  it("throws with Komodo's error message on failure", async () => {
    httpProxy.mockResolvedValueOnce([403, "application/json", Buffer.from(JSON.stringify({ error: "denied" }))]);

    await expect(komodoRead(config, "InspectContainer")).rejects.toThrow("Komodo InspectContainer failed: denied");
  });

  it("throws with the status when the proxy returns an error object", async () => {
    httpProxy.mockResolvedValueOnce([500, "application/json", { error: { message: "ECONNREFUSED" } }]);

    await expect(komodoRead(config, "ListServers")).rejects.toThrow("Komodo ListServers failed: ECONNREFUSED");
  });
});
