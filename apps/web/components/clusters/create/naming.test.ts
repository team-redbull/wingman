import { describe, expect, it } from "vitest";
import type { Mce } from "@/types";
import { envFromName, nameProblems, siteFromName } from "./naming";

const mce = (over: Partial<Mce>): Mce =>
  ({ name: "ocp4-prod-mce-site1-a", site: "site1", env: "prod", follows_convention: true, ...over }) as Mce;

describe("the naming convention while typing (ADR-0014)", () => {
  it("accepts a name that follows the site's convention and the MCE's env", () => {
    expect(nameProblems("ocp4-prod-web-site1-a", "site1", mce({}), undefined)).toEqual([]);
    expect(nameProblems("ocp4-prod-web-site1", "site1", undefined, [mce({})])).toEqual([]);
  });

  it("says what is wrong: the DNS label, the shape, a numbered sequence, another env", () => {
    expect(nameProblems("Ocp4_Prod", "", undefined, undefined)).toEqual([
      "Use lowercase letters, digits and '-', starting and ending with a letter or digit",
    ]);
    expect(nameProblems(`ocp4-prod-${"x".repeat(60)}-site1`, "", undefined, undefined)).toEqual(["Longer than 63 characters"]);
    expect(nameProblems("web-site1", "site1", undefined, undefined)).toEqual(["Does not follow ocp4-<env>-<name>-site1[-<letter>]"]);
    expect(nameProblems("ocp4-prod-web-site1-1", "site1", undefined, undefined)).toEqual([
      'The sequence "1" must be one letter, a to z (-a, -b, …): a number is not the convention',
    ]);
    expect(nameProblems("ocp4-prep-web-site1-a", "site1", mce({}), undefined)).toEqual([
      'Env "prep" does not match ocp4-prod-mce-site1-a (env "prod")',
    ]);
    expect(nameProblems("ocp4-prep-web-site1-a", "site1", undefined, [mce({})])).toEqual([
      'No "prep" MCE on site1 follows the convention, so this env cannot be created there',
    ]);
  });

  it("reads the site from a name, the longest site first, and the env only when a cluster can be placed in it", () => {
    expect(siteFromName("ocp4-prod-web-site-a-b", ["site", "site-a"])).toBe("site-a");
    expect(siteFromName("ocp4-prod-web-site9", ["site1"])).toBeNull();
    expect(envFromName("ocp4-prep-web-site1-a", "site1")).toBe("prep");
    expect(envFromName("ocp4-test-web-site1-a", "site1")).toBeNull();
  });

  it("puts this network's site prefix before the site (ADR-0014's 2026-12-22 amendment)", () => {
    expect(nameProblems("ocp4-prod-web-fsite1-a", "site1", mce({}), undefined, "f")).toEqual([]);
    expect(nameProblems("ocp4-prod-web-site1-a", "site1", mce({}), undefined, "f")).toEqual([
      "Does not follow ocp4-<env>-<name>-fsite1[-<letter>]",
    ]);
    expect(siteFromName("ocp4-prod-web-fsite1-a", ["site1", "site2"], "f")).toBe("site1");
    expect(siteFromName("ocp4-prod-web-fsite1-a", ["site1", "site2"])).toBeNull();
    expect(envFromName("ocp4-prep-web-fsite1-a", "site1", "f")).toBe("prep");
  });

  it("takes dev as a fourth env, on a dev MCE, though no cluster is placed in it (ADR-0014's 2026-12-08 amendment)", () => {
    const devMce = mce({ name: "ocp4-dev-mce-site1-a", env: "dev" });
    expect(nameProblems("ocp4-dev-demo-site1-a", "site1", devMce, undefined)).toEqual([]);
    expect(nameProblems("ocp4-dev-demo-site1-a", "site1", undefined, [devMce])).toEqual([]);
    expect(nameProblems("ocp4-dev-demo-site1-a", "site1", mce({}), undefined)).toEqual([
      'Env "dev" does not match ocp4-prod-mce-site1-a (env "prod")',
    ]);
    expect(siteFromName("ocp4-dev-demo-site1-a", ["site1"])).toBe("site1");
    expect(envFromName("ocp4-dev-demo-site1-a", "site1")).toBeNull();
  });
});
