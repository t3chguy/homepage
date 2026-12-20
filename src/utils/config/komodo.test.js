import { beforeEach, describe, expect, it, vi } from "vitest";

const { state, readFileSync, checkAndCopyConfig } = vi.hoisted(() => ({
  state: { yaml: null },
  readFileSync: vi.fn(() => "komodo"),
  checkAndCopyConfig: vi.fn(),
}));

vi.mock("fs", () => ({ readFileSync }));
vi.mock("utils/config/config", () => ({
  default: checkAndCopyConfig,
  CONF_DIR: "/conf",
  substituteEnvironmentVars: (s) => s,
}));
vi.mock("utils/config/yaml", () => ({ loadYaml: () => state.yaml }));

import getKomodoConfig from "./komodo";

describe("utils/config/komodo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the config when url, key and secret are set", () => {
    state.yaml = { url: "http://komodo:9120", key: "K", secret: "S", tags: ["homepage"] };

    expect(getKomodoConfig()).toEqual(state.yaml);
    expect(checkAndCopyConfig).toHaveBeenCalledWith("komodo.yaml");
    expect(readFileSync).toHaveBeenCalledWith("/conf/komodo.yaml", "utf8");
  });

  it("returns null when the file is empty", () => {
    state.yaml = null;
    expect(getKomodoConfig()).toBeNull();
  });

  it("returns null when credentials are missing", () => {
    state.yaml = { url: "http://komodo:9120", key: "K" };
    expect(getKomodoConfig()).toBeNull();
  });
});
