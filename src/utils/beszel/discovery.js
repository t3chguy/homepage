import cache from "memory-cache";

import beszelRequest, { beszelDefinition, tokenCacheKey } from "utils/beszel/client";
import getBeszelConfig from "utils/config/beszel";
import createLogger from "utils/logger";

const logger = createLogger("beszel");

const CACHE_KEY = "beszelDiscovery";
// systems come and go rarely; this only spares Beszel a request on every page load
const CACHE_TTL = 30 * 1000;

const SYSTEMS_ENDPOINT = "collections/systems/records?perPage=500&skipTotal=1&sort=%2Bname&fields=id,name";

function parse(data) {
  return JSON.parse(Buffer.isBuffer(data) ? data.toString() : String(data));
}

function wantedSystem(config) {
  if (!config.systems) return () => true;
  const names = new Set([].concat(config.systems).map(String));
  return (system) => names.has(system.name) || names.has(system.id);
}

async function listSystems(config) {
  const options = { version: 2, ...config };
  const [status, data] = await beszelRequest(beszelDefinition, options, SYSTEMS_ENDPOINT, `${tokenCacheKey}.discovery`);
  if (status !== 200) throw new Error(`HTTP ${status} listing systems`);
  return (parse(data).items ?? []).filter((system) => system?.name);
}

/**
 * One service per Beszel system, each with a Beszel widget, in the group beszel.yaml names.
 * [] without beszel.yaml.
 */
export async function servicesFromBeszel() {
  const config = getBeszelConfig();
  if (!config) return [];

  const cached = cache.get(CACHE_KEY);
  if (cached) return cached;

  let systems;
  try {
    systems = (await listSystems(config)).filter(wantedSystem(config));
  } catch (e) {
    logger.error("Unable to discover Beszel systems: %s", e.message);
    return [];
  }

  const { url, username, password, key, superuser, version = 2 } = config;
  const baseUrl = String(url).replace(/\/+$/, "");
  const groups = [
    {
      name: config.group ?? "Servers",
      type: "group",
      services: systems.map((system) => ({
        name: system.name,
        href: `${baseUrl}/system/${encodeURIComponent(system.id)}`,
        icon: config.icon ?? "mdi-server",
        weight: 0,
        type: "service",
        widget: {
          type: "beszel",
          url,
          ...(key ? { key } : { username, password }),
          version,
          ...(superuser !== undefined && { superuser }),
          systemId: system.name,
          metric: config.metric ?? "info",
        },
      })),
      groups: [],
    },
  ];

  cache.put(CACHE_KEY, groups, CACHE_TTL);
  return groups;
}
