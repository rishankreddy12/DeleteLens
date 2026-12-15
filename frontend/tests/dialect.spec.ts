import { test, expect } from "@playwright/test";
import { join, basename } from "node:path";
for (const dialect of ["MySQL", "SQLite"]) {
  test(
    dialect + " workspace creation, reload and templates",
    async ({ page }) => {
      let created = false;
      const w = {
        id: "one",
        name: "School",
        mode: "SANDBOX",
        dialect,
        native: true,
        created: new Date().toISOString(),
      };
      await page.route("**/*", (route) => {
        const r = route.request(),
          path = new URL(r.url()).pathname;
        if (path === "/api/session")
          return route.fulfill({
            json: {
              authenticated: true,
              readers: [],
              engines: { SQLite: true, MySQL: true },
            },
          });
        if (path === "/api/workspaces") {
          if (r.method() === "POST") {
            expect(r.postDataJSON()).toEqual({
              name: w.name,
              mode: w.mode,
              dialect,
            });
            created = true;
            return route.fulfill({ json: w });
          }
          return route.fulfill({ json: created ? [w] : [] });
        }
        if (path.endsWith("/schema"))
          return route.fulfill({
            json: {
              dialect,
              native: true,
              tables: {},
              relationships: [],
              fingerprint: "test",
            },
          });
        return route.fulfill({
          path: join(
            "dist-cloud",
            path.startsWith("/assets/")
              ? "assets/" + basename(path)
              : "index.html",
          ),
        });
      });
      const click = (name: string) =>
        page
          .getByRole("button", { name, exact: true })
          .click({ timeout: 5000 });
      await page.goto("/");
      await click("New workspace");
      await expect(page.getByLabel("Database type")).toHaveValue("PostgreSQL");
      await page.getByLabel("Database type").selectOption(dialect);
      await page.getByLabel("Workspace name").fill(w.name);
      await page.screenshot({
        path: "test-results/" + dialect + ".png",
        animations: "disabled",
      });
      await click("Create workspace");
      await expect(page.getByText("Create your first table")).toBeVisible();
      await page.reload();
      await click("Use table designer");
      await expect(page.getByLabel("Type 1", { exact: true })).toHaveValue(
        dialect === "MySQL" ? "int" : "integer",
      );
      await click("Close");
      await click("Write SQL");
      await click("Engine version");
      await expect(page.getByLabel("Sandbox SQL")).toHaveValue(
        dialect === "MySQL" ? "SELECT VERSION();" : "SELECT sqlite_version();",
      );
      await page.getByLabel("Sandbox SQL").fill("");
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Create table" })
        .click();
      await expect(page.getByLabel("Sandbox SQL")).toHaveValue(
        dialect === "MySQL" ? /AUTO_INCREMENT/ : /AUTOINCREMENT/,
      );
    },
  );
}
