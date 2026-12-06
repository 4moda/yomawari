import { describe, expect, it } from "vitest";
import { checkFiles, hasValidFileName, needsSpec, specPathFor } from "./file-rules";

describe("hasValidFileName", () => {
  it.each([
    "route.ts",
    "apps/server/src/gang.repository.ts",
    "local-snapshot.ts",
    "gang-detector.service.spec.ts",
    "local-panel.component.tsx",
    "env.d.ts",
    "vite.config.ts",
    "jump2-graph.ts",
  ])("accepts %s", (path) => {
    expect(hasValidFileName(path)).toBe(true);
  });

  it.each([
    "Route.ts",
    "localSnapshot.ts",
    "local_snapshot.ts",
    "local--snapshot.ts",
    "-local.ts",
    "gang..repository.ts",
    "LocalPanel.component.tsx",
  ])("rejects %s", (path) => {
    expect(hasValidFileName(path)).toBe(false);
  });
});

describe("needsSpec", () => {
  it("requires specs for source files", () => {
    expect(needsSpec("src/gang.entity.ts")).toBe(true);
    expect(needsSpec("src/local-panel.component.tsx")).toBe(true);
  });

  it.each([
    "src/gang.entity.spec.ts",
    "src/local-panel.component.spec.tsx",
    "src/env.d.ts",
    "apps/server/src/main.ts",
    "apps/web/src/main.tsx",
    "apps/web/vite.config.ts",
    "vitest.config.ts",
    "eslint.config.ts",
    "README.md",
  ])("does not require a spec for %s", (path) => {
    expect(needsSpec(path)).toBe(false);
  });
});

describe("specPathFor", () => {
  it("keeps the extension and the folder", () => {
    expect(specPathFor("a/gang.entity.ts")).toBe("a/gang.entity.spec.ts");
    expect(specPathFor("a/app.page.tsx")).toBe("a/app.page.spec.tsx");
  });
});

describe("checkFiles", () => {
  it("passes when every source has a sibling spec", () => {
    expect(
      checkFiles(["src/gang.entity.ts", "src/gang.entity.spec.ts", "src/main.ts", "README.md"]),
    ).toEqual([]);
  });

  it("reports a source without a spec", () => {
    expect(checkFiles(["src/gang.entity.ts"])).toEqual([
      expect.objectContaining({ path: "src/gang.entity.ts", rule: "missing-spec" }),
    ]);
  });

  it("does not accept a spec in another folder", () => {
    const violations = checkFiles(["src/a/gang.entity.ts", "src/b/gang.entity.spec.ts"]);

    expect(violations.map((v) => v.rule)).toEqual(["missing-spec"]);
  });

  it("does not accept a .ts spec for a .tsx source", () => {
    const violations = checkFiles(["src/app.page.tsx", "src/app.page.spec.ts"]);

    expect(violations.map((v) => v.rule)).toEqual(["missing-spec"]);
  });

  it("reports bad names, including bad spec names", () => {
    const violations = checkFiles(["src/GangEntity.ts", "src/GangEntity.spec.ts"]);

    expect(violations.map((v) => [v.path, v.rule])).toEqual([
      ["src/GangEntity.ts", "file-name"],
      ["src/GangEntity.spec.ts", "file-name"],
    ]);
  });
});
