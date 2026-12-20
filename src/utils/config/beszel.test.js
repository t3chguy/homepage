import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, readFileSync, checkAndCopyConfig } = vi.hoisted(() => ({
  state: { yaml: null },
  readFileSync: vi.fn(() => "beszel"),
  checkAndCopyConfig: vi.fn(),
}));

vi.mock("fs", () => ({ readFileSync }));
vi.mock("utils/config/config", () => ({
  default: checkAndCopyConfig,
  CONF_DIR: "/conf",
  substituteEnvironmentVars: (s) => s,
}));
vi.mock("utils/config/yaml", () => ({ loadYaml: () => state.yaml }));

import getBeszelConfig from "./beszel";

describe("utils/config/beszel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the config with a url and a key, or a username and password", () => {
    state.yaml = { url: "http://beszel", key: "token" };
    expect(getBeszelConfig()).toEqual(state.yaml);
    expect(checkAndCopyConfig).toHaveBeenCalledWith("beszel.yaml");
    expect(readFileSync).toHaveBeenCalledWith("/conf/beszel.yaml", "utf8");

    state.yaml = { url: "http://beszel", username: "u", password: "p" };
    expect(getBeszelConfig()).toEqual(state.yaml);
  });

  it.each([[null], [{ url: "http://beszel" }], [{ url: "http://beszel", username: "u" }], [{ key: "token" }]])(
    "is null for an empty or incomplete config %j",
    (yaml) => {
      state.yaml = yaml;
      expect(getBeszelConfig()).toBeNull();
    },
  );
});
