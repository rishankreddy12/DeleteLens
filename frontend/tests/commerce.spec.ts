import { test, expect } from "@playwright/test";
import { login, post, sandbox } from "./session";
test("isolated schema, cascade and restriction", async ({ page }) => {
  await login(page);
  const w = await sandbox(page);
  const col = (name: string, pk = false) => ({
    name,
    type: "integer",
    pk,
    required: true,
    unique: false,
    initial: "",
  });
  await post(page, w.base + "/tables", {
    name: "accounts",
    columns: [col("id", true)],
  });
  await post(page, w.base + "/tables", {
    name: "entries",
    columns: [col("id", true), col("account_id")],
  });
  const cat = await (
    await page.request.get("/api" + w.base + "/schema")
  ).json();
  const [p, c] = Object.values(cat.tables) as { id: string }[];
  await post(page, w.base + "/relationships", {
    child: c.id,
    parent: p.id,
    from: ["account_id"],
    to: ["id"],
    action: "CASCADE",
    onUpdate: "NO ACTION",
    deferred: false,
  });
  await post(page, w.base + "/tables/" + p.id + "/rows", { id: "8" });
  await post(page, w.base + "/tables/" + c.id + "/rows", {
    id: "27",
    account_id: "8",
  });
  await page.reload();
  await page.getByText(w.name, { exact: true }).click();
  await page.locator("tbody tr").first().click();
  await page.getByText("Preview deletion").click();
  await expect(page.locator(".metrics strong")).toHaveText([
    "2",
    "0",
    "2",
    "0",
  ]);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByText("What-if comparison").click();
  await page.getByLabel("entries_account_id_fkey").selectOption("RESTRICT");
  await page.getByText("Compare rules").click();
  await expect(page.getByText("BLOCKED", { exact: true })).toBeVisible();
  await expect(
    page.locator(".summary").last().locator(".metrics strong").first(),
  ).toHaveText("0");
  const runs = await (
    await page.request.get("/api" + w.base + "/simulations")
  ).json();
  const uri = "/api/simulations/" + runs[0].id + "/graph?limit=1&workspace=";
  const graph = await (await page.request.get(uri + w.id)).json();
  expect(graph.effectsTotal).toBe(2);
  expect(graph.effects).toHaveLength(1);
  const other = await sandbox(page);
  expect((await page.request.get(uri + other.id)).status()).toBe(404);
  expect(
    (
      await page.request.get("/api" + other.base + "/tables/" + p.id + "/rows")
    ).ok(),
  ).toBeFalsy();
  await page.getByText("Records", { exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
});
