import { expect, type Page } from "@playwright/test";
export async function login(page: Page) {
  if (!process.env.DL_VERIFY_PASSWORD)
    throw new Error("Launch tests with scripts/test.ps1 -Browser");
  await page.goto("/");
  await expect(page).toHaveURL(/login.html/);
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DL_VERIFY_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("New workspace", { exact: true })).toBeVisible();
}
export async function post(page: Page, url: string, data: unknown) {
  const { token } = await (await page.request.get("/session/token")).json();
  const r = await page.request.post("/api" + url, {
    headers: { "X-CSRF-TOKEN": token },
    data,
  });
  if (!r.ok())
    throw new Error(
      "Rejected " + url + " " + r.status() + " " + (await r.text()),
    );
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
export async function sandbox(page: Page) {
  const name = "Verification " + crypto.randomUUID();
  const w = await post(page, "/workspaces", { name, mode: "SANDBOX" });
  return { name, id: w.id, base: "/workspaces/" + w.id };
}
