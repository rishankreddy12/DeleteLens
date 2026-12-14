import { test, expect } from "@playwright/test";
import { join, basename } from "node:path";
test("owner setup, logout, and login guard workspaces", async ({ page }) => {
  let registered = false,
    signed = false,
    reads = 0;
  await page.route("**/*", async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/" || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p === "/" ? "index.html" : "assets/" + basename(p),
        ),
      });
    if (p === "/api/auth/logout") signed = false;
    if (p === "/api/auth/code")
      return route.fulfill({ json: { accepted: true } });
    if (p === "/api/auth/reset") {
      expect(route.request().postDataJSON().code).toBe("000071");
      return route.fulfill({ json: { reset: true } });
    }
    if (p === "/api/auth/signup") {
      expect(route.request().postDataJSON().code).toBe("012345");
      registered = true;
      signed = true;
    }
    if (p === "/api/auth/login") {
      if (route.request().postDataJSON().password !== "example passphrase")
        return route.fulfill({
          status: 401,
          json: { message: "Incorrect email or password." },
        });
      signed = true;
    }
    if (p === "/api/workspaces") {
      reads++;
      return route.fulfill({
        json: [{ name: "Private project", id: "one", mode: "SANDBOX" }],
      });
    }
    return route.fulfill({
      json: { authenticated: signed, canSignUp: !registered, readers: [] },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(
    page.getByRole("heading", { name: "Create your account" }),
  ).toBeVisible();
  expect(reads).toBe(0);
  await expect(page.locator(".diskTop")).toHaveCSS(
    "animation-name",
    "diskFloat",
  );
  await page.screenshot({
    path: "test-results/account.png",
    animations: "disabled",
  });
  const email = page.locator("[name=email]"),
    pwd = page.locator("[name=password]");
  await email.fill("owner@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("Verification code").fill("012345");
  await expect(page.getByRole("button", { name: /Resend in/ })).toBeDisabled();
  for (const length of [4, 21]) {
    await pwd.fill("a".repeat(length));
    await page.locator("[name=confirm]").fill("a".repeat(length));
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page.getByRole("alert")).toContainText("5–20");
  }
  await pwd.fill("example passphrase");
  await page.locator("[name=confirm]").fill("different");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("alert")).toContainText("do not match");
  await page.locator("[name=confirm]").fill("example passphrase");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByText("Private project")).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByText("Private project")).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 740 });
  await expect(page.locator(".wireFlow")).toHaveCSS(
    "animation-name",
    "wireFlow",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".wireFlow")).toHaveCSS("animation-name", "none");
  await page.screenshot({ path: "test-results/login.png" });
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await email.fill("owner@example.com");
  await page.getByRole("button", { name: "Send code" }).click();
  await page.getByLabel("Verification code").fill("000071");
  await pwd.fill("example passphrase");
  await page.locator("[name=confirm]").fill("example passphrase");
  await page.screenshot({
    path: "test-results/reset.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("status")).toContainText("Password reset");
  await email.fill("owner@example.com");
  await pwd.fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("alert")).toContainText("Incorrect");
  await pwd.fill("example passphrase");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("Private project")).toBeVisible();
  await page.goto("/?claim=1");
  await page.getByLabel("Import code").fill("test-code");
  await page.getByRole("button", { name: "Import workspaces" }).click();
  await expect(page.getByText("Private project")).toBeVisible();
});
