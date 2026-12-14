import { test, expect } from "@playwright/test";
import { basename, join } from "node:path";
test("workspace artwork and navigation adapt to theme, motion and narrow screens", async ({
  page,
}) => {
  let imported = false;
  const code = "exampleCodeForTesting123";
  const copy = {
    id: "4",
    name: "School copy",
    created: "2026-12-14",
    mode: "SANDBOX",
  };
  await page.route("**/*", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/" || p.startsWith("/workspaces/") || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p.startsWith("/assets/") ? "assets/" + basename(p) : "index.html",
        ),
      });
    if (p === "/api/session")
      return route.fulfill({ json: { authenticated: true, readers: [] } });
    if (p.endsWith("/share")) {
      const generate =
        route.request().method() === "POST" &&
        route.request().postDataJSON().action === "generate";
      return route.fulfill({
        json: generate
          ? { code, expires: "2030-01-01T12:00:00Z" }
          : { expires: null },
      });
    }
    if (p === "/api/workspaces/import") {
      expect(route.request().postDataJSON()).toEqual({ code, name: copy.name });
      imported = true;
      return route.fulfill({ json: copy });
    }
    if (p === "/api/workspaces")
      return route.fulfill({
        json: [
          ...(imported ? [copy] : []),
          ...["Campus Impact Lab", "Commerce", "Test"].map((name, id) => ({
            id: String(id + 1),
            name,
            created: "2026-12-14",
            mode: "SANDBOX",
          })),
        ],
      });
    if (p.endsWith("/schema"))
      return route.fulfill({
        json: {
          tables: Object.fromEntries(
            [
              "students",
              "courses",
              "enrollments",
              "grades",
              "advising_notes",
              "library_loans",
            ].map((name, i) => [
              i + 1,
              {
                id: String(i + 1),
                name,
                columns: ["id", "name", "email"].map((name) => ({
                  name,
                  type: name === "id" ? "int" : "text",
                })),
                pk: ["id"],
              },
            ]),
          ),
          relationships: [],
          fingerprint: "1",
        },
      });
    return route.fulfill({
      json: [
        { id: "1", name: "Ravi", email: "ravi@example.com" },
        { id: "2", name: "Jane", email: "jane@example.com" },
      ],
    });
  });
  const capture = async (name: string, width: number) => {
    await page.setViewportSize({ width, height: 760 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await page.screenshot({
      path: "test-results/" + name + ".png",
      animations: "disabled",
    });
  };
  await page.goto("/");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("contentinfo")).toBeVisible();
  for (const name of ["How to use", "About", "Privacy"]) {
    await page.getByRole("link", { name, exact: true }).click();
    const info = page.getByRole("heading", { level: 1, name });
    await expect(info).toBeVisible();
    await capture(name.replaceAll(" ", ""), name === "Privacy" ? 375 : 1200);
    await page.getByRole("link", { name: "Back to app" }).click();
    await expect(info).toBeHidden();
  }
  await expect(page.getByText("Private workspaces")).toHaveCount(0);
  await expect(page.getByText("Campus Impact Lab")).toBeVisible();
  await expect(page.locator(".floatingPlate")).toHaveCSS(
    "animation-name",
    "levitate",
  );
  await expect(page.locator(".app")).toHaveClass(/dark/);
  await capture("dark", 1200);
  await expect(page.locator(".ambientBackground")).toHaveCSS("opacity", "0.3");
  await expect(page.locator(".ambientPulse").first()).toHaveCSS(
    "animation-name",
    "ambientFlow",
  );
  await page.getByLabel("Toggle theme").click();
  await capture("light", 1200);
  await page.getByLabel("Toggle theme").click();
  await capture("small", 375);
  const footer = page.getByRole("contentinfo");
  await expect(footer).not.toBeInViewport();
  await footer.scrollIntoViewIfNeeded();
  await expect(footer.getByText("Import database")).toBeInViewport();
  await page.getByRole("button", { name: "Share Campus Impact Lab" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Anyone");
  await dialog.getByText("Generate code").click();
  await expect(dialog.locator("input")).toHaveValue(code);
  await capture("share", 375);
  await dialog.getByText("Revoke code").click();
  await expect(dialog).toContainText("Code revoked.");
  await dialog.getByLabel("Close").click();
  await page.getByRole("button", { name: "Import database" }).click();
  await dialog.getByLabel("Share code").fill(code);
  await dialog.getByLabel("Workspace name").fill(copy.name);
  await dialog.getByRole("button", { name: "Import database" }).click();
  await expect(page.getByRole("heading", { name: copy.name })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".floatingPlate")).toHaveCSS(
    "animation-name",
    "none",
  );
  await page.getByText("Campus Impact Lab").click();
  await expect(page).toHaveURL(
    /\/workspaces\/campus-impact-lab\?tab=records&table=students$/,
  );
  await page.getByRole("button", { name: "courses", exact: true }).click();
  for (const tab of ["Schema", "Impact", "History", "Records"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp("tab=" + tab.toLowerCase() + "&table=courses$"),
    );
    await page.reload();
    await expect(
      page.getByRole("button", { name: tab, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("button", { name: "courses", exact: true }),
    ).toHaveClass(/active/);
  }
  await page.getByRole("button", { name: "students", exact: true }).click();
  await page.reload();
  await expect(page.locator(".ambientPulse").first()).toHaveCSS(
    "animation-name",
    "none",
  );
  await expect(page.getByRole("banner")).toContainText("Campus Impact Lab");
  await page.goBack();
  await expect(page).toHaveURL(/tab=records&table=courses$/);
  await page.goForward();
  await expect(page.getByRole("banner")).toContainText("Campus Impact Lab");
  await page.getByLabel("Select row 1").click();
  await capture("studio", 1280);
  await capture("phone", 375);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("button", { name: "Schema", exact: true }).click();
  const flow = page.locator(".diagram .react-flow");
  await expect(flow).toHaveCSS("background-color", "rgb(20, 20, 20)");
  await page.getByLabel("Toggle theme").click();
  await expect(flow).toHaveCSS("color-scheme", "light");
  await expect(flow).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await capture("schema", 1280);
  await page
    .getByRole("banner")
    .getByRole("button", { name: "Workspaces" })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: "Workspaces", exact: true }),
  ).toBeVisible();
});
