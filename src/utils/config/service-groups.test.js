import { beforeEach, describe, expect, it, vi } from "vitest";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("utils/logger", () => ({ default: () => ({ warn }) }));

import {
  assignGroupPaths,
  findGroupByPath,
  mergeServiceGroups,
  pruneEmptyGroups,
  sortByLayout,
  sortServices,
} from "./service-groups";

const group = (name, services = [], groups = []) => ({ name, type: "group", services, groups });
const service = (name, extra = {}) => ({ name, weight: 0, type: "service", ...extra });

describe("utils/config/service-groups", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps nested groups of the same name apart and gives each widget its group's path", () => {
    const configured = [
      group("Auth", [], [group("Main", [service("Authentik", { widget: { type: "authentik" } })])]),
      group("Media", [], [group("Main", [service("Jellyfin", { widgets: [{ type: "jellyfin" }] })])]),
    ];

    const groups = assignGroupPaths(mergeServiceGroups({ configured }));

    expect(groups[0].groups[0]).toMatchObject({ name: "Main", path: "Auth/Main" });
    expect(groups[1].groups[0]).toMatchObject({ name: "Main", path: "Media/Main" });
    expect(groups[0].groups[0].services[0].widget.service_group).toBe("Auth/Main");
    expect(groups[1].groups[0].services[0].widgets[0].service_group).toBe("Media/Main");
    expect(findGroupByPath(groups, "Media/Main").services[0].name).toBe("Jellyfin");
    expect(findGroupByPath(groups, "Media/Missing")).toBeNull();
  });

  it("does not change the configured groups it is given", () => {
    const configured = [group("Auth", [service("a")])];
    mergeServiceGroups({ configured, discovered: [[group("Auth", [service("b")])]] });

    expect(configured[0].services.map((s) => s.name)).toEqual(["a"]);
  });

  it("puts discovered groups in the top-level group of their name, else the nested one", () => {
    const configured = [group("Top", [], [group("Child")])];
    const discovered = [[group("Top", [service("t")]), group("Child", [service("c")]), group("New", [service("n")])]];

    const groups = mergeServiceGroups({ configured, discovered });

    // discovered groups first, then the configured ones, as before
    expect(groups.map((g) => g.name)).toEqual(["Top", "New"]);
    expect(groups[0].services.map((s) => s.name)).toEqual(["t"]);
    expect(groups[0].groups[0].services.map((s) => s.name)).toEqual(["c"]);
  });

  it("uses the first of several nested groups a discovered group could mean, and warns", () => {
    const configured = [group("Auth", [], [group("Main")]), group("Media", [], [group("Main")])];

    const groups = mergeServiceGroups({ configured, discovered: [[group("Main", [service("x")])]] });

    expect(groups[0].groups[0].services.map((s) => s.name)).toEqual(["x"]);
    expect(groups[1].groups[0].services).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("matches %d nested groups"), "Main", 2);
  });

  it("creates layout-only groups, nested ones included, for discovered services to land in", () => {
    const layout = { Root: { style: "row", Top: { Child: { columns: 2 } } } };
    const discovered = [[group("Child", [service("svc")])]];

    const groups = mergeServiceGroups({ configured: [], discovered, layout });

    expect(findGroupByPath(groups, "Root/Top/Child").services.map((s) => s.name)).toEqual(["svc"]);
  });

  it("splits discovered group names into nested groups with a separator", () => {
    const configured = [group("Docker", [service("d")])];
    const discovered = [[group("Docker/ UptimeKuma ", [service("app")]), group("Docker/UptimeKuma", [service("db")])]];

    const groups = assignGroupPaths(mergeServiceGroups({ configured, discovered, separator: "/" }));

    expect(groups).toHaveLength(1);
    expect(groups[0].services.map((s) => s.name)).toEqual(["d"]);
    expect(findGroupByPath(groups, "Docker/UptimeKuma").services.map((s) => s.name)).toEqual(["app", "db"]);
  });

  it("keeps a / in discovered group names without a separator", () => {
    const groups = mergeServiceGroups({ discovered: [[group("Docker/UptimeKuma", [service("app")])]] });

    expect(groups.map((g) => g.name)).toEqual(["Docker/UptimeKuma"]);
    expect(assignGroupPaths(groups)[0].path).toBe("Docker%2FUptimeKuma");
  });

  it("sorts services by weight then name, orders top-level groups by the layout and drops empty groups", () => {
    const groups = [
      group("B", [service("z", { weight: 2 }), service("y", { weight: 1 }), service("x", { weight: 1 })]),
      group("Empty", [], [group("AlsoEmpty")]),
      group("A", [service("a")]),
    ];

    const result = pruneEmptyGroups(sortByLayout(sortServices(groups), { A: {}, Missing: {} }));

    expect(result.map((g) => g.name)).toEqual(["A", "B"]);
    expect(result[1].services.map((s) => s.name)).toEqual(["x", "y", "z"]);
  });
});
