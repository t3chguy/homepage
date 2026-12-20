import { readFileSync } from "fs";
import path from "path";

import checkAndCopyConfig, { CONF_DIR, substituteEnvironmentVars } from "utils/config/config";
import { loadYaml } from "utils/config/yaml";

// null when beszel.yaml is empty or incomplete, which disables Beszel system discovery
export default function getBeszelConfig() {
  checkAndCopyConfig("beszel.yaml");

  const configFile = path.join(CONF_DIR, "beszel.yaml");
  const config = loadYaml(substituteEnvironmentVars(readFileSync(configFile, "utf8")));

  if (!config?.url || !(config.key || (config.username && config.password))) {
    return null;
  }

  return config;
}
