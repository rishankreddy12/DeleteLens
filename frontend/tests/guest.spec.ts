import { test, expect } from "@playwright/test";
import { join, basename } from "node:path";
test("guest changes and previews stay in this browser", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/*", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/session")
      return route.fulfill({ json: { authenticated: false } });
    if (p.startsWith("/api/")) {
      requests.push(p);
      return route.abort();
    }
    return route.fulfill({
      path: join(
        "dist-cloud",
        p.startsWith("/assets/") ? "assets/" + basename(p) : "index.html",
      ),
    });
  });
  const press = (name: string) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await expect(page.locator(".brand img")).toHaveJSProperty("naturalWidth", 64);
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
    "href",
    "/assets/deletelens.svg",
  );
  await expect(
    page.getByRole("heading", { name: "Campus Impact Lab" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.screenshot({ path: "test-results/guest.png" });
  await page.setViewportSize({ width: 1366, height: 900 });
  await press("Open test database");
  await press("Add records");
  await page.getByLabel("id row 1").fill("5");
  await page.getByLabel("name row 1").fill("Test Guest");
  await press("Insert records");
  await expect(page.getByText(/Added 1/)).toBeVisible();
  await press("Close");
  await page.reload();
  await expect(page.getByText("Test Guest")).toBeVisible();
  await page.getByLabel("Select row 1").click();
  await page.getByRole("button", { name: /Preview deletion/ }).click();
  await expect(page.getByText("Deletion impact")).toBeVisible();
  await expect(page.getByText("Unlock all features")).toBeHidden();
  await page.reload();
  await expect(page.getByText("Deletion impact")).toBeVisible();
  await press("Records");
  await page.getByLabel("Select row 2").click();
  await page.getByRole("button", { name: /Preview deletion/ }).click();
  await press("Keep exploring");
  await expect(page.locator("main")).toContainText("library_loans");
  await page.getByText("What-if comparison").click();
  await page
    .getByLabel("library_loans_student_id_fkey")
    .selectOption("CASCADE");
  await press("Compare rules");
  await expect(page.locator(".summary").last()).toContainText(
    "Within supported model",
  );
  await press("History");
  await expect(page.locator(".past")).toHaveCount(3);
  await press("SQL editor");
  await expect(page.getByText("Unlock all features")).toBeVisible();
  await press("Keep exploring");
  page.once("dialog", (d) => d.accept());
  await press("Reset sample");
  await press("Open test database");
  await expect(page.getByText("Maya Rao")).toBeVisible();
  await expect(page.getByText("Test Guest")).toHaveCount(0);
  expect(requests).toEqual([]);
});
