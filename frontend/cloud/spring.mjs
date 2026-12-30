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
  if (req.method === "POST") {
    headers["Content-Type"] = "application/json";
    headers["X-DeleteLens"] = "workspace";
  }
  const destination = new URL("/api/" + path, origin);
  destination.search = url.search;
  destination.searchParams.delete("route");
  const upstream = await fetch(destination, {
    method: req.method,
    headers,
    redirect: "error",
    body: req.method === "POST" ? JSON.stringify(req.body ?? {}) : undefined,
    signal: AbortSignal.timeout(85000),
  });
  if (!upstream.headers.get("content-type")?.startsWith("application/json"))
    throw Error("Spring response unavailable");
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
