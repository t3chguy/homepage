import { getSettings } from "utils/config/config";
import getKomodoConfig from "utils/config/komodo";
import { containersFromConfig, hasHomepageLabels, serviceFromLabels } from "utils/config/service-helpers";
import komodoRead from "utils/komodo/client";
import { parseContainerStats } from "utils/komodo/stats";
import createLogger from "utils/logger";

const logger = createLogger("komodo");

const TARGETS_TTL = 30 * 1000;
// Komodo serves lists from its own in-memory cache; this only collapses the burst of a page load
const LIST_TTL = 5 * 1000;
const INSPECT_CONCURRENCY = 5;
// a failed inspect (e.g. the API user lacks the Inspect permission) is retried after this, not on every page load
const FAILED_INSPECT_RETRY = 5 * 60 * 1000;
const SWARM_TASK_LABEL = "com.docker.swarm.service.id";

// kept on globalThis: Next.js may load this module once per route and once for instrumentation,
// and they should all share, and be warmed through, one cache
const caches = (globalThis.__homepageKomodoCaches ??= {
  memo: new Map(),
  // labels can't change during a container's lifetime, so they are kept until the container is gone
  containerLabelCache: new Map(), // server id -> Map(container id -> entry)
  // service labels can change in place, so the key includes updated_at
  serviceLabelCache: new Map(), // swarm id -> Map(`${service id}:${updated_at}` -> entry)
});
const { memo, containerLabelCache, serviceLabelCache } = caches;

export function resetKomodoCaches() {
  memo.clear();
  containerLabelCache.clear();
  serviceLabelCache.clear();
}

function cached(key, ttl, fn) {
  const hit = memo.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;

  const promise = fn();
  const entry = { promise, expires: Date.now() + ttl };
  memo.set(key, entry);
  // failures are not cached
  promise.catch(() => {
    if (memo.get(key) === entry) memo.delete(key);
  });
  return promise;
}

async function mapLimit(items, limit, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      await fn(queue.shift());
    }
  });
  await Promise.all(workers);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

// Komodo passes Docker's swarm service and task list items through with Docker's PascalCase keys
function swarmService(raw) {
  return {
    id: raw.ID ?? raw.id,
    name: raw.Name ?? raw.name,
    mode: raw.Mode ?? raw.mode,
    running_tasks: raw.RunningTasks ?? raw.running_tasks,
    desired_tasks: raw.DesiredTasks ?? raw.desired_tasks,
    replicas: raw.Replicas ?? raw.replicas,
    updated_at: raw.UpdatedAt ?? raw.updated_at,
  };
}

function swarmTask(raw) {
  return {
    service_id: raw.ServiceID ?? raw.service_id,
    container_id: raw.ContainerID ?? raw.container_id,
    state: raw.State ?? raw.state,
    desired_state: raw.DesiredState ?? raw.desired_state,
  };
}

// Komodo servers and swarms, keyed by name: each name works as a homepage `server`
export async function getKomodoTargets() {
  const config = getKomodoConfig();
  if (!config) return {};

  return cached("targets", TARGETS_TTL, async () => {
    const query = config.tags ? { tags: [].concat(config.tags) } : {};
    const [servers, swarms] = await Promise.all([
      komodoRead(config, "ListServers", { query }),
      komodoRead(config, "ListSwarms", { query }).catch((e) => {
        logger.warn("Unable to list Komodo swarms: %s", e.message);
        return [];
      }),
    ]);

    const targets = {};
    const enabledServers = asArray(servers).filter((server) => server.info?.state !== "Disabled");
    enabledServers.forEach((server) => {
      targets[server.name] = { type: "server", id: server.id, name: server.name };
    });
    // a swarm links only its manager servers, but its tasks run on any node: look for task containers on every server
    const allServerIds = enabledServers.map((server) => server.id);
    asArray(swarms).forEach((swarm) => {
      if (targets[swarm.name]) {
        logger.warn("Komodo server and swarm share the name '%s', using the server", swarm.name);
        return;
      }
      const serverIds = [...new Set([...(swarm.info?.server_ids ?? []), ...allServerIds])];
      targets[swarm.name] = { type: "swarm", id: swarm.id, name: swarm.name, serverIds };
    });

    return targets;
  });
}

export async function getKomodoTarget(name) {
  if (!name) return null;
  const targets = await getKomodoTargets();
  return targets[name] ?? null;
}

function listContainers(config, serverId) {
  return cached(`containers:${serverId}`, LIST_TTL, async () =>
    asArray(await komodoRead(config, "ListContainers", { server: serverId })),
  );
}

// cache entries are { promise } once read, or { promise, retryAt } after a failed read
async function labelsFromCache(cache, keyed, inspect, what) {
  const now = Date.now();
  const missing = keyed.filter(({ key }) => {
    const entry = cache.get(key);
    return !entry || (entry.retryAt && entry.retryAt <= now);
  });

  const failures = new Map(); // error message -> names
  await mapLimit(missing, INSPECT_CONCURRENCY, async ({ key, item }) => {
    const entry = cache.get(key);
    if (entry && !(entry.retryAt && entry.retryAt <= now)) return;
    const promise = inspect(item);
    cache.set(key, { promise });
    try {
      await promise;
    } catch (e) {
      cache.set(key, { promise: Promise.resolve({}), retryAt: Date.now() + FAILED_INSPECT_RETRY });
      if (!failures.has(e.message)) failures.set(e.message, []);
      failures.get(e.message).push(item.name);
    }
  });

  failures.forEach((names, message) => {
    logger.warn(
      "Unable to read labels of %d %s (%s), retrying in %d minutes: %s",
      names.length,
      what,
      names.slice(0, 5).join(", ") + (names.length > 5 ? ", ..." : ""),
      FAILED_INSPECT_RETRY / 60000,
      message,
    );
  });

  const labels = new Map();
  await Promise.all(
    keyed.map(async ({ key, item }) => {
      labels.set(item.name, (await cache.get(key)?.promise.catch(() => null)) ?? {});
    }),
  );
  return labels;
}

// labels are left out of ListContainers, so each container is inspected once
async function containerLabels(config, serverId, containers) {
  if (!containerLabelCache.has(serverId)) containerLabelCache.set(serverId, new Map());
  const cache = containerLabelCache.get(serverId);

  const keyed = containers.map((container) => ({ key: container.id ?? container.name, item: container }));
  const present = new Set(keyed.map(({ key }) => key));
  [...cache.keys()].forEach((key) => {
    if (!present.has(key)) cache.delete(key);
  });

  return labelsFromCache(
    cache,
    keyed,
    (container) =>
      komodoRead(config, "InspectContainer", { server: serverId, container: container.name }).then(
        (inspected) => inspected?.Config?.Labels ?? {},
      ),
    "containers",
  );
}

async function serviceLabels(config, swarmId, services) {
  if (!serviceLabelCache.has(swarmId)) serviceLabelCache.set(swarmId, new Map());
  const cache = serviceLabelCache.get(swarmId);

  const keyed = services.map((service) => ({ key: `${service.id}:${service.updated_at ?? ""}`, item: service }));
  const present = new Set(keyed.map(({ key }) => key));
  [...cache.keys()].forEach((key) => {
    if (!present.has(key)) cache.delete(key);
  });

  return labelsFromCache(
    cache,
    keyed,
    (service) =>
      komodoRead(config, "InspectSwarmService", { swarm: swarmId, service: service.id }).then(
        (inspected) => inspected?.Spec?.Labels ?? {},
      ),
    "swarm services",
  );
}

async function serverState(config, target) {
  const containers = await listContainers(config, target.id);
  const labels = await containerLabels(config, target.id, containers);
  return { containers, labels };
}

async function swarmState(config, target) {
  const [services, tasks, containerLists] = await Promise.all([
    cached(`swarm-services:${target.id}`, LIST_TTL, async () =>
      asArray(await komodoRead(config, "ListSwarmServices", { swarm: target.id })).map(swarmService),
    ),
    cached(`swarm-tasks:${target.id}`, LIST_TTL, async () =>
      asArray(await komodoRead(config, "ListSwarmTasks", { swarm: target.id })).map(swarmTask),
    ),
    // containers on every server, so tasks resolve on whichever node they run
    Promise.all(target.serverIds.map((serverId) => listContainers(config, serverId).catch(() => []))),
  ]);

  const containersById = new Map();
  containerLists.flat().forEach((container) => {
    if (container.id) containersById.set(container.id, container);
  });

  const named = services.filter((service) => service.name && service.id);
  const labels = await serviceLabels(config, target.id, named);

  return { services: named, tasks, containersById, labels };
}

// lists every server and swarm and reads the labels of new containers and services, so page
// loads find them cached; false without komodo.yaml
export async function warmKomodoCaches() {
  const config = getKomodoConfig();
  if (!config) return false;

  const targets = await getKomodoTargets();
  await Promise.all(
    Object.values(targets).map((target) =>
      (target.type === "swarm" ? swarmState(config, target) : serverState(config, target)).catch((e) => {
        logger.debug("Unable to warm Komodo %s '%s': %s", target.type, target.name, e.message);
      }),
    ),
  );
  return true;
}

function statusEntry(state, health) {
  return health && health !== "none" ? { status: state, health } : { status: state };
}

function isWanted(name, labels, configured, settings) {
  return configured.has(name) || hasHomepageLabels(labels, settings.instanceName, settings.labelMappings, name);
}

// the running task of a service, preferring one whose container Komodo can see
function runningTask(serviceId, swarm) {
  const tasks = swarm.tasks.filter((task) => task.service_id === serviceId && task.desired_state === "running");
  return tasks.find((task) => swarm.containersById.has(task.container_id)) ?? tasks.at(0);
}

function replicatedStatus(service, swarm) {
  const running =
    service.running_tasks ??
    swarm.tasks.filter((task) => task.service_id === service.id && task.state === "running").length;
  const desired = service.desired_tasks ?? service.replicas ?? 0;

  if (running === desired) return { status: `running ${running}/${desired}` };
  if (running > 0) return { status: `partial ${running}/${desired}` };
  return null;
}

// pages in Komodo's web UI, at komodo.yaml's href or else its url
function komodoBaseUrl(config) {
  return String(config.href ?? config.url).replace(/\/+$/, "");
}

function containerLink(config, serverId, name) {
  return `${komodoBaseUrl(config)}/servers/${encodeURIComponent(serverId)}/container/${encodeURIComponent(name)}`;
}

function swarmServiceLink(config, swarmId, serviceId) {
  return `${komodoBaseUrl(config)}/swarms/${encodeURIComponent(swarmId)}/swarm-service/${encodeURIComponent(serviceId)}`;
}

export async function getKomodoStatuses(target) {
  const config = getKomodoConfig();
  const settings = getSettings();
  const configured = await containersFromConfig(target.name);
  const statuses = {};
  // Komodo pages for the containers and services, shown with their stats
  const links = {};

  if (target.type === "server") {
    const { containers, labels } = await serverState(config, target);
    containers.forEach((container) => {
      if (isWanted(container.name, labels.get(container.name), configured, settings)) {
        statuses[container.name] = statusEntry(container.state, container.health);
        links[container.name] = containerLink(config, target.id, container.name);
      }
    });
    return { statuses, links };
  }

  const swarm = await swarmState(config, target);
  swarm.services.forEach((service) => {
    if (!isWanted(service.name, swarm.labels.get(service.name), configured, settings)) return;
    links[service.name] = swarmServiceLink(config, target.id, service.id);

    if (service.mode === "Replicated") {
      const status = replicatedStatus(service, swarm);
      if (status) statuses[service.name] = status;
      return;
    }

    const task = runningTask(service.id, swarm);
    const container = swarm.containersById.get(task?.container_id);
    if (container) {
      statuses[service.name] = statusEntry(container.state, container.health);
    } else if (task?.state) {
      statuses[service.name] = { status: task.state };
    }
  });

  return { statuses, links };
}

export async function getKomodoStats(target) {
  const config = getKomodoConfig();
  const settings = getSettings();
  const configured = await containersFromConfig(target.name);
  const stats = {};

  if (target.type === "server") {
    const { containers, labels } = await serverState(config, target);
    containers.forEach((container) => {
      if (container.state !== "running") return;
      if (isWanted(container.name, labels.get(container.name), configured, settings)) {
        stats[container.name] = parseContainerStats(container.stats);
      }
    });
    return { stats };
  }

  const swarm = await swarmState(config, target);
  swarm.services.forEach((service) => {
    if (!isWanted(service.name, swarm.labels.get(service.name), configured, settings)) return;

    const container = swarm.containersById.get(runningTask(service.id, swarm)?.container_id);
    if (container?.state === "running") {
      stats[service.name] = parseContainerStats(container.stats);
    }
  });

  return { stats };
}

// same shape as the per-server results in servicesFromDocker
export async function servicesFromKomodo(excludedNames = new Set()) {
  const config = getKomodoConfig();
  if (!config) return [];

  let targets;
  try {
    targets = await getKomodoTargets();
  } catch (e) {
    logger.error("Error listing Komodo servers: %s", e.message);
    return [];
  }

  const { instanceName, labelMappings } = getSettings();

  return Promise.all(
    Object.values(targets)
      .filter((target) => !excludedNames.has(target.name))
      .map(async (target) => {
        try {
          let discovered;
          if (target.type === "server") {
            const { containers, labels } = await serverState(config, target);
            discovered = containers
              // swarm task containers are discovered through their service
              .filter((container) => !labels.get(container.name)?.[SWARM_TASK_LABEL])
              .map((container) =>
                serviceFromLabels(labels.get(container.name), container.name, target.name, instanceName, labelMappings),
              );
          } else {
            const swarm = await swarmState(config, target);
            discovered = swarm.services.map((service) =>
              serviceFromLabels(swarm.labels.get(service.name), service.name, target.name, instanceName, labelMappings),
            );
          }

          return { server: target.name, services: discovered.filter(Boolean) };
        } catch (e) {
          logger.error("Error getting services from Komodo '%s': %s", target.name, e.message);
          return { server: target.name, services: [] };
        }
      }),
  );
}
