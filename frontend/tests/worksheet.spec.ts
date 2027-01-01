import { test, expect } from "@playwright/test";
import { basename, join } from "node:path";

test("table designer, spreadsheet paste and SQL results", async ({ page }) => {
  test.skip(
    !process.env.DL_TEST_WORKSHEET,
    "Requires isolated PostgreSQL verification cluster",
  );
  const url = new URL(process.env.DATABASE_URL!);
  expect([url.hostname, url.port, url.pathname, process.env.NODE_ENV]).toEqual([
    "127.0.0.1",
    "55481",
    "/playground",
    "test",
  ]);
  const { dispatch } = await import("../../cloud-backend/tests/http.mjs");
  const { db, initialize } = await import("../cloud-tests/fixtures.mjs");
  const account = { id: crypto.randomUUID() };
  await initialize();
  await db(
    "insert into dl_private.accounts(id,email,password_hash) values($1,$2,'test')",
    [account.id, account.id + "@example.test"],
  );
  const call = (method, path, params, data) =>
    dispatch(method, path, params, data, () => {}, account);
  const w = await call("POST", "workspaces", new URLSearchParams(), {
    name: "Worksheet browser",
    mode: "SANDBOX",
  });
  await page.route("**/*", async (route) => {
    const r = route.request(),
      u = new URL(r.url()),
      p = u.pathname;
    if (p === "/" || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p === "/" ? "index.html" : "assets/" + basename(p),
        ),
      });
    if (p === "/api/session")
      return route.fulfill({ json: { authenticated: true, readers: [] } });
    if (p === "/api/workspaces") return route.fulfill({ json: [w] });
    if (!p.startsWith("/api/")) return route.abort();
    const json = await call(
      r.method(),
      p.slice(5),
      u.searchParams,
      r.postDataJSON(),
    );
    await route.fulfill({ json });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto("/");
  await page.getByText("Worksheet browser").click();
  await click("Use table designer");
  const modal = page.getByRole("dialog");
  await modal.getByLabel("Table name").fill("teams");
  await click("Column");
  await modal.getByLabel("Column name 2").fill("name");
  await modal.getByLabel("Type 2").selectOption("text");
  await modal.getByRole("button", { name: "Create table" }).click();
  await click("Add records");
  await modal.getByLabel("id row 1").evaluate((el) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "1\tFirst\n2\tSecond");
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(modal.getByLabel("name row 2")).toHaveValue("Second");
  await click("Insert records");
  await expect(modal).toContainText("Inserted 2 into teams");
  await click("Close");
  await expect(page.locator("tbody")).toContainText("Second");
  await click("Edit structure");
  await modal.getByLabel("New name").fill("city");
  await modal.getByLabel("Default value").fill("Mumbai");
  await click("Review change");
  await expect(modal).toContainText("2 existing rows");
  await modal.getByLabel("Default value").fill("Pune");
  await expect(modal.getByRole("button", { name: "Apply change" })).toHaveCount(
    0,
  );
  await click("Review change");
  await click("Apply change");
  await expect(modal).toBeHidden();
  await expect(page.locator("tbody")).toContainText("Pune");
  await click("Edit structure");
  await click("Use SQL");
  const ddl = modal.getByLabel("Structure SQL");
  await expect(ddl).toHaveValue(/ALTER TABLE "teams"/);
  await expect(modal.getByLabel("Warning")).toBeVisible();
  await ddl.fill("ALTER TABLE teams ADD COLUMN nickname text;");
  await click("Review change");
  await expect(modal).toContainText("Add nickname");
  await ddl.fill("ALTER TABLE teams ADD COLUMN nickname text DEFAULT 'Team';");
  await expect(modal.getByRole("button", { name: "Apply change" })).toHaveCount(
    0,
  );
  await click("Review change");
  await expect(modal).toContainText("will modify the database structure");
  await expect(
    modal.getByRole("button", { name: "Apply change" }),
  ).toBeInViewport();
  await page.setViewportSize({ width: 375, height: 740 });
  await modal
    .getByRole("button", { name: "Apply change" })
    .scrollIntoViewIfNeeded();
  expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await expect(modal.getByLabel("Warning")).toBeInViewport();
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.screenshot({
    path: "test-results/structure-sql.png",
    animations: "disabled",
  });
  await click("Apply change");
  await expect(modal).toBeHidden();
  await expect(page.locator("thead")).toContainText("nickname");
  await call(
    "POST",
    "workspaces/" + w.id + "/worksheet",
    new URLSearchParams(),
    { sql: "CREATE TABLE schedules(id int PRIMARY KEY)" },
  );
  await click("Sync schema");
  await expect(page.getByText(/Added table .*schedules/)).toBeVisible();
  await click("SQL editor");
  await modal
    .getByLabel("Sandbox SQL")
    .fill("SELECT name FROM teams WHERE id = 2;");
  await click("Run SQL");
  await expect(modal.locator("td")).toHaveText("Second");

  await expect(
    page.getByRole("button", { name: "Insert row", exact: true }),
  ).toHaveCount(0);
  await modal
    .getByLabel("Sandbox SQL")
    .fill(
      "CREATE TABLE members (id int primary key, team int references teams(id) on delete cascade on update cascade); INSERT INTO members VALUES(1,1);",
    );
  await click("Run SQL");
  await expect(modal).toContainText("Inserted 1 into members");
  for (const sql of [
    "UPDATE teams SET id=3 WHERE id=1",
    "DELETE FROM teams WHERE id=1",
    "TRUNCATE teams CASCADE",
  ]) {
    await modal.getByLabel("Sandbox SQL").fill(sql);
    await click("Preview impact");
    await expect(
      page.getByRole("heading", { name: sql.split(" ")[0] + " impact" }),
    ).toBeVisible();
    const edges = page.locator(".react-flow__edge-path");
    await expect(edges).toHaveCount(2);
    await expect(edges.first()).toHaveCSS("stroke", "rgb(239, 68, 68)");
    await expect(page.locator(".queryImpact tbody")).toContainText("First");
    await click("Edit query");
    await expect(modal.getByLabel("Sandbox SQL")).toHaveValue(sql);
  }
});
