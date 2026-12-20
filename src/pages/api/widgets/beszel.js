import { withAuth } from "utils/auth";
import beszelRequest, { beszelDefinition, statsEndpoint, systemEndpoint, tokenCacheKey } from "utils/beszel/client";
import { filesystem, memory } from "utils/beszel/stats";
import { getPrivateWidgetOptions } from "utils/config/widget-helpers";
import createLogger from "utils/logger";

const logger = createLogger("beszelInfoWidget");

function parse(data) {
  return JSON.parse(Buffer.isBuffer(data) ? data.toString() : String(data));
}

async function handler(req, res) {
  const { index, version, superuser, systemId } = req.query;

  if (!systemId) {
    return res.status(400).json({ error: "Missing Beszel systemId" });
  }

  const privateOptions = await getPrivateWidgetOptions("beszel", index);
  if (!privateOptions?.url) {
    return res.status(400).json({ error: "Missing Beszel URL" });
  }

  const options = { ...privateOptions, version, superuser };
  const cacheId = `${tokenCacheKey}.info.${index}`;

  try {
    const [systemStatus, systemData] = await beszelRequest(
      beszelDefinition,
      options,
      systemEndpoint(systemId),
      cacheId,
    );
    if (systemStatus !== 200) {
      return res.status(systemStatus).json({ error: `HTTP ${systemStatus} getting the Beszel system` });
    }

    const system = parse(systemData).items?.[0];
    if (!system) {
      return res.status(404).json({ error: `Beszel system ${systemId} not found` });
    }

    // the latest stats record carries absolute memory and disk sizes and every sensor
    const [statsStatus, statsData] = await beszelRequest(
      beszelDefinition,
      options,
      statsEndpoint(system.id, 1),
      cacheId,
    );
    const stats = statsStatus === 200 ? parse(statsData).items?.[0]?.stats : null;

    const info = system.info ?? {};
    const disks = {};
    const root = filesystem(stats);
    if (root) disks["/"] = root;
    Object.keys(stats?.efs ?? {}).forEach((name) => {
      const fs = filesystem(stats, name);
      if (fs) disks[name] = fs;
    });

    return res.status(200).json({
      name: system.name,
      status: system.status,
      uptime: info.u ?? null,
      cpu: info.cpu ?? null,
      load: info.la ?? null,
      memory: memory(stats),
      memoryPercent: info.mp ?? null,
      disks,
      temperature: info.dt ?? null,
      temperatures: stats?.t ?? {},
    });
  } catch (e) {
    logger.error(e);
    return res.status(500).json({ error: e.message });
  }
}

export default withAuth(handler);
