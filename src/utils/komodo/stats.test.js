import { describe, expect, it } from "vitest";

import { parseContainerStats, parsePercent, parseSize } from "./stats";

describe("utils/komodo/stats", () => {
  it("parses decimal and binary sizes", () => {
    expect(parseSize("0B")).toBe(0);
    expect(parseSize("1.5kB")).toBe(1500);
    expect(parseSize("3.4MB")).toBe(3.4e6);
    expect(parseSize("2GB")).toBe(2e9);
    expect(parseSize("120.5MiB")).toBe(120.5 * 1024 ** 2);
    expect(parseSize(" 1.944GiB ")).toBe(1.944 * 1024 ** 3);
  });

  it("returns undefined for sizes it cannot read", () => {
    expect(parseSize("--")).toBeUndefined();
    expect(parseSize("12 parsecs")).toBeUndefined();
    expect(parseSize(undefined)).toBeUndefined();
  });

  it("parses percentages", () => {
    expect(parsePercent("12.34%")).toBe(12.34);
    expect(parsePercent("--")).toBeUndefined();
  });

  it("converts docker stats strings into the homepage stats shape", () => {
    expect(
      parseContainerStats({
        cpu_perc: "1.50%",
        mem_usage: "100MiB / 2GiB",
        net_io: "1.2kB / 3.4MB",
      }),
    ).toEqual({ cpu: 1.5, mem: 100 * 1024 ** 2, rx: 1200, tx: 3.4e6 });
  });

  it("omits memory and network that are not reported", () => {
    expect(parseContainerStats({ cpu_perc: "0.00%", mem_usage: "--", net_io: "" })).toEqual({ cpu: 0 });
  });

  it("returns an error when stats are missing or unreadable", () => {
    expect(parseContainerStats(undefined)).toEqual({ error: "stats unavailable" });
    expect(parseContainerStats({ cpu_perc: "--" })).toEqual({ error: "stats unavailable" });
  });
});
