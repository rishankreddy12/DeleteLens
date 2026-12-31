import { waitUntil } from "@vercel/functions";
import { throttle } from "./auth.mjs";

// Only the public liveness probe is retried. Render can return an HTML
// interstitial (even with status 200) before routing to the JVM.
export function createWakeGate({
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  probe = (url, options) => fetch(url, options),
} = {}) {
  let readyUntil = 0;
  let pending;

  async function wake(origin) {
    const deadline = now() + 100_000;
    let delay = 500;
    while (now() < deadline) {
      let response;
      try {
        // Use an ordinary application URL, not Render's health check path.
        // Allow the router to hold the first connection through spin-up.
        response = await probe(new URL("/", origin), {
          headers: { Accept: "application/json" },
          redirect: "manual",
          cache: "no-store",
          signal: AbortSignal.timeout(Math.min(70_000, deadline - now())),
        });
        if (response.ok && isJson(response)) {
          const result = await response.json();
          if (result.status !== "up") return false;
          readyUntil = now() + 60_000;
          return true;
        }
        await response.body?.cancel();
        if (response.status >= 400 && response.status < 500) return false;
      } catch {
        // Network or parsing error while the free instance starts.
      }
      await sleep(Math.min(delay, Math.max(0, deadline - now())));
      delay = Math.min(delay * 2, 8000);
    }
    // A request can join a shared probe just before the background budget
    // expires. It still needs standby, even if its own timer hasn't fired.
    return USE_STANDBY;
  }

  return {
    ready(origin) {
      if (now() < readyUntil) return Promise.resolve(true);
      // A single Vercel instance shares only readiness, never user responses.
      pending ??= wake(origin).finally(() => {
        pending = undefined;
      });
      return pending;
    },
    invalidate() {
      readyUntil = 0;
    },
  };
}

const render = createWakeGate();
// A unique pre-dispatch result, distinct from any upstream response/error.
export const USE_STANDBY = Symbol("use-standby");
const isJson = (res) =>
  res.headers.get("content-type")?.startsWith("application/json");

async function chooseBackend(origin) {
  const ready = render.ready(origin);
  let timer;
  try {
    const decision = await Promise.race([
      ready,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(USE_STANDBY), 1200);
      }),
    ]);
    if (decision === USE_STANDBY) waitUntil(ready);
    return decision;
  } finally {
    clearTimeout(timer);
  }
}

// The browser stays on the original Vercel domain. Forward only the application
// cookie and explicit headers. The upstream URL and key are server configuration.
export async function forwardToSpring(req, res, path, url) {
  const origin = process.env.DL_SPRING_ORIGIN;
  const key = process.env.DL_GATEWAY_KEY;
  if (
    !/^https:\/\/[a-z0-9-]+\.(?:onrender\.com|(?:[a-z0-9-]+\.)*run\.app)$/.test(
      origin,
    ) ||
    !key ||
    key.length < 32
  )
    throw Error("Spring configuration unavailable");
  if (!/^[a-z0-9/-]+$/i.test(path) || path.includes("//"))
    return res.status(404).json({ message: "Not found." });
  if (!["GET", "POST"].includes(req.method))
    return res.status(405).json({ message: "Unsupported method." });
  const cookie = (req.headers.cookie || "").match(
    /(?:^|;\s*)(__Host-dl_session=[A-Za-z0-9_-]{43})(?:;|$)/,
  )?.[1];
  const headers = {
    "X-DL-Gateway": key,
    "X-DL-IP": String(
      req.headers["x-vercel-forwarded-for"] || req.socket?.remoteAddress || "",
    )
      .split(",")[0]
      .trim(),
  };
  if (cookie) headers.Cookie = cookie;
  if (req.headers.origin) headers.Origin = req.headers.origin;
  const onRender = origin.endsWith(".onrender.com");
  if (onRender && !cookie && path === "session" && req.method === "GET") {
    // Without an application cookie there is no account to resolve. Retain
    // the same shared read limit and overlap JVM startup with guest browsing.
    await throttle("api:read:" + headers["X-DL-IP"], 480, 60);
    waitUntil(render.ready(origin));
    res.setHeader("Server-Timing", "guest");
    return res.status(200).json({ authenticated: false, canSignUp: true });
  }
  if (req.method === "POST") {
    headers["Content-Type"] = "application/json";
    headers["X-DeleteLens"] = "workspace";
  }
  const destination = new URL("/api/" + path, origin);
  destination.search = url.search;
  destination.searchParams.delete("route");
  const decision = onRender ? await chooseBackend(origin) : true;
  if (decision === USE_STANDBY) {
    res.setHeader("Server-Timing", "standby");
    return USE_STANDBY;
  }
  if (!decision) {
    res.setHeader("Retry-After", "5");
    return res
      .status(504)
      .json({ message: "The service is still starting. Try again shortly." });
  }
  res.setHeader("Server-Timing", "spring");
  let upstream;
  try {
    upstream = await fetch(destination, {
      method: req.method,
      headers,
      redirect: "error",
      body: req.method === "POST" ? JSON.stringify(req.body ?? {}) : undefined,
      signal: AbortSignal.timeout(85000),
    });
    if (!isJson(upstream)) {
      await upstream.body?.cancel();
      throw Error("Spring response unavailable");
    }
  } catch (error) {
    // A write may already have committed. Recheck readiness on the next
    // request instead of repeating the operation or falling back to Node.
    render.invalidate();
    throw error;
  }
  const payload = await upstream.text();
  for (const header of ["set-cookie", "retry-after"]) {
    const value = upstream.headers.get(header);
    if (value) res.setHeader(header, value);
  }
  res
    .status(upstream.status)
    .setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(payload);
}
