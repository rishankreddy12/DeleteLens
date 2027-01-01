// Only reads are safe to repeat. A lost POST response can still mean a committed write.
const wakeBudget = 300_000;
let readyUntil = 0;
let waking: Promise<void> | undefined;
const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function send(path: string, options: RequestInit, timeout: number) {
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  return { response, text: await response.text() };
}

function temporary(response: Response, text: string) {
  return (
    [502, 503, 504].includes(response.status) ||
    (response.ok && /^\s*</.test(text))
  );
}

async function probe() {
  const deadline = Date.now() + wakeBudget;
  let backoff = 750;
  while (Date.now() < deadline) {
    const result = await send(
      "/api/health",
      {},
      Math.max(1, Math.min(12000, deadline - Date.now())),
    ).catch((error) => {
      if (navigator.onLine === false) throw error;
      return null;
    });
    if (result) {
      const { response, text } = result;
      if (
        response.ok &&
        response.headers.get("content-type")?.includes("application/json") &&
        JSON.parse(text).status === "up"
      ) {
        readyUntil = Date.now() + 60_000;
        return;
      }
      if (!temporary(response, text)) throw Error("Readiness check failed");
    }
    await delay(Math.min(backoff, Math.max(0, deadline - Date.now())));
    backoff = Math.min(backoff * 2, 8000);
  }
  throw new DOMException("Startup timed out", "TimeoutError");
}

function waitForSpring() {
  return (waking ??= probe().finally(() => {
    waking = undefined;
  }));
}

export async function cloudRequest(path: string, options: RequestInit) {
  const read = (options.method ?? "GET") === "GET";
  if (waking || (!read && Date.now() >= readyUntil)) await waitForSpring();
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await send(
        path,
        options,
        read && Date.now() >= readyUntil ? 15000 : 95000,
      );
      if (!temporary(result.response, result.text)) {
        if (result.response.ok) readyUntil = Date.now() + 60_000;
        return result;
      }
      readyUntil = 0;
      if (!read || attempt > 0) return result;
    } catch (error) {
      readyUntil = 0;
      if (!read || attempt > 0 || navigator.onLine === false) throw error;
    }
    await waitForSpring();
  }
}
