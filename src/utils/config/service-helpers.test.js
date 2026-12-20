import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, fs, yaml, config, Docker, dockerCfg, kubeCfg, kubeApi } = vi.hoisted(() => {
  const state = {
    servicesYaml: null,
    dockerYaml: null,
    dockerContainers: [],
    dockerContainersByServer: {},
    dockerServicesByServer: {},
    kubeConfig: null,
    kubeServices: [],
    logger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
  };

  const fs = {
    readFile: vi.fn(async (filePath) => {
      if (String(filePath).endsWith("/services.yaml")) return "services";
      if (String(filePath).endsWith("/docker.yaml")) return "docker";
      return "";
    }),
  };

  const yaml = {
    load: vi.fn((contents) => {
      if (contents === "services") return state.servicesYaml;
      if (contents === "docker") return state.dockerYaml;
      return null;
    }),
  };

  const config = {
    CONF_DIR: "/conf",
    getSettings: vi.fn(() => ({ instanceName: undefined })),
    substituteEnvironmentVars: vi.fn((s) => s),
    default: vi.fn(),
  };

  const Docker = vi.fn(function Docker(conn) {
    return {
      listContainers: vi.fn(async () => state.dockerContainersByServer[conn?.serverName] ?? state.dockerContainers),
      listServices: vi.fn(async () => state.dockerServicesByServer[conn?.serverName] ?? state.dockerContainers),
    };
  });

  const dockerCfg = {
    default: vi.fn((serverName) => ({ conn: { serverName } })),
  };

  const kubeCfg = {
    getKubeConfig: vi.fn(() => state.kubeConfig),
  };

  const kubeApi = {
    listIngress: vi.fn(async () => []),
    listTraefikIngress: vi.fn(async () => []),
    listHttpRoute: vi.fn(async () => []),
    isDiscoverable: vi.fn(() => true),
    constructedServiceFromResource: vi.fn(async () => state.kubeServices.shift()),
  };

  return { state, fs, yaml, config, Docker, dockerCfg, kubeCfg, kubeApi };
});

vi.mock("fs", () => ({
  promises: fs,
}));

vi.mock("utils/config/yaml", () => ({ loadYaml: yaml.load }));

vi.mock("utils/config/config", () => config);
vi.mock("dockerode", () => ({ default: Docker }));
vi.mock("utils/config/docker", () => dockerCfg);
vi.mock("utils/config/kubernetes", () => kubeCfg);
vi.mock("utils/kubernetes/export", () => ({ default: kubeApi }));
const { servicesFromKomodo } = vi.hoisted(() => ({ servicesFromKomodo: vi.fn(async () => []) }));
vi.mock("utils/komodo/docker", () => ({ servicesFromKomodo }));
const { servicesFromBeszel } = vi.hoisted(() => ({ servicesFromBeszel: vi.fn(async () => []) }));
vi.mock("utils/beszel/discovery", () => ({ servicesFromBeszel }));

vi.mock("utils/logger", () => ({
  // Keep a stable logger instance so tests don't depend on module re-imports.
  default: vi.fn(() => state.logger),
}));

describe("utils/config/service-helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.servicesYaml = null;
    state.dockerYaml = null;
    state.dockerContainers = [];
    state.dockerContainersByServer = {};
    state.dockerServicesByServer = {};
    state.kubeConfig = null;
    state.kubeServices = [];
    config.getSettings.mockReturnValue({ instanceName: undefined });
  });

  it("servicesFromConfig returns [] when services.yaml is empty", async () => {
    state.servicesYaml = null;

    const mod = await import("./service-helpers");
    expect(await mod.servicesFromConfig()).toEqual([]);
  });

  it("containersFromConfig returns an empty set when services.yaml is empty", async () => {
    state.servicesYaml = null;

    const mod = await import("./service-helpers");
    expect(await mod.containersFromConfig("local")).toEqual(new Set());
  });

  it("containersFromConfig only returns containers for the requested server", async () => {
    state.servicesYaml = [
      { Group: [{ App: { container: "app", server: "local" } }, { Other: { container: "other", server: "remote" } }] },
    ];

    const mod = await import("./service-helpers");
    expect(await mod.containersFromConfig("local")).toEqual(new Set(["app"]));
    expect(await mod.containersFromConfig("remote")).toEqual(new Set(["other"]));
  });

  it("containersFromConfig maps a service without a server to the default connection", async () => {
    state.servicesYaml = [{ Group: [{ App: { container: "app" } }] }];

    const mod = await import("./service-helpers");
    expect(await mod.containersFromConfig("")).toEqual(new Set(["app"]));
    expect(await mod.containersFromConfig(undefined)).toEqual(new Set(["app"]));
    expect(await mod.containersFromConfig("local")).toEqual(new Set());
  });

  it("containersFromConfig recurses into nested groups", async () => {
    state.servicesYaml = [
      {
        Main: [
          { Child: [{ Deep: { container: "deep", server: "local" } }] },
          { Root: { container: "top", server: "local" } },
        ],
      },
    ];

    const mod = await import("./service-helpers");
    expect(await mod.containersFromConfig("local")).toEqual(new Set(["top", "deep"]));
  });

  it("containersFromConfig includes docker widget containers in both widget and widgets forms", async () => {
    state.servicesYaml = [
      {
        Group: [
          { WidgetOnly: { widget: { type: "docker", container: "widgetapp", server: "local" } } },
          {
            WithArray: {
              container: "app",
              server: "local",
              widgets: [
                { type: "docker", container: "sidecar", server: "local" },
                { type: "docker", container: "elsewhere", server: "remote" },
              ],
            },
          },
        ],
      },
    ];

    const mod = await import("./service-helpers");
    expect(await mod.containersFromConfig("local")).toEqual(new Set(["widgetapp", "app", "sidecar"]));
  });

  it("containersFromConfig ignores non docker widgets that carry a container field", async () => {
    state.servicesYaml = [
      { Group: [{ App: { widget: { type: "portainer", container: "sneaky", server: "local" } } }] },
    ];

    const mod = await import("./service-helpers");
    expect(await mod.containersFromConfig("local")).toEqual(new Set());
  });

  it("homepageLabelValue strips the prefix and honors instance scoping", async () => {
    const mod = await import("./service-helpers");

    expect(mod.homepageLabelValue("com.docker.compose.project", "foo")).toBeNull();
    expect(mod.homepageLabelValue("homepage.name", undefined)).toBe("name");
    expect(mod.homepageLabelValue("homepage.instance.foo.name", "foo")).toBe("name");
    expect(mod.homepageLabelValue("homepage.instance.bar.name", "foo")).toBeNull();
    expect(mod.homepageLabelValue("homepage.instance.bar.name", undefined)).toBeNull();
  });

  it("hasHomepageLabels reports whether a container opts in for this instance", async () => {
    const mod = await import("./service-helpers");

    expect(mod.hasHomepageLabels(undefined, "foo")).toBe(false);
    expect(mod.hasHomepageLabels({}, "foo")).toBe(false);
    expect(mod.hasHomepageLabels({ "com.docker.compose.project": "x" }, "foo")).toBe(false);
    expect(mod.hasHomepageLabels({ "homepage.name": "X" }, undefined)).toBe(true);
    expect(mod.hasHomepageLabels({ "homepage.instance.foo.name": "X" }, "foo")).toBe(true);
    expect(mod.hasHomepageLabels({ "homepage.instance.bar.name": "X" }, "foo")).toBe(false);
  });

  it("servicesFromDocker skips containers without labels instead of failing the whole server", async () => {
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainersByServer["docker-local"] = [
      { Names: ["/nolabels"] },
      { Names: ["/labelled"], Labels: { "homepage.group": "G", "homepage.name": "Svc" } },
    ];

    const mod = await import("./service-helpers");
    const discovered = await mod.servicesFromDocker();

    expect(discovered).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "G",
          services: [expect.objectContaining({ name: "Svc", container: "labelled" })],
        }),
      ]),
    );
  });

  it("servicesFromDocker merges Komodo services and lets docker.yaml names take precedence", async () => {
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainersByServer["docker-local"] = [
      { Names: ["/local"], Labels: { "homepage.group": "G", "homepage.name": "Local" } },
    ];
    servicesFromKomodo.mockResolvedValueOnce([
      { server: "nas", services: [{ name: "Remote", group: "G", container: "remote", server: "nas" }] },
      { server: "cluster", services: [{ name: "Swarm", group: "Other", container: "stack_web", server: "cluster" }] },
    ]);

    const mod = await import("./service-helpers");
    const discovered = await mod.servicesFromDocker();

    expect(servicesFromKomodo).toHaveBeenCalledWith(new Set(["docker-local"]));
    expect(discovered).toEqual([
      {
        name: "G",
        services: [
          expect.objectContaining({ name: "Local", container: "local", server: "docker-local" }),
          expect.objectContaining({ name: "Remote", container: "remote", server: "nas" }),
        ],
      },
      { name: "Other", services: [expect.objectContaining({ name: "Swarm", server: "cluster" })] },
    ]);
  });

  it("servicesFromDocker still discovers Komodo services when docker.yaml is empty", async () => {
    state.dockerYaml = null;
    servicesFromKomodo.mockResolvedValueOnce([
      { server: "nas", services: [{ name: "Remote", group: "G", container: "remote", server: "nas" }] },
    ]);

    const mod = await import("./service-helpers");
    expect(await mod.servicesFromDocker()).toEqual([
      { name: "G", services: [expect.objectContaining({ name: "Remote", server: "nas" })] },
    ]);
  });

  it("serviceFromLabels builds a service from homepage labels", async () => {
    const mod = await import("./service-helpers");

    expect(
      mod.serviceFromLabels(
        { "homepage.group": "G", "homepage.name": "App", "homepage.widget.version": "2" },
        "/app",
        "nas",
        undefined,
      ),
    ).toEqual({
      container: "app",
      server: "nas",
      weight: 0,
      type: "service",
      group: "G",
      name: "App",
      widget: { version: 2 },
    });
    expect(mod.serviceFromLabels({ other: "x" }, "app", "nas")).toBeNull();
    expect(mod.serviceFromLabels({ "homepage.name": "App" }, "app", "nas")).toBeNull();
  });

  it("serviceFromLabels reports a container missing name or group once an hour, not on every call", async () => {
    const mod = await import("./service-helpers");
    state.logger.error.mockClear();
    vi.useFakeTimers();

    mod.serviceFromLabels({ "homepage.group": "G" }, "group-only", "nas");
    mod.serviceFromLabels({ "homepage.group": "G" }, "group-only", "nas");
    mod.serviceFromLabels({ "homepage.group": "G" }, "group-only", "other");
    expect(state.logger.error).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    mod.serviceFromLabels({ "homepage.group": "G" }, "group-only", "nas");
    vi.useRealTimers();
    expect(state.logger.error).toHaveBeenCalledTimes(3);
  });

  it("serviceFromLabels replaces {{server}} with the server's name", async () => {
    const mod = await import("./service-helpers");

    expect(
      mod.serviceFromLabels(
        { "homepage.group": "{{server}} Infra", "homepage.name": "Caddy", "homepage.href": "https://{{server}}.lan" },
        "/caddy",
        "nexus",
      ),
    ).toEqual(expect.objectContaining({ group: "nexus Infra", href: "https://nexus.lan", server: "nexus" }));
  });

  describe("labelMappings", () => {
    const labelMappings = {
      name: ["glance.name", "org.opencontainers.image.title"],
      "homepage.group": "com.docker.compose.project",
      href: ["glance.url"],
    };

    it("skips values left with Unraid placeholders and reads {{container}} as the container's name", async () => {
      const mod = await import("./service-helpers");
      const mappings = {
        name: ["homepage.title", "{{container}}"],
        href: ["net.unraid.docker.webui", "glance.url"],
        icon: "net.unraid.docker.icon",
      };

      expect(
        mod.mappedHomepageLabels(
          {
            "net.unraid.docker.webui": "http://[IP]:[PORT:9696]",
            "glance.url": "https://prowlarr.example.com",
            "net.unraid.docker.icon": "https://example.com/prowlarr.png",
          },
          undefined,
          mappings,
          "/prowlarr",
        ),
      ).toEqual({
        "homepage.name": "prowlarr",
        "homepage.href": "https://prowlarr.example.com",
        "homepage.icon": "https://example.com/prowlarr.png",
      });
      expect(
        mod.mappedHomepageLabels({ "net.unraid.docker.webui": "https://seerr.example.com" }, undefined, mappings),
      ).toEqual({ "homepage.href": "https://seerr.example.com" });
    });

    it("names a container labelled only with a group after the container", async () => {
      const mod = await import("./service-helpers");

      expect(
        mod.serviceFromLabels({ "homepage.group": "Auth" }, "/authentik-worker", "raven", undefined, {
          name: "{{container}}",
        }),
      ).toEqual(expect.objectContaining({ name: "authentik-worker", group: "Auth" }));
      expect(
        mod.hasHomepageLabels(
          { "glance.group": "G" },
          undefined,
          { name: "{{container}}", group: "glance.group" },
          "/app",
        ),
      ).toBe(true);
    });

    it("takes the first mapped label present for each homepage label", async () => {
      const mod = await import("./service-helpers");

      expect(
        mod.mappedHomepageLabels(
          {
            "glance.name": "",
            "org.opencontainers.image.title": "Image Title",
            "com.docker.compose.project": "media",
          },
          undefined,
          labelMappings,
        ),
      ).toEqual({ "homepage.name": "Image Title", "homepage.group": "media" });
    });

    it("prefers a source listed earlier", async () => {
      const mod = await import("./service-helpers");

      expect(
        mod.mappedHomepageLabels(
          { "glance.name": "Glance", "org.opencontainers.image.title": "Image Title" },
          undefined,
          labelMappings,
        ),
      ).toEqual({ "homepage.name": "Glance" });
    });

    it("never overrides an explicit homepage label, including one for this instance", async () => {
      const mod = await import("./service-helpers");
      const labels = {
        "homepage.name": "Explicit",
        "homepage.instance.public.group": "Public",
        "glance.name": "Glance",
        "com.docker.compose.project": "media",
      };

      expect(mod.mappedHomepageLabels(labels, "public", labelMappings)).toEqual({});
      expect(mod.mappedHomepageLabels(labels, "other", labelMappings)).toEqual({ "homepage.group": "media" });
    });

    it("maps nothing without mappings", async () => {
      const mod = await import("./service-helpers");

      expect(mod.mappedHomepageLabels({ "glance.name": "Glance" }, undefined, undefined)).toEqual({});
      expect(mod.mappedHomepageLabels(undefined, undefined, labelMappings)).toEqual({});
    });

    it("counts mapped labels as homepage labels only when they make a complete service", async () => {
      const mod = await import("./service-helpers");

      expect(mod.hasHomepageLabels({ "glance.name": "A" }, undefined, labelMappings)).toBe(false);
      expect(
        mod.hasHomepageLabels({ "glance.name": "A", "com.docker.compose.project": "media" }, undefined, labelMappings),
      ).toBe(true);
      expect(mod.hasHomepageLabels({ "homepage.href": "x" }, undefined, labelMappings)).toBe(true);
    });

    it("builds a service from mapped labels and quietly skips incomplete ones", async () => {
      const mod = await import("./service-helpers");

      expect(
        mod.serviceFromLabels(
          { "glance.name": "App", "com.docker.compose.project": "media", "glance.url": "https://app" },
          "app",
          "nas",
          undefined,
          labelMappings,
        ),
      ).toEqual({
        container: "app",
        server: "nas",
        weight: 0,
        type: "service",
        name: "App",
        group: "media",
        href: "https://app",
      });

      expect(mod.serviceFromLabels({ "glance.name": "App" }, "app", "nas", undefined, labelMappings)).toBeNull();
      expect(state.logger.error).not.toHaveBeenCalled();

      expect(mod.serviceFromLabels({ "homepage.name": "App" }, "explicit", "nas", undefined, labelMappings)).toBeNull();
      expect(state.logger.error).toHaveBeenCalledTimes(1);
    });

    it("servicesFromDocker applies labelMappings from settings", async () => {
      config.getSettings.mockReturnValue({ labelMappings });
      state.dockerYaml = { "docker-local": {} };
      state.dockerContainersByServer["docker-local"] = [
        { Names: ["/app"], Labels: { "glance.name": "App", "com.docker.compose.project": "media" } },
      ];

      const mod = await import("./service-helpers");
      expect(await mod.servicesFromDocker()).toEqual([
        { name: "media", services: [expect.objectContaining({ name: "App", container: "app" })] },
      ]);
    });
  });

  it("servicesFromDocker returns [] when docker.yaml is empty", async () => {
    state.dockerYaml = null;

    const mod = await import("./service-helpers");
    expect(await mod.servicesFromDocker()).toEqual([]);
  });

  it("servicesFromDocker tolerates non-array container responses from Docker", async () => {
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainersByServer["docker-local"] = Buffer.from("bad docker response");

    const mod = await import("./service-helpers");
    const discovered = await mod.servicesFromDocker();

    expect(discovered).toEqual([]);
  });

  it("servicesFromConfig parses nested groups, assigns default weights, and skips invalid entries", async () => {
    state.servicesYaml = [
      {
        Main: [
          {
            Child: [{ SvcA: { icon: "a" } }, { SvcB: { icon: "b", weight: 5 } }],
          },
          { SvcRoot: { icon: "r" } },
          { BadSvc: null },
        ],
      },
    ];

    const mod = await import("./service-helpers");
    const groups = await mod.servicesFromConfig();

    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("Main");
    expect(groups[0].type).toBe("group");

    // Root services live on the group; child groups are nested.
    expect(groups[0].services.map((s) => ({ name: s.name, weight: s.weight }))).toEqual([
      { name: "SvcRoot", weight: 100 },
    ]);
    expect(groups[0].groups).toHaveLength(1);
    expect(groups[0].groups[0].name).toBe("Child");
    expect(groups[0].groups[0].services.map((s) => ({ name: s.name, weight: s.weight }))).toEqual([
      { name: "SvcA", weight: 100 },
      { name: "SvcB", weight: 5 },
    ]);

    expect(state.logger.warn).toHaveBeenCalled();
  });

  it("cleanServiceGroups normalizes weights, moves widget->widgets, and parses per-widget settings", async () => {
    const mod = await import("./service-helpers");
    const { cleanServiceGroups } = mod;

    const rawGroups = [
      {
        name: "Group",
        services: [
          {
            name: "svc",
            showStats: "true",
            weight: "not-a-number",
            widgets: [
              // Invalid fields/highlight should be dropped with a log message.
              { type: "iframe", fields: "{bad}", highlight: "{bad}", src: "https://example.com" },
              // Type-specific boolean parsing.
              { type: "portainer", kubernetes: "true" },
              { type: "deluge", enableLeechProgress: "true", enableLeechSize: "false" },
            ],
            // `widget` is appended after the `widgets` array.
            widget: {
              type: "glances",
              metric: "cpu",
              chart: false,
              version: "3",
              refreshInterval: 1500,
              pointsLimit: 10,
              diskUnits: "gb",
              chartMin: 0,
              chartMax: 100,
              fields: '["cpu"]',
              highlight: '{"level":"warning"}',
              hideErrors: true,
            },
          },
          {
            name: "svc2",
            weight: {},
            widget: { type: "openwrt", interfaceName: "eth0" },
          },
          {
            name: "svc3",
            weight: "7",
            widget: { type: "frigate", enableRecentEvents: true },
          },
        ],
        groups: [],
      },
    ];

    const cleaned = cleanServiceGroups(rawGroups);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].type).toBe("group");
    expect(cleaned[0].services).toHaveLength(3);

    const svc = cleaned[0].services[0];
    expect(svc.showStats).toBe(true);
    expect(svc.weight).toBe(0);
    expect(svc.widgets).toHaveLength(4);

    // The last widget is the appended `widget` entry; it should carry service metadata.
    const glancesWidget = svc.widgets[3];
    expect(glancesWidget.type).toBe("glances");
    expect(glancesWidget.service_group).toBe("Group");
    expect(glancesWidget.service_name).toBe("svc");
    expect(glancesWidget.index).toBe(3);
    expect(glancesWidget.hide_errors).toBe(true);
    expect(glancesWidget.fields).toEqual(["cpu"]);
    expect(glancesWidget.highlight).toEqual({ level: "warning" });
    expect(glancesWidget.chart).toBe(false);
    expect(glancesWidget.chartMin).toBe(0);
    expect(glancesWidget.chartMax).toBe(100);
    expect(glancesWidget.version).toBe(3);

    // Type-specific parsing for other widgets.
    expect(svc.widgets[1].kubernetes).toBe(true);
    expect(svc.widgets[2].enableLeechProgress).toBe(true);
    expect(svc.widgets[2].enableLeechSize).toBe(false);

    const svc2 = cleaned[0].services[1];
    expect(svc2.weight).toBe(0);
    expect(svc2.widgets).toHaveLength(1);
    expect(svc2.widgets[0]).toEqual(
      expect.objectContaining({
        type: "openwrt",
        interfaceName: "eth0",
        service_group: "Group",
        service_name: "svc2",
        index: 0,
      }),
    );

    const svc3 = cleaned[0].services[2];
    expect(svc3.weight).toBe(7);
    expect(svc3.widgets[0]).toEqual(expect.objectContaining({ type: "frigate", enableRecentEvents: true }));

    expect(state.logger.error).toHaveBeenCalled();
  });

  it("cleanServiceGroups keeps Beszel metric options only for metric widgets", async () => {
    const { cleanServiceGroups } = await import("./service-helpers");

    const cleaned = cleanServiceGroups([
      {
        name: "Core",
        services: [
          {
            name: "metric",
            widgets: [
              {
                type: "beszel",
                systemId: "nas",
                metric: "network:eth0",
                refreshInterval: 30000,
                pointsLimit: 30,
                chartMin: 0,
                chartMax: 10,
              },
              { type: "beszel", systemId: "nas", metric: "cpu", chart: false },
              { type: "beszel", systemId: "nas", refreshInterval: 30000 },
            ],
          },
        ],
      },
    ]);

    const [network, cpu, summary] = cleaned[0].services[0].widgets;
    expect(network).toMatchObject({
      metric: "network:eth0",
      chart: true,
      refreshInterval: 30000,
      pointsLimit: 30,
      chartMin: 0,
      chartMax: 10,
    });
    expect(cpu).toMatchObject({ metric: "cpu", chart: false });
    expect(summary.metric).toBeUndefined();
    expect(summary.chart).toBeUndefined();
  });

  it("cleanServiceGroups applies widget-type specific mappings for commonly used widgets", async () => {
    const mod = await import("./service-helpers");
    const { cleanServiceGroups } = mod;

    const rawGroups = [
      {
        name: "Core",
        services: [
          {
            name: "svc",
            weight: 100,
            widgets: [
              { type: "azuredevops", userEmail: "u@example.com", repositoryId: "r" },
              { type: "beszel", version: "2", systemId: "sys" },
              { type: "pulse", version: "2" },
              { type: "coinmarketcap", currency: "USD", symbols: "BTC", slugs: "bitcoin", defaultinterval: "1d" },
              { type: "crowdsec", limit24h: "true" },
              { type: "docker", server: "docker-local", container: "c1" },
              { type: "unifi", site: "Home" },
              { type: "proxmox", node: "pve" },
              { type: "proxmoxbackupserver", datastore: "ds" },
              { type: "komodo", showSummary: "true", showStacks: "false" },
              { type: "kubernetes", namespace: "default", app: "app", podSelector: "app=test" },
              {
                type: "iframe",
                src: "https://example.com",
                allowFullscreen: true,
                allowPolicy: "geolocation",
                allowScrolling: false,
                classes: "x",
                loadingStrategy: "lazy",
                referrerPolicy: "no-referrer",
                refreshInterval: 1000,
              },
              { type: "qbittorrent", enableLeechProgress: "true", enableLeechSize: "true" },
              { type: "opnsense", wan: "wan1" },
              { type: "emby", enableBlocks: "true", enableNowPlaying: "false", enableMediaControl: "true" },
              { type: "tautulli", expandOneStreamToTwoRows: "true", showEpisodeNumber: "true", enableUser: "true" },
              { type: "radarr", enableQueue: "true" },
              { type: "truenas", enablePools: "true", nasType: "scale" },
              { type: "qnap", volume: "vol1" },
              { type: "qui", instance: 2 },
              { type: "dispatcharr", enableActiveStreams: "true" },
              { type: "gamedig", gameToken: "t" },
              { type: "kopia", snapshotHost: "h", snapshotPath: "/p" },
              { type: "glances", version: "4", metric: "cpu", refreshInterval: 2000, pointsLimit: 5, diskUnits: "gb" },
              { type: "mjpeg", stream: "s", fit: "contain" },
              { type: "openmediavault", method: "foo.bar" },
              { type: "customapi", mappings: { x: 1 }, display: { y: 2 }, refreshInterval: 5000 },
              {
                type: "calendar",
                integrations: [],
                firstDayInWeek: "monday",
                view: "agenda",
                maxEvents: 10,
                previousDays: 2,
                showTime: true,
                timezone: "UTC",
              },
              { type: "dockhand", environment: "prod" },
              { type: "hdhomerun", tuner: 1 },
              { type: "healthchecks", uuid: "u" },
              { type: "speedtest", bitratePrecision: "3", version: "1" },
              { type: "stocks", watchlist: "AAPL", showUSMarketStatus: true },
              {
                type: "tracearr",
                expandOneStreamToTwoRows: "true",
                showEpisodeNumber: "true",
                enableUser: "true",
                view: "both",
              },
              { type: "wgeasy", threshold: "10", version: "1" },
              { type: "technitium", range: "24h" },
              { type: "lubelogger", vehicleID: "12" },
              { type: "vikunja", enableTaskList: true, version: "1" },
              { type: "prometheusmetric", metrics: [], refreshInterval: 2500 },
              { type: "spoolman", spoolIds: [1, 2] },
              { type: "jellystat", days: "7" },
              { type: "grafana", alerts: [] },
              { type: "unraid", pool1: "a", pool2: "b", pool3: "c", pool4: "d" },
              { type: "yourspotify", interval: "daily" },
            ],
          },
        ],
        groups: [],
      },
    ];

    const cleaned = cleanServiceGroups(rawGroups);
    const widgets = cleaned[0].services[0].widgets;

    expect(widgets.find((w) => w.type === "azuredevops")).toEqual(
      expect.objectContaining({ userEmail: "u@example.com", repositoryId: "r" }),
    );
    expect(widgets.find((w) => w.type === "beszel")).toEqual(expect.objectContaining({ version: 2, systemId: "sys" }));
    expect(widgets.find((w) => w.type === "pulse")).toEqual(expect.objectContaining({ version: 2 }));
    expect(widgets.find((w) => w.type === "crowdsec")).toEqual(expect.objectContaining({ limit24h: true }));
    expect(widgets.find((w) => w.type === "docker")).toEqual(
      expect.objectContaining({ server: "docker-local", container: "c1" }),
    );
    expect(widgets.find((w) => w.type === "komodo")).toEqual(
      expect.objectContaining({ showSummary: true, showStacks: false }),
    );
    expect(widgets.find((w) => w.type === "kubernetes")).toEqual(
      expect.objectContaining({ namespace: "default", app: "app", podSelector: "app=test" }),
    );
    expect(widgets.find((w) => w.type === "qnap")).toEqual(expect.objectContaining({ volume: "vol1" }));
    expect(widgets.find((w) => w.type === "qui")).toEqual(expect.objectContaining({ instance: 2 }));
    expect(widgets.find((w) => w.type === "speedtest")).toEqual(
      expect.objectContaining({ bitratePrecision: 3, version: 1 }),
    );
    expect(widgets.find((w) => w.type === "tracearr")).toEqual(
      expect.objectContaining({
        expandOneStreamToTwoRows: true,
        showEpisodeNumber: true,
        enableUser: true,
        view: "both",
      }),
    );
    expect(widgets.find((w) => w.type === "jellystat")).toEqual(expect.objectContaining({ days: 7 }));
    expect(widgets.find((w) => w.type === "lubelogger")).toEqual(expect.objectContaining({ vehicleID: 12 }));
  });

  it("cleanServiceGroups removes calendar integration urls from frontend widget payload", async () => {
    const mod = await import("./service-helpers");
    const { cleanServiceGroups } = mod;

    const rawGroups = [
      {
        name: "Core",
        services: [
          {
            name: "Calendar",
            weight: 100,
            widgets: [
              {
                type: "calendar",
                integrations: [
                  {
                    type: "ical",
                    name: "EPL Fixtures",
                    url: "https://calendar.google.com/calendar/ical/example/public/basic.ics",
                    color: "purple",
                  },
                ],
              },
            ],
          },
        ],
        groups: [],
      },
    ];

    const cleaned = cleanServiceGroups(rawGroups);
    const calendarWidget = cleaned[0].services[0].widgets[0];
    expect(calendarWidget.integrations).toEqual([
      {
        type: "ical",
        name: "EPL Fixtures",
        color: "purple",
      },
    ]);
  });

  it("cleanServiceGroups keeps feed layout and drops server-side options", async () => {
    const mod = await import("./service-helpers");
    const { cleanServiceGroups } = mod;

    const rawGroups = [
      {
        name: "Core",
        services: [
          {
            name: "News",
            widgets: [
              {
                type: "feed",
                url: "https://example.com/feed.xml?token=secret",
                maxItems: 3,
                images: false,
                layout: "grid",
              },
            ],
          },
        ],
        groups: [],
      },
    ];

    const feedWidget = cleanServiceGroups(rawGroups)[0].services[0].widgets[0];
    expect(feedWidget).toEqual(expect.objectContaining({ type: "feed", layout: "grid" }));
    expect(feedWidget).not.toHaveProperty("url");
    expect(feedWidget).not.toHaveProperty("maxItems");
    expect(feedWidget).not.toHaveProperty("images");
  });

  it("findGroupByName deep-searches and annotates parent", async () => {
    const mod = await import("./service-helpers");
    const { findGroupByName } = mod;

    const groups = [
      {
        name: "Parent",
        groups: [{ name: "Child", services: [], groups: [] }],
        services: [],
      },
    ];

    const found = findGroupByName(groups, "Child");
    expect(found.name).toBe("Child");
    expect(found.parent).toBe("Parent");
  });

  it("getServiceItem prefers configured services over docker/kubernetes", async () => {
    // Service present in config -> should return early (no Docker init).
    state.servicesYaml = [{ G: [{ S: { icon: "x" } }] }];

    const mod = await import("./service-helpers");
    const serviceItem = await mod.getServiceItem("G", "S");

    expect(serviceItem).toEqual(expect.objectContaining({ name: "S", type: "service", icon: "x" }));
    expect(Docker).not.toHaveBeenCalled();
    expect(kubeCfg.getKubeConfig).not.toHaveBeenCalled();
  });

  it("getServiceItem falls back to docker then kubernetes", async () => {
    const mod = await import("./service-helpers");

    // Miss in config, hit in Docker.
    state.servicesYaml = [{ G: [{ Other: { icon: "nope" } }] }];
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainers = [
      {
        Names: ["/c1"],
        Labels: {
          "homepage.group": "G",
          "homepage.name": "S",
        },
      },
    ];

    expect(await mod.getServiceItem("G", "S")).toEqual(
      expect.objectContaining({ name: "S", server: "docker-local", container: "c1" }),
    );

    // Miss in config, miss in Docker, hit in Kubernetes.
    vi.resetModules();
    state.servicesYaml = [{ G: [{ Other: { icon: "nope" } }] }];
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainers = [];
    state.kubeConfig = {}; // truthy => proceed
    state.kubeServices = [{ name: "S", group: "G", type: "service" }];
    kubeApi.listIngress.mockResolvedValueOnce([{}]);

    const mod2 = await import("./service-helpers");
    expect(await mod2.getServiceItem("G", "S")).toEqual(expect.objectContaining({ name: "S", type: "service" }));
  });

  it("getServiceItem tells nested groups of the same name apart by their path", async () => {
    state.servicesYaml = [
      { Auth: [{ Main: [{ Authentik: { icon: "auth" } }] }] },
      { Media: [{ Main: [{ Jellyfin: { icon: "media" } }] }] },
    ];

    const mod = await import("./service-helpers");

    expect(await mod.getServiceItem("Media/Main", "Jellyfin")).toEqual(expect.objectContaining({ icon: "media" }));
    expect(await mod.getServiceItem("Auth/Main", "Authentik")).toEqual(expect.objectContaining({ icon: "auth" }));
    // older pages send only the group name
    expect(await mod.getServiceItem("Main", "Authentik")).toEqual(expect.objectContaining({ icon: "auth" }));
  });

  it("getServiceItem finds a discovered service at the nested path the page shows it in", async () => {
    state.servicesYaml = [{ Top: [{ Child: [{ Other: { icon: "x" } }] }] }];
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainers = [{ Names: ["/c1"], Labels: { "homepage.group": "Child", "homepage.name": "S" } }];

    const mod = await import("./service-helpers");

    expect(await mod.getServiceItem("Top/Child", "S")).toEqual(
      expect.objectContaining({ name: "S", server: "docker-local", container: "c1" }),
    );
  });

  it("getServiceItem finds a discovered service in the nested group its label names", async () => {
    config.getSettings.mockReturnValue({ nestedGroupSeparator: "/" });
    state.servicesYaml = [];
    state.dockerYaml = { "docker-local": {} };
    state.dockerContainers = [
      { Names: ["/kuma"], Labels: { "homepage.group": "Docker/UptimeKuma", "homepage.name": "Uptime Kuma" } },
    ];

    const mod = await import("./service-helpers");

    expect(await mod.getServiceItem("Docker/UptimeKuma", "Uptime Kuma")).toEqual(
      expect.objectContaining({ container: "kuma" }),
    );
  });

  it("getServiceItem finds a discovered Beszel system with its widget", async () => {
    state.servicesYaml = [];
    state.dockerYaml = {};
    servicesFromBeszel.mockResolvedValueOnce([
      {
        name: "Servers",
        services: [{ name: "nas", widget: { type: "beszel", url: "http://beszel", key: "token", systemId: "nas" } }],
        groups: [],
      },
    ]);

    const mod = await import("./service-helpers");

    expect(await mod.default("Servers", "nas")).toEqual(expect.objectContaining({ key: "token", systemId: "nas" }));
  });

  it("getServiceItem returns false when the service cannot be found anywhere", async () => {
    state.servicesYaml = null;
    state.dockerYaml = null;
    state.kubeConfig = null;

    const mod = await import("./service-helpers");
    expect(await mod.getServiceItem("MissingGroup", "MissingService")).toBe(false);
  });

  it("getServiceWidget returns false when the widget cannot be found", async () => {
    state.servicesYaml = null;
    state.dockerYaml = null;
    state.kubeConfig = null;

    const mod = await import("./service-helpers");
    expect(await mod.default("MissingGroup", "MissingService", 0)).toBe(false);
  });

  it("getServiceWidget returns widget or widgets[index]", async () => {
    state.servicesYaml = [
      {
        G: [
          {
            S: { widget: { id: "single" }, widgets: [{ id: "w0" }, { id: "w1" }] },
          },
        ],
      },
    ];

    const mod = await import("./service-helpers");

    expect(await mod.default("G", "S", -1)).toEqual({ id: "single" });
    expect(await mod.default("G", "S", "1")).toEqual({ id: "w1" });
  });

  it("servicesFromDocker maps homepage labels to groups, filters instance-scoped labels, and parses widget version", async () => {
    config.getSettings.mockReturnValue({ instanceName: "foo" });

    state.dockerYaml = {
      "docker-local": {},
      "docker-swarm": { swarm: true },
    };

    state.dockerContainersByServer["docker-local"] = [
      {
        Names: ["/c1"],
        Labels: {
          "homepage.group": "G",
          "homepage.name": "Svc",
          "homepage.href": "http://svc",
          "homepage.widget.version": "3",
          "homepage.instance.foo.description": "Desc",
          "homepage.instance.bar.description": "Ignore",
        },
      },
      // Missing required labels -> should be skipped with an error.
      {
        Names: ["/bad"],
        Labels: {
          "homepage.group": "G",
        },
      },
    ];

    state.dockerServicesByServer["docker-swarm"] = [
      // Swarm service label format.
      {
        Spec: {
          Name: "swarm1",
          Labels: {
            "homepage.group": "G2",
            "homepage.name": "SwarmSvc",
            "homepage.widgets[0].version": "2",
          },
        },
      },
    ];

    const mod = await import("./service-helpers");
    const discoveredGroups = await mod.servicesFromDocker();

    expect(discoveredGroups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "G",
          services: [
            expect.objectContaining({
              name: "Svc",
              server: "docker-local",
              container: "c1",
              href: "http://svc",
              description: "Desc",
              widget: { version: 3 },
            }),
          ],
        }),
        expect.objectContaining({
          name: "G2",
          services: [
            expect.objectContaining({
              name: "SwarmSvc",
              server: "docker-swarm",
              container: "swarm1",
              widgets: [{ version: 2 }],
            }),
          ],
        }),
      ]),
    );

    // The instance.bar.* labels should be ignored when instanceName=foo.
    expect(JSON.stringify(discoveredGroups)).not.toContain("Ignore");
    expect(state.logger.error).toHaveBeenCalled();
  });

  it("servicesFromDocker tolerates per-server failures and still returns other results", async () => {
    state.dockerYaml = { "docker-a": {}, "docker-b": {} };

    Docker.mockImplementationOnce(() => {
      throw new Error("boom");
    });

    state.dockerContainers = [{ Names: ["/c1"], Labels: { "homepage.group": "G", "homepage.name": "Svc" } }];

    const mod = await import("./service-helpers");
    const discoveredGroups = await mod.servicesFromDocker();

    expect(discoveredGroups).toEqual([
      { name: "G", services: [expect.objectContaining({ name: "Svc", container: "c1" })] },
    ]);
    expect(["docker-a", "docker-b"]).toContain(discoveredGroups[0].services[0].server);
    expect(state.logger.error).toHaveBeenCalled();
  });

  it("servicesFromKubernetes returns [] when kubernetes is not configured", async () => {
    state.kubeConfig = null;

    const mod = await import("./service-helpers");
    expect(await mod.servicesFromKubernetes()).toEqual([]);
  });

  it("servicesFromKubernetes maps discoverable resources into service groups", async () => {
    config.getSettings.mockReturnValue({ instanceName: "foo" });
    state.kubeConfig = {}; // truthy
    kubeApi.listIngress.mockResolvedValueOnce([{ kind: "Ingress" }]);
    kubeApi.isDiscoverable.mockReturnValueOnce(true);
    state.kubeServices = [{ name: "S", group: "G", type: "service", href: "http://k" }];

    const mod = await import("./service-helpers");
    const groups = await mod.servicesFromKubernetes();

    expect(groups).toEqual([
      {
        name: "G",
        services: [{ name: "S", type: "service", href: "http://k" }],
      },
    ]);
    expect(kubeApi.isDiscoverable).toHaveBeenCalledWith({ kind: "Ingress" }, "foo");
  });

  it("servicesFromKubernetes logs and rethrows unexpected errors", async () => {
    state.kubeConfig = {}; // truthy
    kubeApi.listIngress.mockRejectedValueOnce(new Error("boom"));

    const mod = await import("./service-helpers");
    await expect(mod.servicesFromKubernetes()).rejects.toThrow("boom");
    expect(state.logger.error).toHaveBeenCalled();
  });
});
