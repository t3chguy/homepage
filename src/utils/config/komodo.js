import { readFileSync } from "fs";
import path from "path";

import checkAndCopyConfig, { CONF_DIR, substituteEnvironmentVars } from "utils/config/config";
import { loadYaml } from "utils/config/yaml";

// null when komodo.yaml is empty or incomplete, which disables the Komodo backend
export default function getKomodoConfig() {
  checkAndCopyConfig("komodo.yaml");

  const configFile = path.join(CONF_DIR, "komodo.yaml");
  const rawConfigData = readFileSync(configFile, "utf8");
  const config = loadYaml(substituteEnvironmentVars(rawConfigData));

  if (!config?.url || !config?.key || !config?.secret) {
    return null;
  }

  return config;
}
