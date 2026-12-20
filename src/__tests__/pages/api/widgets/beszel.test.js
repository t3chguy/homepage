import { beforeEach, describe, expect, it, vi } from "vitest";

import createMockRes from "test-utils/create-mock-res";

const { getPrivateWidgetOptions, beszelRequest } = vi.hoisted(() => ({
  getPrivateWidgetOptions: vi.fn(),
  beszelRequest: vi.fn(),
}));

vi.mock("utils/config/widget-helpers", () => ({ getPrivateWidgetOptions }));
vi.mock("utils/beszel/client", async (importOriginal) => ({
  ...(await importOriginal()),
  default: beszelRequest,
}));
vi.mock("utils/logger", () => ({ default: () => ({ error: vi.fn() }) }));

import handler from "pages/api/widgets/beszel";

const GIB = 1024 ** 3;
const ok = (body) => [200, Buffer.from(JSON.stringify(body))];

describe("pages/api/widgets/beszel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPrivateWidgetOptions.mockResolvedValue({ url: "http://beszel", username: "u", password: "p" });
  });

  it("requires a systemId and a URL", async () => {
    let res = createMockRes();
    await handler({ query: { index: "0" } }, res);
    expect(res.statusCode).toBe(400);

    getPrivateWidgetOptions.mockResolvedValueOnce({});
    res = createMockRes();
    await handler({ query: { index: "0", systemId: "nas" } }, res);
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe("Missing Beszel URL");
  });

  it("combines the system record with its latest stats", async () => {
    beszelRequest
      .mockResolvedValueOnce(
        ok({
          items: [
            {
              id: "sys1",
              name: "nas",
              status: "up",
              info: { u: 3600, cpu: 12.5, la: [0.1, 0.2, 0.3], mp: 40, dt: 55 },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        ok({
          items: [
            {
              stats: {
                mem: [16e9, 4e9],
                d: 100,
                du: 25,
                efs: { data: { d: 1000, du: 500 } },
                t: { cpu_thermal: 50 },
              },
            },
          ],
        }),
      );
    const res = createMockRes();

    await handler({ query: { index: "0", systemId: "nas", version: "2", superuser: "false" } }, res);

    expect(beszelRequest.mock.calls[0][1]).toEqual({
      url: "http://beszel",
      username: "u",
      password: "p",
      version: "2",
      superuser: "false",
    });
    expect(beszelRequest.mock.calls[0][3]).toBe("beszelProxyHandler__token.info.0");
    expect(decodeURIComponent(beszelRequest.mock.calls[1][2])).toContain("system='sys1'");
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      name: "nas",
      status: "up",
      uptime: 3600,
      cpu: 12.5,
      load: [0.1, 0.2, 0.3],
      memory: { total: 16e9, used: 4e9 },
      memoryPercent: 40,
      disks: {
        "/": { total: 100 * GIB, used: 25 * GIB },
        data: { total: 1000 * GIB, used: 500 * GIB },
      },
      temperature: 55,
      temperatures: { cpu_thermal: 50 },
    });
  });

  it("still answers from the system record when stats are unavailable", async () => {
    beszelRequest
      .mockResolvedValueOnce(ok({ items: [{ id: "sys1", name: "nas", status: "up", info: { cpu: 1, mp: 2 } }] }))
      .mockResolvedValueOnce([403, Buffer.from("{}")]);
    const res = createMockRes();

    await handler({ query: { index: "0", systemId: "nas" } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ cpu: 1, memory: null, memoryPercent: 2, disks: {}, temperatures: {} });
  });

  it("reports a missing system or a failed request", async () => {
    beszelRequest.mockResolvedValueOnce(ok({ items: [] }));
    let res = createMockRes();
    await handler({ query: { index: "0", systemId: "nope" } }, res);
    expect(res.statusCode).toBe(404);

    beszelRequest.mockResolvedValueOnce([401, Buffer.from("{}")]);
    res = createMockRes();
    await handler({ query: { index: "0", systemId: "nas" } }, res);
    expect(res.statusCode).toBe(401);
  });
});
