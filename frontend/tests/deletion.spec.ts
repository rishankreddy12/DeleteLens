import { test, expect } from "@playwright/test";
import { join, basename } from "node:path";
test("guide destinations, confirmation, cancel and deletion recovery", async ({
  page,
}) => {
  let workspace = true,
    signed = true,
    calls = 0;
  await page.route("**/*", (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/" || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p === "/" ? "index.html" : "assets/" + basename(p),
        ),
      });
    if (p === "/api/session")
      return route.fulfill({
        json: { authenticated: signed, email: "reader@example.com" },
      });
    if (p === "/api/workspaces")
      return route.fulfill({
        json: workspace
          ? [
              {
                id: "1",
                name: "College",
                mode: "SANDBOX",
                created: "2026-01-01",
              },
            ]
          : [],
      });
    if (p.endsWith("/schema"))
      return route.fulfill({
        json: { tables: {}, relationships: [], fingerprint: "abc" },
      });
    if (p.endsWith("/delete")) {
      calls++;
      const data = route.request().postDataJSON();
      if (p === "/api/workspaces/1/delete" && data.confirmation === "College")
        workspace = false;
      else if (
        p === "/api/auth/delete" &&
        data.confirmation === "reader@example.com" &&
        data.password === "secret"
      )
        signed = false;
      else
        return route.fulfill({
          status: 403,
          json: { message: "Incorrect password." },
        });
      return route.fulfill({ json: { deleted: true } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/#/how-to-use");
  await page.getByRole("link", { name: "Open workspace settings" }).click();
  await expect(page.getByText(/Choose a workspace for/)).toBeVisible();
  await page.getByText("College").click();
  const dialog = page.getByRole("dialog");
  const click = (name: string) =>
    dialog.getByRole("button", { name, exact: true }).click();
  await expect(dialog).toContainText("Danger zone");
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("link", { name: "How to use" }).click();
  await page.getByRole("link", { name: "Open History" }).click();
  await expect(page.getByText("Run a preview to see it here.")).toBeVisible();
  await page.getByRole("link", { name: "Privacy" }).click();
  await page.getByRole("link", { name: "Workspace settings" }).click();
  await expect(dialog).toContainText("Danger zone");
  await page.screenshot({
    path: "test-results/danger.png",
    animations: "disabled",
  });
  await click("Delete workspace");
  await dialog.getByLabel(/Type .* to confirm/).fill("wrong");
  await expect(
    dialog.getByRole("button", { name: "Permanently delete workspace" }),
  ).toBeDisabled();
  await click("Cancel");
  expect(calls).toBe(0);
  await click("Delete workspace");
  await dialog.getByLabel(/Type .* to confirm/).fill("College");
  await click("Permanently delete workspace");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("College")).toHaveCount(0);
  await page.setViewportSize({ width: 350, height: 690 });
  await page.getByRole("button", { name: "Account settings" }).click();
  await click("Delete account");
  await click("Cancel");
  expect(calls).toBe(1);
  await click("Delete account");
  await dialog.getByLabel(/Type .* to confirm/).fill("reader@example.com");
  await dialog.getByLabel("Current password").fill("badpassword");
  await click("Permanently delete account");
  await expect(dialog.getByRole("alert")).toContainText("Incorrect password");
  await page.screenshot({
    path: "test-results/deletePhone.png",
    animations: "disabled",
  });
  await dialog.getByLabel("Current password").fill("secret");
  await click("Permanently delete account");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  expect(calls).toBe(3);
});
