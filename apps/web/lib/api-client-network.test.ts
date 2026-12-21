import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, isApiError } from "./api-client";
import { setRequestNetwork } from "./remote-network";

/**
 * The API client while another network is shown (ADR-0081): a mirrored read
 * goes to that network's copy, anything else is refused without a request.
 */
describe("the API client with another network shown", () => {
  const sent: string[] = [];

  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal("fetch", async (path: string) => {
      sent.push(path);
      return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    setRequestNetwork("network2");
  });

  afterEach(() => {
    setRequestNetwork(null);
    vi.unstubAllGlobals();
  });

  it("sends a mirrored read to the other network's copy", async () => {
    await api.get("/api/day1/clusters");
    expect(sent).toEqual(["/api/day1/networks/network2/clusters"]);
  });

  it("refuses a write before it is sent", async () => {
    const error = await api.patch("/api/day1/clusters/x", {}).catch((e: unknown) => e);
    expect(isApiError(error, "FORBIDDEN")).toBe(true);
    expect((error as Error).message).toBe("network2 is read-only here");
    expect(sent).toEqual([]);
  });

  it("answers a read the copy does not carry as not available, without asking this network", async () => {
    const error = await api.get("/api/day1/approvals").catch((e: unknown) => e);
    expect(isApiError(error, "FEATURE_DISABLED")).toBe(true);
    expect(isApiError(error, 501)).toBe(true);
    expect((error as Error).message).toBe("Not available for network2");
    expect(sent).toEqual([]);
  });

  it("sends everything as it is once this network is shown again", async () => {
    setRequestNetwork(null);
    await api.get("/api/day1/approvals");
    expect(sent).toEqual(["/api/day1/approvals"]);
  });
});
