import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits through a cold start, an HTML placeholder and a transient gateway failure", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response("starting", { status: 503 }))
    .mockResolvedValueOnce(new Response("<html>Loading</html>"))
    .mockRejectedValueOnce(new TypeError("temporary"))
    .mockResolvedValueOnce(Response.json({ status: "up" }))
    .mockResolvedValueOnce(Response.json({ authenticated: true }));
  vi.stubGlobal("fetch", get);
  const { cloudRequest } = await import("./cloudTransport");
  const result = cloudRequest("/api/session", {});
  await vi.advanceTimersByTimeAsync(30000);
  expect((await result).text).toContain("authenticated");
  expect(get.mock.calls.map(([path]) => path)).toEqual([
    "/api/session",
    "/api/health",
    "/api/health",
    "/api/health",
    "/api/session",
  ]);
});

it("shares a readiness check across writes and never replays a POST", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ status: "up" }))
    .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
    .mockRejectedValueOnce(new TypeError("lost reply"));
  vi.stubGlobal("fetch", send);
  const { cloudRequest } = await import("./cloudTransport");
  const results = await Promise.allSettled(
    ["auth/code", "workspaces"].map((path) =>
      cloudRequest("/api/" + path, { method: "POST" }),
    ),
  );
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(send).toHaveBeenCalledTimes(3);
  expect(
    send.mock.calls.filter(([path]) => path === "/api/health"),
  ).toHaveLength(1);
});

it.each([400, 401, 403, 429, 500])(
  "passes application errors through once (%i)",
  async (status) => {
    const get = vi
      .fn()
      .mockResolvedValue(Response.json({ message: "stop" }, { status }));
    vi.stubGlobal("fetch", get);
    const { cloudRequest } = await import("./cloudTransport");
    expect((await cloudRequest("/api/session", {})).response.status).toBe(
      status,
    );
    expect(get).toHaveBeenCalledTimes(1);
  },
);

it("bounds the wait when the service stays unavailable", async () => {
  const get = vi.fn(async () => new Response("", { status: 503 }));
  vi.stubGlobal("fetch", get);
  const { cloudRequest } = await import("./cloudTransport");
  const assertion = expect(
    cloudRequest("/api/auth/code", { method: "POST" }),
  ).rejects.toMatchObject({ name: "TimeoutError" });
  await vi.advanceTimersByTimeAsync(301000);
  await assertion;
  expect(get.mock.calls.length).toBeLessThan(50);
});
