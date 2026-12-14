import { test, expect } from "@playwright/test";
import { login } from "./session";
test("private API, CSRF, session lifecycle and empty creation choices", async ({
  page,
}) => {
  const req = page.request;
  expect((await req.get("/api/workspaces", { maxRedirects: 0 })).status()).toBe(
    401,
  );
  await login(page);
  expect((await req.get("/api/workspaces")).status()).toBe(200);
  expect(
    (
      await req.post("/api/workspaces", {
        data: { name: "Should never persist", mode: "SANDBOX" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await req.get("/api/workspaces", {
        headers: { Origin: "https://untrusted.invalid" },
      })
    ).status(),
  ).toBe(403);
  expect(await page.getByText("Open commerce lab").count()).toBe(0);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/login.html/);
  expect((await req.get("/api/workspaces", { maxRedirects: 0 })).status()).toBe(
    401,
  );
});
