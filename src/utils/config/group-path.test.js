import { describe, expect, it } from "vitest";

import { groupPath, parseGroupPath } from "./group-path";

describe("utils/config/group-path", () => {
  it("joins group names with / and leaves a top-level name as it is", () => {
    expect(groupPath(["Media"])).toBe("Media");
    expect(groupPath(["Auth", "Main"])).toBe("Auth/Main");
    expect(parseGroupPath("Auth/Main")).toEqual(["Auth", "Main"]);
  });

  it("escapes / and % inside names so they round-trip", () => {
    const names = ["Media/TV", "100%", "a%2Fb"];
    const path = groupPath(names);

    expect(path).toBe("Media%2FTV/100%25/a%252Fb");
    expect(parseGroupPath(path)).toEqual(names);
  });
});
