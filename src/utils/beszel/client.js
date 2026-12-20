import cache from "memory-cache";

import createLogger from "utils/logger";
import { formatApiCall } from "utils/proxy/api-helpers";
import { httpProxy } from "utils/proxy/http";

const logger = createLogger("beszelProxyHandler");

export const tokenCacheKey = "beszelProxyHandler__token";

// shared with the beszel service widget definition, so the information widget
// needs no import of it (which would import the whole widget registry)
export const beszelApi = "{url}/api/{endpoint}";
export const beszelLoginMappings = {
  authv1: {
    endpoint: "admins/auth-with-password",
  },
  authv2: {
    endpoint: "collections/_superusers/auth-with-password",
  },
  authUser: {
    endpoint: "collections/users/auth-with-password",
  },
};
export const beszelDefinition = { api: beszelApi, mappings: beszelLoginMappings };

// version 1 hubs log in as PocketBase admins; version 2 as a superuser, or a regular (e.g. readonly) user
export function loginMapping(options) {
  if (parseInt(options.version, 10) !== 2) return "authv1";
  return options.superuser === false || options.superuser === "false" ? "authUser" : "authv2";
}

async function login(loginUrl, username, password, cacheId) {
  const authResponse = await httpProxy(loginUrl, {
    method: "POST",
    body: JSON.stringify({ identity: username, password }),
    headers: {
      "Content-Type": "application/json",
    },
  });

  const status = authResponse[0];
  let data = authResponse[2];
  try {
    data = JSON.parse(Buffer.from(authResponse[2]).toString());

    if (status === 200) {
      cache.put(cacheId, data.token);
    }
  } catch (e) {
    logger.error(`Error ${status} logging into beszel`, JSON.stringify(authResponse[2]));
  }
  return [status, data.token ?? data];
}

function get(url, token) {
  return httpProxy(url, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
}

// PocketBase answers a list it won't show the caller with an empty list rather than an error
function needsLogin(status, data) {
  if ([400, 401, 403].includes(status)) return true;

  try {
    const json = JSON.parse(data.toString("utf-8"));
    return Array.isArray(json.items) && json.items.length === 0;
  } catch (err) {
    logger.debug("Failed to parse Beszel response JSON:", err);
    return false;
  }
}

/**
 * GET an endpoint of the Beszel (PocketBase) API: with the static API key `key`
 * when set, otherwise logging in with username and password, caching the
 * token under cacheId and logging in again when it is no longer accepted.
 * definition is the beszel widget definition (api format and login mappings).
 * Returns [status, data].
 */
export default async function beszelRequest(definition, options, endpoint, cacheId) {
  const url = new URL(formatApiCall(definition.api, { endpoint, ...options }));

  if (options.key) {
    const [status, , data] = await get(url, options.key);
    return [status, data];
  }

  const loginUrl = formatApiCall(definition.api, {
    endpoint: definition.mappings[loginMapping(options)].endpoint,
    ...options,
  });

  let status;
  let data;

  let token = cache.get(cacheId);
  if (!token) {
    [status, token] = await login(loginUrl, options.username, options.password, cacheId);
    if (status !== 200) {
      logger.debug(`HTTP ${status} logging into Beszel: ${JSON.stringify(token)}`);
      return [status, token];
    }
  }

  [status, , data] = await get(url, token);

  if (needsLogin(status, data)) {
    logger.debug(`HTTP ${status} or an empty list retrieving data from Beszel, logging in and trying again.`);
    cache.del(cacheId);
    [status, token] = await login(loginUrl, options.username, options.password, cacheId);

    if (status !== 200) {
      logger.debug(`HTTP ${status} logging into Beszel: ${JSON.stringify(data)}`);
      return [status, data];
    }

    [status, , data] = await get(url, token);
  }

  return [status, data];
}

function filterValue(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

// a system by its record id or name
export function systemEndpoint(system) {
  const value = filterValue(system);
  const filter = `id='${value}' || name='${value}'`;
  return `collections/systems/records?filter=${encodeURIComponent(filter)}&perPage=1&skipTotal=1`;
}

// the system's latest one-minute stats records, newest first
export function statsEndpoint(system, limit = 1) {
  const value = filterValue(system);
  const filter = `type='1m' && (system='${value}' || system.name='${value}')`;
  const perPage = Math.min(Math.max(parseInt(limit, 10) || 1, 1), 500);
  return `collections/system_stats/records?filter=${encodeURIComponent(filter)}&sort=-created&perPage=${perPage}&skipTotal=1&fields=created,stats`;
}
