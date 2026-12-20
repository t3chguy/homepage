import { describe, expect, it } from "vitest";

import { diskIO, filesystem, gpuUsage, memory, network, temperature } from "./stats";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

describe("utils/beszel/stats", () => {
  it("reads memory in bytes, falling back to the GiB fields of older agents", () => {
    expect(memory({ mem: [16e9, 4e9, 1e9, 0] })).toEqual({ total: 16e9, used: 4e9 });
    expect(memory({ m: 16, mu: 4 })).toEqual({ total: 16 * GIB, used: 4 * GIB });
    expect(memory({})).toBeNull();
    expect(memory(undefined)).toBeNull();
  });

  it("reads total or per-interface network rates", () => {
    expect(network({ b: [100, 200] })).toEqual({ tx: 100, rx: 200 });
    expect(network({ ns: 1, nr: 2 })).toEqual({ tx: MIB, rx: 2 * MIB });
    expect(network({})).toEqual({ tx: 0, rx: 0 });
    expect(network({ ni: { eth0: [10, 20, 1000, 2000] } }, "eth0")).toEqual({ tx: 10, rx: 20 });
    expect(network({ ni: {} }, "eth1")).toBeNull();
  });

  it("reads the root disk or an extra filesystem", () => {
    const stats = { d: 100, du: 25, efs: { data: { d: 1000, du: 500 } } };

    expect(filesystem(stats)).toEqual({ total: 100 * GIB, used: 25 * GIB });
    expect(filesystem(stats, "/")).toEqual(filesystem(stats, "root"));
    expect(filesystem(stats, "data")).toEqual({ total: 1000 * GIB, used: 500 * GIB });
    expect(filesystem(stats, "missing")).toBeNull();
  });

  it("reads disk I/O rates of the root disk or an extra filesystem", () => {
    expect(diskIO({ dio: [5, 6] })).toEqual({ read: 5, write: 6 });
    expect(diskIO({ dr: 1, dw: 2 })).toEqual({ read: MIB, write: 2 * MIB });
    expect(diskIO({ efs: { data: { rb: 7, wb: 8 } } }, "data")).toEqual({ read: 7, write: 8 });
    expect(diskIO({ efs: {} }, "data")).toBeNull();
  });

  it("reads a temperature sensor and GPU usage by id or name", () => {
    expect(temperature({ t: { cpu_thermal: 51.5 } }, "cpu_thermal")).toBe(51.5);
    expect(temperature({ t: {} }, "cpu_thermal")).toBeNull();

    const stats = { g: { 0: { n: "RTX 3060", u: 42 } } };
    expect(gpuUsage(stats, "0")).toBe(42);
    expect(gpuUsage(stats, "RTX 3060")).toBe(42);
    expect(gpuUsage(stats, "other")).toBeNull();
  });
});
