import { test, expect } from "@playwright/test";
import { join, basename } from "node:path";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/" || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p === "/" ? "index.html" : "assets/" + basename(p),
        ),
      });
    if (p === "/api/health") return route.fulfill({ json: { status: "up" } });
    if (p === "/api/session")
      return route.fulfill({ json: { authenticated: true } });
    if (p === "/api/workspaces")
      return route.fulfill({
        json: [
          { id: "1", name: "Test DB", mode: "SANDBOX", created: "2026-12-14" },
        ],
      });
    if (p.endsWith("/schema"))
      return route.fulfill({
        json: {
          tables: { one: { id: "one", name: "students", pk: [], columns: [] } },
          relationships: [],
          fingerprint: "abc",
        },
      });
    if (p.startsWith("/api/")) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, path: "dist-cloud/404.html" });
  });
});

test("missing nested URL has a usable mobile fallback with reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 620 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/broken/link");
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.screenshot({ path: "test-results/missing.png" });
  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page.getByText("Test DB")).toBeVisible();
});

test("a sleeping service recovers without a manual retry", async ({ page }) => {
  await page.route(
    "**/api/session",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await page.goto("/");
  await expect(page.getByText("Test DB")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("session, workspaces, schema, rows and history recover independently", async ({
  page,
}) => {
  for (const [url, status] of [
    ["**/api/session", 503],
    ["**/api/workspaces", 429],
    ["**/schema*", 404],
    ["**/rows*", 500],
    ["**/simulations", 200],
  ] as const) {
    await page.route(
      url,
      (route) =>
        route.fulfill({
          status,
          contentType: "text/html",
          body: "<b>private diagnostics</b>",
        }),
      // The transport retries a transient gateway response once after readiness.
      { times: status === 503 || status === 200 ? 2 : 1 },
    );
  }
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "temporarily unavailable",
  );
  await retry.click();
  await expect(page.getByRole("alert")).toContainText("Too many requests");
  await retry.click();
  await page.getByText("Test DB").click();
  await expect(page.getByRole("alert")).toContainText("could not be found");
  await retry.click();
  await expect(page.getByRole("alert")).toContainText("server error");
  await retry.click();
  await expect(page.getByText("No matching rows")).toBeVisible();
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("alert")).toContainText("unexpected response");
  await expect(page.getByText("Run a preview to see it here.")).toHaveCount(0);
  await retry.click();
  await expect(page.getByText("Run a preview to see it here.")).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.getByText(/You’re offline/)).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByText(/You’re offline/)).toHaveCount(0);
});

test("a render failure offers a clean reload", async ({ page }) => {
  await page.route(
    "**/api/workspaces",
    (route) => route.fulfill({ json: [null] }),
    { times: 1 },
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Reload page" }).click();
  await expect(page.getByText("Test DB")).toBeVisible();
});
