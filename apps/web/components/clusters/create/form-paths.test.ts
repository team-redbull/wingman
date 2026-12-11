import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/types";
import { fieldPaths, isConfigsPath, lookup } from "./form-paths";

const SCHEMA: TemplateField[] = [
  { name: "owner_mador", type: "string", required: true },
  { name: "platform", type: "string", required: false },
  {
    name: "nodepools", type: "list", required: true,
    fields: [
      { name: "infra_env", type: "string", required: true },
      { name: "replicas", type: "integer", required: true },
      { name: "configs", type: "list", required: false },
      { name: "tuning_config", type: "list", required: false },
    ],
  },
];

describe("paths of the form", () => {
  it("reads a value at a template-input path, and nothing at a path that is not one", () => {
    const root = { nodepools: [{ configs: [{ name: "a" }] }] };
    expect(lookup(root, "nodepools[0].configs[0].name")).toBe("a");
    expect(lookup(root, "nodepools[1].configs")).toBeUndefined();
    expect(lookup(root, "nodepools[*].configs")).toBeUndefined();
    expect(lookup(root, "nodepools.0")).toBeUndefined();
    expect(isConfigsPath("nodepools[2].configs")).toBe(true);
    expect(isConfigsPath("nodepools[2].configs[0]")).toBe(false);
  });

  it("lists every field the form draws; a config list is one field", () => {
    const paths = fieldPaths(SCHEMA, { nodepools: [{ configs: [{ name: "a" }] }, {}] });
    expect([...paths]).toEqual(expect.arrayContaining([
      "owner_mador", "nodepools", "nodepools[0].infra_env", "nodepools[0].configs", "nodepools[1].tuning_config",
    ]));
    expect(paths.has("nodepools[0].configs[0]")).toBe(false);
  });
});
