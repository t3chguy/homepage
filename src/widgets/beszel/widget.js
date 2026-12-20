import beszelProxyHandler from "./proxy";

import { beszelApi, beszelLoginMappings } from "utils/beszel/client";

const widget = {
  api: beszelApi,
  proxyHandler: beszelProxyHandler,

  mappings: {
    ...beszelLoginMappings,
    systems: {
      endpoint: "collections/systems/records?page=1&perPage=500&sort=%2Bcreated",
    },
    // built by the proxy from the widget's systemId
    stats: {
      endpoint: "stats",
    },
  },
};

export default widget;
