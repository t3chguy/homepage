import { promises as fs } from "fs";
import path from "path";

import Docker from "dockerode";

import { servicesFromBeszel } from "utils/beszel/discovery";
import checkAndCopyConfig, { CONF_DIR, getSettings, substituteEnvironmentVars } from "utils/config/config";
import getDockerArguments from "utils/config/docker";
import { getKubeConfig } from "utils/config/kubernetes";
import { findGroupByPath, mergeServiceGroups } from "utils/config/service-groups";
import * as shvl from "utils/config/shvl";
import { loadYaml } from "utils/config/yaml";
import { servicesFromKomodo } from "utils/komodo/docker";
import kubernetes from "utils/kubernetes/export";
import createLogger from "utils/logger";
import { parseVersionForUrl } from "utils/proxy/api-helpers";

const logger = createLogger("service-helpers");

function parseServicesToGroups(services) {
  if (!services) {
    return [];
  }

  // map easy to write YAML objects into easy to consume JS arrays
  return services.map((serviceGroup) => {
    const name = Object.keys(serviceGroup)[0];
    let groups = [];
    const serviceGroupServices = [];
    serviceGroup[name].forEach((entries) => {
      const entryName = Object.keys(entries)[0];
      if (!entries[entryName]) {
        logger.warn(`Error parsing service "${entryName}" from config. Ensure required fields are present.`);
        return;
      }
      if (Array.isArray(entries[entryName])) {
        groups = groups.concat(parseServicesToGroups([{ [entryName]: entries[entryName] }]));
      } else {
        serviceGroupServices.push({
          name: entryName,
          ...entries[entryName],
          weight: entries[entryName].weight ?? (serviceGroupServices.length + 1) * 100, // default weight
          type: "service",
        });
      }
    });
    return {
      name,
      type: "group",
      services: serviceGroupServices,
      groups,
    };
  });
}

export async function servicesFromConfig() {
  checkAndCopyConfig("services.yaml");

  const servicesYaml = path.join(CONF_DIR, "services.yaml");
  const rawFileContents = await fs.readFile(servicesYaml, "utf8");
  const fileContents = substituteEnvironmentVars(rawFileContents);
  const services = loadYaml(fileContents);
  return parseServicesToGroups(services);
}

function flattenServices(groups, services = []) {
  groups.forEach((group) => {
    (group.services ?? []).forEach((service) => services.push(service));
    flattenServices(group.groups ?? [], services);
  });
  return services;
}

function dockerWidgets(service) {
  const widgets = service.widget ? [service.widget, ...(service.widgets ?? [])] : (service.widgets ?? []);
  return widgets.filter((widget) => widget?.type === "docker");
}

export async function containersFromConfig(server) {
  const target = server || "";
  const services = flattenServices(await servicesFromConfig());
  // services and docker widgets both carry container + server
  const refs = services.flatMap((service) => [service, ...dockerWidgets(service)]);
  const matching = refs.filter((ref) => ref.container && (ref.server || "") === target);

  return new Set(matching.map((ref) => ref.container));
}

// homepage.foo -> foo, homepage.instance.<this instance>.foo -> foo, another instance -> null
export function homepageLabelValue(label, instanceName) {
  if (!label.startsWith("homepage.")) return null;

  const value = label.replace("homepage.", "");
  if (!value.startsWith("instance.")) return value;
  if (instanceName && value.startsWith(`instance.${instanceName}.`)) {
    return value.replace(`instance.${instanceName}.`, "");
  }

  return null;
}

function hasExplicitHomepageLabels(labels, instanceName) {
  return Object.keys(labels ?? {}).some((label) => homepageLabelValue(label, instanceName) !== null);
}

// an Unraid template value such as http://[IP]:[PORT:8080]/ that only Unraid's UI can fill in
const UNRAID_PLACEHOLDER = /\[(IP|PORT:\d+)\]/;
const CONTAINER_SOURCE = "{{container}}";

function mappingSourceValue(labels, source, containerName) {
  const value = source === CONTAINER_SOURCE ? containerName?.replace(/^\//, "") : labels[source];
  if (typeof value === "string" && UNRAID_PLACEHOLDER.test(value)) return undefined;
  return value;
}

// labelMappings (settings.yaml) fills homepage.* labels a container lacks from other labels:
// { name: ["glance.name", "org.opencontainers.image.title"] } takes the first of those present.
// "{{container}}" as a source is the container's name. Values left with Unraid placeholders are skipped.
// Returns only the mapped homepage.* labels; explicit homepage labels always win.
export function mappedHomepageLabels(labels, instanceName, labelMappings, containerName) {
  if (!labels || !labelMappings || typeof labelMappings !== "object") return {};

  const explicit = new Set(
    Object.keys(labels)
      .map((label) => homepageLabelValue(label, instanceName))
      .filter((value) => value !== null),
  );

  const mapped = {};
  Object.entries(labelMappings).forEach(([target, sources]) => {
    const key = target.replace(/^homepage\./, "");
    if (explicit.has(key)) return;

    const value = []
      .concat(sources ?? [])
      .map((candidate) => mappingSourceValue(labels, candidate, containerName))
      .find(Boolean);
    if (value) mapped[`homepage.${key}`] = value;
  });

  return mapped;
}

export function hasHomepageLabels(labels, instanceName, labelMappings, containerName) {
  if (hasExplicitHomepageLabels(labels, instanceName)) return true;

  // mapped labels alone only count once they make a complete service
  const mapped = mappedHomepageLabels(labels, instanceName, labelMappings, containerName);
  return Boolean(mapped["homepage.name"] && mapped["homepage.group"]);
}

// discovery runs on every page load, so each incomplete container is reported at most once an hour
const INCOMPLETE_LABELS_REPORT_INTERVAL = 60 * 60 * 1000;
const incompleteLabelsReported = new Map(); // `${server}/${container}` -> time reported

function reportIncompleteLabels(serverName, containerName) {
  const key = `${serverName ?? ""}/${containerName}`;
  const now = Date.now();
  if (now - (incompleteLabelsReported.get(key) ?? -Infinity) < INCOMPLETE_LABELS_REPORT_INTERVAL) return;
  incompleteLabelsReported.set(key, now);
  logger.error(
    `Error constructing service using homepage labels for container '${containerName}'. Ensure required labels are present.`,
  );
}

// builds a service from homepage.* labels; null when unlabelled or missing name/group
export function serviceFromLabels(rawLabels, rawContainerName, serverName, instanceName, labelMappings) {
  const containerName = rawContainerName.replace(/^\//, "");
  const labels = { ...rawLabels, ...mappedHomepageLabels(rawLabels, instanceName, labelMappings, containerName) };
  let constructedService = null;

  Object.keys(labels).forEach((label) => {
    const value = homepageLabelValue(label, instanceName);
    if (value === null) return;

    if (!constructedService) {
      constructedService = {
        container: containerName,
        server: serverName,
        weight: 0,
        type: "service",
      };
    }
    // {{server}} is the name of the Docker server, swarm or Komodo server the container was found on
    let substitutedVal = substituteEnvironmentVars(labels[label]);
    if (typeof substitutedVal === "string" && serverName) {
      substitutedVal = substitutedVal.replaceAll("{{server}}", serverName);
    }
    if (value === "widget.version" || /^widgets\[\d+\]\.version$/.test(value)) {
      substitutedVal = parseVersionForUrl(substitutedVal);
    }
    shvl.set(constructedService, value, substitutedVal);
  });

  if (constructedService && (!constructedService.name || !constructedService.group)) {
    // containers that only match labelMappings are skipped quietly, they never opted in
    if (hasExplicitHomepageLabels(rawLabels, instanceName)) {
      reportIncompleteLabels(serverName, containerName);
    }
    return null;
  }

  return constructedService;
}

export async function servicesFromDocker() {
  checkAndCopyConfig("docker.yaml");

  const dockerYaml = path.join(CONF_DIR, "docker.yaml");
  const rawDockerFileContents = await fs.readFile(dockerYaml, "utf8");
  const dockerFileContents = substituteEnvironmentVars(rawDockerFileContents);
  const servers = loadYaml(dockerFileContents) ?? {};

  const { instanceName, labelMappings } = getSettings();

  const serviceServers = await Promise.all(
    Object.keys(servers).map(async (serverName) => {
      try {
        const isSwarm = !!servers[serverName].swarm;
        const docker = new Docker(getDockerArguments(serverName).conn);
        const listProperties = { all: true };
        const containers = await (isSwarm
          ? docker.listServices(listProperties)
          : docker.listContainers(listProperties));

        // bad docker connections can result in a <Buffer ...> object?
        // in any case, this ensures the result is the expected array
        if (!Array.isArray(containers)) {
          return { server: serverName, services: [] };
        }

        const discovered = containers.map((container) => {
          const containerLabels = isSwarm ? shvl.get(container, "Spec.Labels") : container.Labels;
          const containerName = isSwarm ? shvl.get(container, "Spec.Name") : container.Names[0];
          return serviceFromLabels(containerLabels, containerName, serverName, instanceName, labelMappings);
        });

        return { server: serverName, services: discovered.filter((filteredService) => filteredService) };
      } catch (e) {
        logger.error("Error getting services from Docker server '%s': %s", serverName, e);

        // a server failed, but others may succeed
        return { server: serverName, services: [] };
      }
    }),
  );

  // docker.yaml entries take precedence over Komodo servers of the same name
  const komodoServers = await servicesFromKomodo(new Set(Object.keys(servers)));

  const mappedServiceGroups = [];

  [...serviceServers, ...komodoServers].forEach((server) => {
    server.services.forEach((serverService) => {
      let serverGroup = mappedServiceGroups.find((searchedGroup) => searchedGroup.name === serverService.group);
      if (!serverGroup) {
        mappedServiceGroups.push({
          name: serverService.group,
          services: [],
        });
        serverGroup = mappedServiceGroups[mappedServiceGroups.length - 1];
      }

      const { name: serviceName, group: serverServiceGroup, ...pushedService } = serverService;
      const result = {
        name: serviceName,
        ...pushedService,
      };

      serverGroup.services.push(result);
    });
  });

  return mappedServiceGroups;
}

export async function servicesFromKubernetes() {
  const { instanceName } = getSettings();

  checkAndCopyConfig("kubernetes.yaml");

  try {
    const kc = getKubeConfig();
    if (!kc) {
      return [];
    }

    // resource lists
    const [ingressList, traefikIngressList, httpRouteList] = await Promise.all([
      kubernetes.listIngress(),
      kubernetes.listTraefikIngress(),
      kubernetes.listHttpRoute(),
    ]);

    const resources = [...ingressList, ...traefikIngressList, ...httpRouteList];

    /* c8 ignore next 3 -- resources is always an array once the spreads succeed */
    if (!resources) {
      return [];
    }
    const services = await Promise.all(
      resources
        .filter((resource) => kubernetes.isDiscoverable(resource, instanceName))
        .map(async (resource) => kubernetes.constructedServiceFromResource(resource)),
    );

    // map service groups
    const mappedServiceGroups = services.reduce((groups, serverService) => {
      let serverGroup = groups.find((group) => group.name === serverService.group);

      if (!serverGroup) {
        serverGroup = {
          name: serverService.group,
          services: [],
        };
        groups.push(serverGroup);
      }

      const { name: serviceName, group: _, ...pushedService } = serverService;

      serverGroup.services.push({
        name: serviceName,
        ...pushedService,
      });

      return groups;
    }, []);

    return mappedServiceGroups;
  } catch (e) {
    if (e) logger.error(e);
    throw e;
  }
}

export function cleanServiceGroups(groups) {
  return groups.map((serviceGroup) => ({
    name: serviceGroup.name,
    services: serviceGroup.services.map((service) => {
      const cleanedService = { ...service };
      if (cleanedService.showStats !== undefined) cleanedService.showStats = JSON.parse(cleanedService.showStats);
      if (typeof service.weight === "string") {
        const weight = parseInt(service.weight, 10);
        if (Number.isNaN(weight)) {
          cleanedService.weight = 0;
        } else {
          cleanedService.weight = weight;
        }
      }
      if (typeof cleanedService.weight !== "number") {
        cleanedService.weight = 0;
      }
      if (!cleanedService.widgets) cleanedService.widgets = [];
      if (cleanedService.widget) {
        cleanedService.widgets.push(cleanedService.widget);
        delete cleanedService.widget;
      }
      cleanedService.widgets = cleanedService.widgets.map((widgetData, index) => {
        // whitelisted set of keys to pass to the frontend
        // alphabetical, grouped by widget(s)
        const {
          // all widgets
          fields,
          hideErrors,
          highlight,
          type,

          // arcane
          env,

          // azuredevops
          repositoryId,
          userEmail,

          // beszel
          systemId,

          // calendar
          firstDayInWeek,
          integrations,
          maxEvents,
          showTime,
          previousDays,
          view,
          timezone,

          // coinmarketcap
          currency,
          defaultinterval,
          slugs,
          symbols,

          // crowdsec
          limit24h,

          // customapi
          mappings,
          display,

          // deluge, qbittorrent
          enableLeechProgress,
          enableLeechSize,

          // diskstation
          volume,

          // dispatcharr
          enableActiveStreams,

          // docker
          container,
          server,

          // dockhand
          environment,

          // emby, jellyfin
          enableBlocks,
          enableNowPlaying,
          enableMediaControl,

          // emby, jellyfin, tautulli, tracearr
          enableUser,
          expandOneStreamToTwoRows,
          showEpisodeNumber,

          // feed
          layout,

          // frigate
          enableRecentEvents,

          // arcane, authentik, beszel, glances, immich, komga, mealie, netalertx, pihole, pfsense, speedtest
          version,

          // glances
          chart,
          metric,
          pointsLimit,
          diskUnits,
          chartMin,
          chartMax,

          // glances, customapi, iframe, prometheusmetric
          refreshInterval,

          // hdhomerun
          tuner,

          // healthchecks
          uuid,

          // iframe
          allowFullscreen,
          allowPolicy,
          allowScrolling,
          classes,
          loadingStrategy,
          referrerPolicy,
          src,

          // jellystat
          days,

          // komodo
          showSummary,
          showStacks,

          // kopia
          snapshotHost,
          snapshotPath,

          // kubernetes
          app,
          namespace,
          podSelector,

          // lubelogger
          vehicleID,

          // mjpeg
          fit,
          stream,

          // openmediavault
          method,

          // openwrt
          interfaceName,

          // opnsense, pfsense
          wan,

          // portainer
          kubernetes,

          // prometheusmetric
          metrics,

          // proxmox
          node,

          // proxmoxbackupserver
          datastore,

          // qui
          instance,

          // speedtest
          bitratePrecision,

          // sonarr, radarr
          enableQueue,

          // stocks
          watchlist,
          showUSMarketStatus,

          // truenas
          enablePools,
          nasType,

          // unifi
          site,

          // unraid
          pool1,
          pool2,
          pool3,
          pool4,

          // vikunja
          enableTaskList,

          // wgeasy
          threshold,

          // yourspotify
          interval,

          // technitium
          range,

          // spoolman
          spoolIds,

          // grafana
          alerts,
        } = widgetData;

        let fieldsList = fields;
        if (typeof fields === "string") {
          try {
            fieldsList = JSON.parse(fields);
          } catch (e) {
            logger.error("Invalid fields list detected in config for service '%s'", service.name);
            fieldsList = null;
          }
        }

        const widget = {
          type,
          fields: fieldsList || null,
          hide_errors: hideErrors || false,
          service_name: service.name,
          service_group: serviceGroup.name,
          index,
        };

        if (highlight) {
          let parsedHighlight = highlight;
          if (typeof highlight === "string") {
            try {
              parsedHighlight = JSON.parse(highlight);
            } catch (e) {
              logger.error("Invalid highlight configuration detected in config for service '%s'", service.name);
              parsedHighlight = null;
            }
          }
          if (parsedHighlight && typeof parsedHighlight === "object") {
            widget.highlight = parsedHighlight;
          }
        }

        if (type === "azuredevops") {
          if (userEmail) widget.userEmail = userEmail;
          if (repositoryId) widget.repositoryId = repositoryId;
        }

        if (type === "arcane") {
          if (env !== undefined) widget.env = env;
        }

        if (type === "beszel") {
          if (systemId) widget.systemId = systemId;
          if (metric) {
            widget.metric = metric;
            widget.chart = chart !== undefined ? chart : true;
            if (refreshInterval) widget.refreshInterval = refreshInterval;
            if (pointsLimit) widget.pointsLimit = pointsLimit;
            if (chartMin !== undefined) widget.chartMin = chartMin;
            if (chartMax !== undefined) widget.chartMax = chartMax;
          }
        }

        if (type === "coinmarketcap") {
          if (currency) widget.currency = currency;
          if (symbols) widget.symbols = symbols;
          if (slugs) widget.slugs = slugs;
          if (defaultinterval) widget.defaultinterval = defaultinterval;
        }

        if (limit24h !== undefined) {
          widget.limit24h = !!limit24h;
        }

        if (type === "docker") {
          if (server) widget.server = server;
          if (container) widget.container = container;
        }
        if (type === "unifi") {
          if (site) widget.site = site;
        }
        if (type === "portainer") {
          if (kubernetes) widget.kubernetes = !!JSON.parse(kubernetes);
        }
        if (type === "qui") {
          if (instance !== undefined) widget.instance = instance;
        }
        if (type === "proxmox") {
          if (node) widget.node = node;
        }
        if (type === "proxmoxbackupserver") {
          if (datastore) widget.datastore = datastore;
        }
        if (type === "komodo") {
          if (showSummary !== undefined) widget.showSummary = !!JSON.parse(showSummary);
          if (showStacks !== undefined) widget.showStacks = !!JSON.parse(showStacks);
        }
        if (type === "kubernetes") {
          if (namespace) widget.namespace = namespace;
          if (app) widget.app = app;
          if (podSelector) widget.podSelector = podSelector;
        }
        if (type === "iframe") {
          if (src) widget.src = src;
          if (classes) widget.classes = classes;
          if (referrerPolicy) widget.referrerPolicy = referrerPolicy;
          if (allowPolicy) widget.allowPolicy = allowPolicy;
          if (allowFullscreen) widget.allowFullscreen = allowFullscreen;
          if (loadingStrategy) widget.loadingStrategy = loadingStrategy;
          if (allowScrolling) widget.allowScrolling = allowScrolling;
          if (refreshInterval) widget.refreshInterval = refreshInterval;
        }
        if (["deluge", "qbittorrent"].includes(type)) {
          if (enableLeechProgress !== undefined) widget.enableLeechProgress = JSON.parse(enableLeechProgress);
          if (enableLeechSize !== undefined) widget.enableLeechSize = JSON.parse(enableLeechSize);
        }
        if (["opnsense", "pfsense"].includes(type)) {
          if (wan) widget.wan = wan;
        }
        if (["emby", "jellyfin"].includes(type)) {
          if (enableMediaControl !== undefined) widget.enableMediaControl = !!JSON.parse(enableMediaControl);
          if (enableBlocks !== undefined) widget.enableBlocks = JSON.parse(enableBlocks);
          if (enableNowPlaying !== undefined) widget.enableNowPlaying = JSON.parse(enableNowPlaying);
        }
        if (["emby", "jellyfin", "tautulli", "tracearr"].includes(type)) {
          if (expandOneStreamToTwoRows !== undefined)
            widget.expandOneStreamToTwoRows = !!JSON.parse(expandOneStreamToTwoRows);
          if (showEpisodeNumber !== undefined) widget.showEpisodeNumber = !!JSON.parse(showEpisodeNumber);
          if (enableUser !== undefined) widget.enableUser = !!JSON.parse(enableUser);
        }
        if (type === "tracearr") {
          if (view !== undefined) widget.view = view;
        }
        if (["sonarr", "radarr"].includes(type)) {
          if (enableQueue !== undefined) widget.enableQueue = JSON.parse(enableQueue);
        }
        if (type === "truenas") {
          if (enablePools !== undefined) widget.enablePools = JSON.parse(enablePools);
          if (nasType !== undefined) widget.nasType = nasType;
        }
        if (["diskstation", "qnap"].includes(type)) {
          if (volume) widget.volume = volume;
        }
        if (["dispatcharr"].includes(type)) {
          if (enableActiveStreams) widget.enableActiveStreams = !!JSON.parse(enableActiveStreams);
        }
        if (type === "kopia") {
          if (snapshotHost) widget.snapshotHost = snapshotHost;
          if (snapshotPath) widget.snapshotPath = snapshotPath;
        }
        if (
          [
            "arcane",
            "authentik",
            "beszel",
            "fileflows",
            "glances",
            "immich",
            "jellyfin",
            "komga",
            "mealie",
            "netalertx",
            "pfsense",
            "pihole",
            "speedtest",
            "wgeasy",
            "grafana",
            "gluetun",
            "vikunja",
            "pulse",
          ].includes(type)
        ) {
          widget.version = parseVersionForUrl(version);
        }
        if (type === "glances") {
          if (metric) widget.metric = metric;
          if (chart !== undefined) {
            widget.chart = chart;
          } else {
            widget.chart = true;
          }
          if (refreshInterval) widget.refreshInterval = refreshInterval;
          if (pointsLimit) widget.pointsLimit = pointsLimit;
          if (diskUnits) widget.diskUnits = diskUnits;
          if (chartMin !== undefined) widget.chartMin = chartMin;
          if (chartMax !== undefined) widget.chartMax = chartMax;
        }
        if (type === "mjpeg") {
          if (stream) widget.stream = stream;
          if (fit) widget.fit = fit;
        }
        if (type === "openmediavault") {
          if (method) widget.method = method;
        }
        if (type === "openwrt") {
          if (interfaceName) widget.interfaceName = interfaceName;
        }
        if (type === "customapi") {
          if (mappings) widget.mappings = mappings;
          if (display) widget.display = display;
          if (refreshInterval) widget.refreshInterval = refreshInterval;
        }
        if (type === "calendar") {
          if (integrations) {
            if (Array.isArray(integrations)) {
              widget.integrations = integrations.map((integration) => {
                if (!integration || typeof integration !== "object") {
                  return integration;
                }
                const { url, ...integrationWithoutUrl } = integration;
                return integrationWithoutUrl;
              });
            } else {
              widget.integrations = integrations;
            }
          }
          if (firstDayInWeek) widget.firstDayInWeek = firstDayInWeek;
          if (view) widget.view = view;
          if (maxEvents) widget.maxEvents = maxEvents;
          if (previousDays) widget.previousDays = previousDays;
          if (showTime) widget.showTime = showTime;
          if (timezone) widget.timezone = timezone;
        }
        if (type === "feed") {
          if (layout) widget.layout = layout;
        }
        if (type === "dockhand") {
          if (environment) widget.environment = environment;
        }
        if (type === "hdhomerun") {
          if (tuner !== undefined) widget.tuner = tuner;
        }
        if (type === "healthchecks") {
          if (uuid !== undefined) widget.uuid = uuid;
        }
        if (type === "speedtest") {
          if (bitratePrecision !== undefined) {
            widget.bitratePrecision = parseInt(bitratePrecision, 10);
          }
        }
        if (type === "stocks") {
          if (watchlist) widget.watchlist = watchlist;
          if (showUSMarketStatus) widget.showUSMarketStatus = showUSMarketStatus;
        }
        if (type === "wgeasy") {
          if (threshold !== undefined) widget.threshold = parseInt(threshold, 10);
        }
        if (type === "frigate") {
          if (enableRecentEvents !== undefined) widget.enableRecentEvents = enableRecentEvents;
        }
        if (type === "technitium") {
          if (node !== undefined) widget.node = node;
          if (range !== undefined) widget.range = range;
        }
        if (type === "lubelogger") {
          if (vehicleID !== undefined) widget.vehicleID = parseInt(vehicleID, 10);
        }
        if (type === "vikunja") {
          if (enableTaskList !== undefined) widget.enableTaskList = !!enableTaskList;
        }
        if (type === "prometheusmetric") {
          if (metrics) widget.metrics = metrics;
          if (refreshInterval) widget.refreshInterval = refreshInterval;
        }
        if (type === "spoolman") {
          if (spoolIds !== undefined) widget.spoolIds = spoolIds;
        }
        if (type === "jellystat") {
          if (days !== undefined) widget.days = parseInt(days, 10);
        }
        if (type === "grafana") {
          if (alerts) widget.alerts = alerts;
        }
        if (type === "unraid") {
          if (pool1) widget.pool1 = pool1;
          if (pool2) widget.pool2 = pool2;
          if (pool3) widget.pool3 = pool3;
          if (pool4) widget.pool4 = pool4;
        }
        if (type === "yourspotify") {
          if (interval !== undefined) {
            widget.interval = interval;
          }
        }
        return widget;
      });
      return cleanedService;
    }),
    type: serviceGroup.type || "group",
    groups: serviceGroup.groups ? cleanServiceGroups(serviceGroup.groups) : [],
  }));
}

export function findGroupByName(groups, name) {
  // Deep search for a group by name. Using for loop allows for early return
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    if (group.name === name) {
      return group;
    } else if (group.groups) {
      const foundGroup = findGroupByName(group.groups, name);
      if (foundGroup) {
        foundGroup.parent = group.name;
        return foundGroup;
      }
    }
  }
  return null;
}

function serviceInGroup(group, service) {
  return group?.services?.find((entry) => entry.name === service);
}

// `group` is a group path, e.g. "Auth/Main", or for older pages a group name
export async function getServiceItem(group, service) {
  const configuredServices = await servicesFromConfig();

  const configuredEntry =
    serviceInGroup(findGroupByPath(configuredServices, group), service) ??
    serviceInGroup(findGroupByName(configuredServices, group), service);
  if (configuredEntry) return configuredEntry;

  // discovered services are placed as on the page: merged with services.yaml and the layout
  const [dockerServices, kubernetesServices, beszelServices] = await Promise.all([
    servicesFromDocker(),
    servicesFromKubernetes().catch(() => []),
    servicesFromBeszel().catch(() => []),
  ]);
  const { layout, nestedGroupSeparator } = getSettings();
  const merged = mergeServiceGroups({
    configured: configuredServices,
    discovered: [dockerServices, kubernetesServices, beszelServices],
    layout,
    separator: nestedGroupSeparator,
  });

  return (
    serviceInGroup(findGroupByPath(merged, group), service) ??
    serviceInGroup(findGroupByName(merged, group), service) ??
    false
  );
}

export default async function getServiceWidget(group, service, index) {
  const serviceItem = await getServiceItem(group, service);
  if (serviceItem) {
    const { widget, widgets } = serviceItem;
    return index > -1 && widgets ? widgets[index] : widget;
  }
  return false;
}
