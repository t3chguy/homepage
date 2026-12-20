import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, komodoRead, getKomodoConfig, containersFromConfig, serviceFromLabels, warn } = vi.hoisted(() => {
  const state = {};

  const komodoRead = vi.fn(async (config, type, params) => {
    switch (type) {
      case "ListServers":
        return state.servers;
      case "ListSwarms":
        if (state.swarms instanceof Error) throw state.swarms;
        return state.swarms;
      case "ListContainers":
        if (state.containers[params.server] instanceof Error) throw state.containers[params.server];
        return state.containers[params.server] ?? [];
      case "InspectContainer": {
        const labels = state.labels[params.container];
        if (labels instanceof Error) throw labels;
        return { Config: { Labels: labels ?? {} } };
      }
      case "ListSwarmServices":
        return state.swarmServices[params.swarm] ?? [];
      case "ListSwarmTasks":
        return state.swarmTasks[params.swarm] ?? [];
      case "InspectSwarmService":
        return { Spec: { Labels: state.serviceLabels[params.service] ?? {} } };
      default:
        throw new Error(`unexpected ${type}`);
    }
  });

  return {
    state,
    komodoRead,
    warn: vi.fn(),
    getKomodoConfig: vi.fn(() => state.config),
    containersFromConfig: vi.fn(async () => state.configured),
    serviceFromLabels: vi.fn((labels, name, server) =>
      labels?.["homepage.name"] ? { name: labels["homepage.name"], group: "g", container: name, server } : null,
    ),
  };
});

vi.mock("utils/komodo/client", () => ({ default: komodoRead }));
vi.mock("utils/config/komodo", () => ({ default: getKomodoConfig }));
vi.mock("utils/config/config", () => ({ getSettings: () => ({ instanceName: undefined }) }));
vi.mock("utils/config/service-helpers", () => ({
  containersFromConfig,
  serviceFromLabels,
  hasHomepageLabels: (labels) => Object.keys(labels ?? {}).some((label) => label.startsWith("homepage.")),
}));
vi.mock("utils/logger", () => ({ default: () => ({ warn, error: vi.fn() }) }));

import {
  getKomodoStats,
  getKomodoStatuses,
  getKomodoTarget,
  getKomodoTargets,
  resetKomodoCaches,
  servicesFromKomodo,
  warmKomodoCaches,
} from "./docker";

const stats = { cpu_perc: "10.00%", mem_usage: "1MiB / 1GiB", net_io: "1kB / 2kB" };
const parsedStats = { cpu: 10, mem: 1024 ** 2, rx: 1000, tx: 2000 };

function inspectCalls(type) {
  return komodoRead.mock.calls.filter(([, called]) => called === type);
}

describe("utils/komodo/docker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetKomodoCaches();
    Object.assign(state, {
      config: { url: "http://komodo", key: "K", secret: "S" },
      configured: new Set(),
      servers: [
        { id: "s1", name: "nas", info: { state: "Ok" } },
        { id: "s2", name: "pi", info: { state: "NotOk" } },
        { id: "s3", name: "old", info: { state: "Disabled" } },
      ],
      // a swarm links only its manager servers
      swarms: [{ id: "w1", name: "cluster", info: { server_ids: ["s1"] } }],
      containers: {},
      labels: {},
      swarmServices: {},
      swarmTasks: {},
      serviceLabels: {},
    });
  });

  describe("targets", () => {
    it("names every enabled server and swarm as a target, looking for swarm tasks on every server", async () => {
      expect(await getKomodoTargets()).toEqual({
        nas: { type: "server", id: "s1", name: "nas" },
        pi: { type: "server", id: "s2", name: "pi" },
        cluster: { type: "swarm", id: "w1", name: "cluster", serverIds: ["s1", "s2"] },
      });
      expect(await getKomodoTarget("old")).toBeNull();
    });

    it("passes tags to the list queries", async () => {
      state.config.tags = "homepage";
      await getKomodoTargets();

      expect(komodoRead).toHaveBeenCalledWith(state.config, "ListServers", { query: { tags: ["homepage"] } });
      expect(komodoRead).toHaveBeenCalledWith(state.config, "ListSwarms", { query: { tags: ["homepage"] } });
    });

    it("prefers a server over a swarm of the same name", async () => {
      state.swarms = [{ id: "w1", name: "nas", info: { server_ids: [] } }];
      expect((await getKomodoTarget("nas")).type).toBe("server");
    });

    it("still lists servers when swarms cannot be listed", async () => {
      state.swarms = new Error("old komodo");
      expect(Object.keys(await getKomodoTargets())).toEqual(["nas", "pi"]);
    });

    it("has no targets without komodo.yaml", async () => {
      state.config = null;
      expect(await getKomodoTargets()).toEqual({});
      expect(komodoRead).not.toHaveBeenCalled();
    });
  });

  describe("server statuses and stats", () => {
    const nas = { type: "server", id: "s1", name: "nas" };

    beforeEach(() => {
      state.containers.s1 = [
        { id: "c1", name: "app", state: "running", health: "healthy", stats },
        { id: "c2", name: "db", state: "exited", health: "none" },
        { id: "c3", name: "other", state: "running", health: "", stats },
        { id: "c4", name: "plain", state: "running", health: "" },
      ];
      state.labels = { app: { "homepage.name": "App" }, other: {} };
      state.configured = new Set(["db", "plain"]);
    });

    it("reports labelled and configured containers only", async () => {
      expect(await getKomodoStatuses(nas)).toEqual({
        statuses: {
          app: { status: "running", health: "healthy" },
          db: { status: "exited" },
          plain: { status: "running" },
        },
        links: {
          app: "http://komodo/servers/s1/container/app",
          db: "http://komodo/servers/s1/container/db",
          plain: "http://komodo/servers/s1/container/plain",
        },
      });
    });

    it("links to Komodo's web UI at komodo.yaml's href when set", async () => {
      state.config.href = "https://komodo.example.com/";
      const { links } = await getKomodoStatuses(nas);
      expect(links.app).toBe("https://komodo.example.com/servers/s1/container/app");
    });

    it("reports parsed stats for running containers and an error when none are reported", async () => {
      expect(await getKomodoStats(nas)).toEqual({
        stats: { app: parsedStats, plain: { error: "stats unavailable" } },
      });
    });

    it("shares one list and one inspect per container between status, stats and discovery", async () => {
      await Promise.all([getKomodoStatuses(nas), getKomodoStats(nas), servicesFromKomodo()]);

      expect(inspectCalls("ListContainers").filter(([, , params]) => params.server === "s1")).toHaveLength(1);
      expect(inspectCalls("InspectContainer")).toHaveLength(4);
    });

    it("reuses cached labels across calls and inspects new container ids", async () => {
      await getKomodoStatuses(nas);
      vi.clearAllMocks();

      // wait out the list memo
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 60 * 1000);
      state.containers.s1 = [...state.containers.s1.slice(1), { id: "c1-new", name: "app", state: "running" }];
      await getKomodoStatuses(nas);
      vi.useRealTimers();

      expect(inspectCalls("InspectContainer").map(([, , params]) => params)).toEqual([
        { server: "s1", container: "app" },
      ]);
    });

    it("retries a failed inspect after five minutes, not on every call", async () => {
      state.labels.app = new Error("forbidden");
      state.labels.other = new Error("forbidden");
      expect((await getKomodoStatuses(nas)).statuses.app).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]).toEqual(expect.arrayContaining([2, "containers", "app, other", "forbidden"]));

      state.labels.app = { "homepage.name": "App" };
      vi.clearAllMocks();
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 60 * 1000);
      expect((await getKomodoStatuses(nas)).statuses.app).toBeUndefined();
      expect(inspectCalls("InspectContainer")).toHaveLength(0);
      expect(warn).not.toHaveBeenCalled();

      vi.setSystemTime(Date.now() + 5 * 60 * 1000);
      expect((await getKomodoStatuses(nas)).statuses.app).toEqual({ status: "running", health: "healthy" });
      vi.useRealTimers();
    });
  });

  describe("warming", () => {
    it("reads every server's labels ahead of the first page load", async () => {
      state.containers.s1 = [{ id: "c1", name: "app", state: "running" }];
      state.labels = { app: { "homepage.name": "App" } };

      expect(await warmKomodoCaches()).toBe(true);
      expect(inspectCalls("InspectContainer")).toHaveLength(1);

      vi.clearAllMocks();
      await getKomodoStatuses({ type: "server", id: "s1", name: "nas" });
      expect(inspectCalls("InspectContainer")).toHaveLength(0);
    });

    it("does nothing without komodo.yaml", async () => {
      state.config = null;
      expect(await warmKomodoCaches()).toBe(false);
      expect(komodoRead).not.toHaveBeenCalled();
    });
  });

  describe("swarm statuses and stats", () => {
    const cluster = { type: "swarm", id: "w1", name: "cluster", serverIds: ["s1", "s2"] };

    beforeEach(() => {
      state.swarmServices.w1 = [
        { ID: "web", Name: "stack_web", Mode: "Replicated", RunningTasks: 3, DesiredTasks: 3, UpdatedAt: "1" },
        { ID: "api", Name: "stack_api", Mode: "Replicated", RunningTasks: 1, DesiredTasks: 2, UpdatedAt: "1" },
        { ID: "down", Name: "stack_down", Mode: "Replicated", RunningTasks: 0, DesiredTasks: 1, UpdatedAt: "1" },
        { ID: "agent", Name: "stack_agent", Mode: "Global", UpdatedAt: "1" },
        { ID: "job", Name: "stack_job", Mode: "Global", UpdatedAt: "1" },
        { ID: "hidden", Name: "stack_hidden", Mode: "Replicated", RunningTasks: 1, DesiredTasks: 1 },
      ];
      state.serviceLabels = {
        web: { "homepage.name": "Web" },
        api: { "homepage.name": "Api" },
        down: { "homepage.name": "Down" },
        agent: { "homepage.name": "Agent" },
        job: { "homepage.name": "Job" },
      };
      state.swarmTasks.w1 = [
        { ServiceID: "agent", DesiredState: "shutdown", State: "shutdown", ContainerID: "gone" },
        { ServiceID: "agent", DesiredState: "running", State: "running", ContainerID: "on-pi" },
        { ServiceID: "job", DesiredState: "running", State: "pending" },
      ];
      // the agent task runs on another node than the first one
      state.containers.s2 = [{ id: "on-pi", name: "stack_agent.x", state: "running", health: "healthy", stats }];
    });

    it("summarises replicated services and resolves other services through their task container", async () => {
      expect(await getKomodoStatuses(cluster)).toEqual({
        statuses: {
          stack_web: { status: "running 3/3" },
          stack_api: { status: "partial 1/2" },
          stack_agent: { status: "running", health: "healthy" },
          stack_job: { status: "pending" },
        },
        // a service with nothing running still links to its page
        links: {
          stack_web: "http://komodo/swarms/w1/swarm-service/web",
          stack_api: "http://komodo/swarms/w1/swarm-service/api",
          stack_down: "http://komodo/swarms/w1/swarm-service/down",
          stack_agent: "http://komodo/swarms/w1/swarm-service/agent",
          stack_job: "http://komodo/swarms/w1/swarm-service/job",
        },
      });
    });

    it("re-inspects a service only when it is updated", async () => {
      await getKomodoStatuses(cluster);
      expect(inspectCalls("InspectSwarmService")).toHaveLength(6);
      vi.clearAllMocks();

      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + 60 * 1000);
      state.swarmServices.w1[0] = { ...state.swarmServices.w1[0], UpdatedAt: "2" };
      await getKomodoStatuses(cluster);
      vi.useRealTimers();

      expect(inspectCalls("InspectSwarmService").map(([, , params]) => params)).toEqual([
        { swarm: "w1", service: "web" },
      ]);
    });

    it("reports stats of the node container running a service task", async () => {
      expect(await getKomodoStats(cluster)).toEqual({ stats: { stack_agent: parsedStats } });
    });

    it("keeps working when a node's containers cannot be listed", async () => {
      state.containers.s1 = new Error("unreachable");
      expect((await getKomodoStatuses(cluster)).statuses.stack_agent).toEqual({
        status: "running",
        health: "healthy",
      });
    });
  });

  describe("servicesFromKomodo", () => {
    beforeEach(() => {
      state.containers.s1 = [
        { id: "c1", name: "app", state: "running" },
        { id: "c2", name: "stack_web.1.abc", state: "running" },
        { id: "c3", name: "nolabels", state: "running" },
      ];
      state.labels = {
        app: { "homepage.name": "App" },
        "stack_web.1.abc": { "homepage.name": "Task", "com.docker.swarm.service.id": "web" },
      };
      state.containers.s2 = new Error("unreachable");
      state.swarmServices.w1 = [{ ID: "web", Name: "stack_web", Mode: "Replicated" }];
      state.serviceLabels = { web: { "homepage.name": "Web" } };
    });

    it("discovers labelled containers and swarm services, skipping swarm task containers", async () => {
      expect(await servicesFromKomodo()).toEqual([
        { server: "nas", services: [{ name: "App", group: "g", container: "app", server: "nas" }] },
        { server: "pi", services: [] },
        { server: "cluster", services: [{ name: "Web", group: "g", container: "stack_web", server: "cluster" }] },
      ]);
    });

    it("skips targets that docker.yaml already defines", async () => {
      const discovered = await servicesFromKomodo(new Set(["nas", "pi"]));
      expect(discovered.map(({ server }) => server)).toEqual(["cluster"]);
    });

    it("returns nothing without komodo.yaml or when Komodo is unreachable", async () => {
      state.config = null;
      expect(await servicesFromKomodo()).toEqual([]);

      state.config = { url: "http://komodo", key: "K", secret: "S" };
      state.servers = undefined;
      komodoRead.mockRejectedValueOnce(new Error("ECONNREFUSED"));
      expect(await servicesFromKomodo()).toEqual([]);
    });
  });
});
