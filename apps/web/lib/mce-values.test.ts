import { describe, expect, it } from "vitest";
import type { MceValues } from "@/types";
import { canAdd, draftText, lift, offeredKeys, shortValue, sourceOf, valuesToSend, worthALook } from "./mce-values";
import { parseValuesYaml, pathLabel, type Values } from "./values";

const file = (mce: string, site: string, values: Values, problem: string | null = null): MceValues => ({ mce, site, values, problem });

const PROD_A = "ocp4-prod-mce-site1-a";
const PROD_B = "ocp4-prod-mce-site1-b";
const PREP_C = "ocp4-prep-mce-site1-c";
const NEW = "ocp4-prod-mce-site1-d";
const FILES = [
  file(PREP_C, "site1", { mastertag: "4.20.9", dns: { zone: "example.internal" }, certificate: { mceName: PREP_C }, disableProxy: true }),
  file(PROD_B, "site1", { mastertag: "4.16.27", dns: { zone: "example.internal" }, certificate: { mceName: PROD_B } }),
  file(PROD_A, "site1", { mastertag: "4.16.27", dns: { zone: "example.internal" }, certificate: { mceName: PROD_A }, hosts: [`api.${PROD_A}.example.internal`, `${PROD_A}b`] }),
  file("ocp4-prod-mce-site2-a", "site2", { mastertag: "4.18.1", dns: { zone: "example.internal", site: "site2" } }),
];

const values = (text: string): Values => {
  const parsed = parseValuesYaml(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.values;
};
const start = (draft = {}, name = NEW, lifecycle = "prod", site = "site1") => draftText(draft, sourceOf(draft, FILES, site, lifecycle), FILES, name);

describe("the MCE a new one starts from", () => {
  it("is the site's first of the same lifecycle, else one of the convention, else any that sets something", () => {
    expect(sourceOf({}, FILES, "site1", "prod")).toBe(PROD_A);
    expect(sourceOf({}, FILES, "site1", "prep")).toBe(PREP_C);
    expect(sourceOf({}, FILES, "site1", "test")).toBe(PREP_C);
    expect(sourceOf({}, [file("lab", "site1", { a: 1 }), ...FILES], "site1", "dev")).toBe(PREP_C);
    expect(sourceOf({}, [file("lab", "site1", { a: 1 })], "site1", "dev")).toBe("lab");
  });

  it("is never one of another site, an empty file or one that could not be used", () => {
    expect(sourceOf({}, FILES, "site3", "prod")).toBeNull();
    expect(sourceOf({}, [file(PROD_A, "site1", {}), file(PROD_B, "site1", {}, "not valid YAML")], "site1", "prod")).toBeNull();
  });

  it("is the one chosen, or none", () => {
    expect(sourceOf({ from: PREP_C }, FILES, "site1", "prod")).toBe(PREP_C);
    expect(sourceOf({ from: null }, FILES, "site1", "prod")).toBeNull();
    expect(start({ from: null })).toBe("");
  });
});

describe("the new MCE's file", () => {
  it("is the source's with the new name wherever the source's stood whole", () => {
    expect(values(start())).toEqual({
      mastertag: "4.16.27", dns: { zone: "example.internal" }, certificate: { mceName: NEW }, hosts: [`api.${NEW}.example.internal`, `${PROD_A}b`],
    });
  });

  it("follows the name after an edit, and keeps the edit", () => {
    const draft = { from: PROD_A, text: lift(start().replace("4.16.27", "4.17.1"), NEW) };
    expect(draftText(draft, PROD_A, FILES, NEW)).toContain(`mceName: ${NEW}`);
    const next = values(draftText(draft, PROD_A, FILES, "ocp4-test-mce-site1-e"));
    expect(next.mastertag).toBe("4.17.1");
    expect(next.certificate).toEqual({ mceName: "ocp4-test-mce-site1-e" });
  });

  it("is sent as it is, or not at all when it sets nothing", () => {
    expect(valuesToSend("# why\na: 1\n")).toBe("# why\na: 1\n");
    expect(valuesToSend("")).toBeUndefined();
    expect(valuesToSend("# nothing yet\n")).toBeUndefined();
  });
});

describe("a value worth a look", () => {
  const look = (path: string[], value: unknown, site = "site1") => worthALook(FILES, site, NEW, path, value);

  it("is one the site's MCEs of its lifecycle do not share: who has what", () => {
    expect(look(["mastertag"], "4.17.1")).toBe(`Also at site1: 4.16.27 (${PROD_B}, ${PROD_A})`);
    // Prod and prep differ on purpose
    expect(look(["mastertag"], "4.16.27")).toBeNull();
  });

  it("is compared with all of the site's when none of its lifecycle sets it", () => {
    const test = (value: unknown) => worthALook(FILES, "site1", "ocp4-test-mce-site1-d", ["mastertag"], value);
    expect(test("4.20.9")).toBe(`Also at site1: 4.16.27 (${PROD_B}, ${PROD_A})`);
    expect(look(["disableProxy"], false)).toBe(`Also at site1: true (${PREP_C})`);
  });

  it("is not one they agree on, nor the MCE's own name", () => {
    expect(look(["dns", "zone"], "example.internal")).toBeNull();
    expect(look(["certificate", "mceName"], NEW)).toBeNull();
    expect(look(["certificate", "mceName"], PROD_A)).toContain("Also at site1");
    // One MCE of the site sets it, and it agrees
    expect(look(["disableProxy"], true)).toBeNull();
  });

  it("is one no MCE at the site sets, or none at all", () => {
    expect(look(["dns", "site"], "site2")).toBe("No MCE at site1 sets it. Elsewhere: site2 (ocp4-prod-mce-site2-a)");
    expect(look(["disableProxi"], true)).toBe("No other MCE sets it.");
  });
});

describe("the keys to add", () => {
  it("are those the draft lacks, the site's first, with what they are there under the new name", () => {
    const offered = offeredKeys(FILES, "site1", NEW, { mastertag: "4.16.27", dns: { zone: "x" } });
    expect(offered.map((k) => [pathLabel(k.path), k.value, k.here])).toEqual([
      ["certificate.mceName", NEW, true],
      ["disableProxy", true, true],
      ["hosts", [`api.${NEW}.example.internal`, `${PROD_A}b`], true],
      ["dns.site", "site2", false],
    ]);
  });

  it("never replace a value already there", () => {
    expect(canAdd({ a: { b: 1 } }, ["a", "c"])).toBe(true);
    expect(canAdd({}, ["a", "b", "c"])).toBe(true);
    expect(canAdd({ a: { b: 1 } }, ["a", "b"])).toBe(false);
    expect(canAdd({ a: { b: 1 } }, ["a"])).toBe(false);
    expect(canAdd({ a: true }, ["a", "b"])).toBe(false);
    expect(canAdd({}, [""])).toBe(false);
    expect(canAdd({}, ["a", ""])).toBe(false);
    expect(offeredKeys(FILES, "site2", "n", { dns: false }).map((k) => pathLabel(k.path))).not.toContain("dns.zone");
  });

  it("show a value in one line", () => {
    expect(shortValue("")).toBe('""');
    expect(shortValue(["a", "b"])).toBe('["a","b"]');
    expect(shortValue(null)).toBe("null");
    expect(shortValue("x".repeat(100))).toHaveLength(80);
  });
});
