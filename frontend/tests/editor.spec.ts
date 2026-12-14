import { login } from "./session";
import { test, expect } from "@playwright/test";
test("create and populate a sandbox table", async ({ page }) => {
  await login(page);
  await page.getByText("New workspace").click();
  await page
    .getByPlaceholder("Workspace name")
    .fill("Editor check " + Date.now());
  await page.getByRole("button", { name: "Sandbox", exact: true }).click();
  await page.getByText("Create workspace").click();
  await page.getByText("Create table", { exact: true }).click();
  const form = page.locator("form");
  await form.locator("input[name=name]").fill("teams");
  await form.getByText("Create table").click();
  await page.getByText("Add records").click();
  await form.locator("input").fill("23");
  await form.getByText("Add records").click();
  await expect(page.locator("td").last()).toHaveText("23");
  await page.locator("tbody tr").click();
  await page.getByText("Preview deletion").click();
  await expect(page.locator(".metrics strong")).toHaveText([
    "1",
    "0",
    "1",
    "0",
  ]);
});
