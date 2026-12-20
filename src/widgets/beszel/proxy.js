import beszelRequest, { statsEndpoint, tokenCacheKey } from "utils/beszel/client";
import getServiceWidget from "utils/config/service-helpers";
import createLogger from "utils/logger";
import widgets from "widgets/widgets";

const logger = createLogger("beszelProxyHandler");

export default async function beszelProxyHandler(req, res) {
  const { group, service, endpoint, index } = req.query;

  if (group && service) {
    const widget = await getServiceWidget(group, service, index);

    if (!widgets?.[widget.type]?.api) {
      return res.status(403).json({ error: "Service does not support API calls" });
    }

    if (widget) {
      if (endpoint === "stats" && !widget.systemId) {
        return res.status(400).json({ error: { message: "systemId is required for Beszel metrics" } });
      }

      // stats is built here from the widget's own systemId, never from the request
      const path = endpoint === "stats" ? statsEndpoint(widget.systemId, widget.pointsLimit ?? 15) : endpoint;
      const [status, data] = await beszelRequest(widgets[widget.type], widget, path, `${tokenCacheKey}.${service}`);

      if (status !== 200) {
        return res.status(status).send(data);
      }

      return res.send(data);
    }
  }

  logger.debug("Invalid or missing proxy service type '%s' in group '%s'", service, group);
  return res.status(400).json({ error: "Invalid proxy service type" });
}
