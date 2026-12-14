import { test, expect } from "@playwright/test";
import { basename, join } from "node:path";

test("sidebar limits the table list and keeps the selection visible", async ({
  page,
}) => {
  let count = 5;
  const requests: string[] = [];
  await page.route("**/*", async (route) => {
    const p = new URL(route.request().url()).pathname;
    requests.push(p);
    if (p === "/" || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p === "/" ? "index.html" : "assets/" + basename(p),
        ),
      });
    if (p === "/api/session")
      return route.fulfill({ json: { authenticated: true, readers: [] } });
    if (p === "/api/workspaces")
      return route.fulfill({
        json: [
          {
            name: "Sidebar check",
            mode: "SANDBOX",
            id: "1",
            created: "2026-02-03T15:00:00",
          },
        ],
      });
    if (p.endsWith("/schema")) {
      const tables = Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          i + 1,
          { id: String(i + 1), name: "table_" + (i + 1), columns: [], pk: [] },
        ]),
      );
      return route.fulfill({
        json: {
          tables,
          relationships: [],
          fingerprint: String(count),
          initial: new URL(route.request().url()).searchParams.has("initial")
            ? { id: "1", page: [{}] }
            : undefined,
        },
      });
    }
    if (p.endsWith("/simulations"))
      return route.fulfill({
        json: Array.from({ length: 30 }, (_, id) => ({
          id: String(id),
          status: "Complete",
          created: "2026-04-05T10:00:00",
        })),
      });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  await expect(page.locator(".cards")).toContainText("03/02/2026");
  await page.getByText("Sidebar check").click();
  await expect(page.getByLabel("Select row 1")).toBeAttached();
  expect(
    requests.filter(
      (p) => p.endsWith("/rows") || /Diagram-|elk\.bundled/.test(p),
    ),
  ).toEqual([]);
  const sidebar = page.getByRole("complementary");
  const title = page.locator("header .workspaceTitle");
  await expect(title).toHaveText("Sidebar check");
  await expect(title).toHaveCSS("font-weight", "700");
  await expect(title).toHaveCSS("font-size", "17px");
  await expect(sidebar).not.toContainText("Sidebar check");
  const settings = sidebar.getByRole("button", { name: "Settings" });
  await expect(settings.locator("svg")).toBeVisible();
  await expect(settings).toHaveCSS("margin-bottom", "20px");
  await settings.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  const tables = sidebar.getByRole("button", { name: /^table_/ });
  await expect(tables).toHaveCount(5);
  await expect(sidebar.getByText(/more|Show less/)).toHaveCount(0);
  for (const n of [6, 9]) {
    count = n;
    await sidebar.getByText("Sync schema").click();
    await sidebar.getByText("+" + (n - 5) + " more").click();
    await expect(tables).toHaveCount(n);
    const chevron = sidebar.locator(".tableToggle svg");
    await expect(chevron).toHaveCSS("transition-duration", "0.46s");
    await expect(chevron).toHaveCSS("transform", "matrix(0, -1, 1, 0, 0, 0)");
    await sidebar.getByText("table_" + n).click();
    await sidebar.getByText("Show less").click();
    await expect(chevron).toHaveCSS("transform", "none");
    await expect(tables).toHaveCount(5);
    await expect(sidebar.getByText("table_" + n)).toBeVisible();
  }

  const group = sidebar.getByRole("group", { name: "Table tools" });
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.locator(".past").first()).toContainText("05/04/2026");
  const main = page.locator(".studio > main");
  const position = () =>
    page.evaluate(() => [
      document.querySelector("aside")!.scrollTop,
      document.querySelector(".studio > main")!.scrollTop,
      window.scrollY,
    ]);
  await sidebar.evaluate((el) => (el.scrollTop = 0));
  await main.evaluate((el) => (el.scrollTop = 160));
  await expect.poll(position).toEqual([0, 160, 0]);
  await sidebar.evaluate((el) => (el.scrollTop = 80));
  await expect.poll(position).toEqual([80, 160, 0]);
  await main.evaluate((el) => (el.scrollTop = 0));
  await expect.poll(position).toEqual([80, 0, 0]);
  await sidebar.evaluate((el) => (el.scrollTop = 0));
  await expect(group.getByRole("button")).toHaveText([
    "Create table",
    "SQL editor",
  ]);
  await expect(sidebar).not.toContainText("Sandbox");
  const frame = page.locator("#workspace-sidebar");
  await expect(frame).toHaveCSS("transition-duration", "0.46s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(frame).toHaveCSS("transition-duration", "0s");
  await expect(sidebar.locator(".extraTables")).toHaveCSS(
    "transition-duration",
    "0s",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const size = () => frame.evaluate((el) => [el.offsetWidth, el.offsetHeight]);
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const axis = width > 850 ? 0 : 1;
    await expect.poll(async () => (await size())[axis]).toBeGreaterThan(150);
    await expect(sidebar).not.toContainText("PostgreSQL");
    await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
    const compact = () =>
      expect.poll(async () => (await size())[axis]).toBeLessThan(95);
    await compact();
    await expect(settings.locator("svg")).toBeVisible();
    await expect(settings.locator("span")).toHaveCSS("width", "1px");
    if (width > 850) {
      await page.mouse.move(500, 300);
      await page.mouse.move(30, 180);
      await expect.poll(async () => (await size())[axis]).toBeGreaterThan(180);
      await page.mouse.move(550, 250);
      await compact();
    }
    await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
    await expect.poll(async () => (await size())[axis]).toBeGreaterThan(150);
    await expect(sidebar.getByText("table_9")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
  }
});

test("preview cancels during submission and polling and explains blocked deletions", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let submitted = 0,
    polled = 0;
  const cancelled: string[] = [];
  await page.route("**/*", async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/" || p.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          p === "/" ? "index.html" : "assets/" + basename(p),
        ),
      });
    if (p === "/api/session")
      return route.fulfill({ json: { authenticated: true, readers: [] } });
    if (p === "/api/workspaces")
      return route.fulfill({
        json: [{ name: "Preview check", mode: "SANDBOX", id: "1" }],
      });
    if (p.endsWith("/schema"))
      return route.fulfill({
        json: {
          tables: {
            1: {
              id: "1",
              name: "students",
              columns: [{ name: "id", type: "int4" }],
              pk: ["id"],
            },
          },
          relationships: [],
          fingerprint: "f",
        },
      });
    if (p.endsWith("/rows")) return route.fulfill({ json: [{ id: "1" }] });
    if (p.endsWith("/simulations")) {
      const id = String(++submitted);
      if (id === "1") await gate;
      return route.fulfill({ json: { id } });
    }
    if (p.endsWith("/cancel")) {
      cancelled.push(p.split("/").at(-2)!);
      return route.fulfill({ json: {} });
    }
    if (p.endsWith("/simulations/2")) {
      polled++;
      return route.fulfill({ json: { state: "RUNNING" } });
    }
    if (p.endsWith("/simulations/3"))
      return route.fulfill({
        json: {
          state: "DONE",
          snapshot: "2026-09-04T15:00:00",
          fingerprint: "f",
          request: { tableId: "1", keys: [{ id: "1" }], overrides: {} },
          baseline: {
            status: "BLOCKED",
            effects: [
              ["s", "students", "ROOT"],
              ["e", "enrollments", "DELETE"],
              ["l", "library_loans", "CHECK"],
              ["g", "grades", "DELETE"],
            ].map(([id, table, action]) => ({
              id,
              table,
              action,
              key: { id: "1" },
              changes: {},
            })),
            edges: [
              ["e", "g", "CASCADE"],
              ["s", "e", "CASCADE"],
              ["s", "l", "RESTRICT"],
            ].map(([source, target, action]) => ({
              source,
              target,
              action,
              constraint: "fk",
            })),
            summary: {
              directDeletes: 1,
              cascadeDeletes: 2,
              blockingConstraints: 1,
            },
            warnings: [
              "No supporting index · enrollments_student_id_fkey",
              "Analysis incomplete",
            ],
            blockers: [41, 42].map(
              (id) =>
                'library_loans_student_id_fkey · library_loans {"id":"' +
                id +
                '"} · RESTRICT',
            ),
          },
        },
      });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  await page.getByText("Preview check").click();
  await page.getByLabel("Select row 1").click();
  const preview = page.getByRole("button", { name: /Preview deletion/ });
  await preview.click();
  const dialog = page.getByRole("dialog", { name: /Analyzing dependencies/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h2")).toHaveCSS("animation-duration", "1s");
  await expect(dialog.locator("h2")).toHaveCSS(
    "animation-iteration-count",
    "infinite",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  release();
  await expect.poll(() => cancelled).toEqual(["1"]);
  await preview.click();
  await expect.poll(() => polled).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => cancelled).toEqual(["1", "2"]);
  await preview.click();
  await expect(page.locator(".ruleNotice")).toHaveText(
    /2 records reference.*41.*42/,
  );
  await expect(page.locator(".diagram")).toBeVisible();
  await expect(page.locator(".summary")).not.toContainText(
    /Index suggestions|No supporting index/,
  );
  await expect(page.getByText("Analysis incomplete")).toBeVisible();
  await expect(dialog).toBeHidden();
  const trace = page.locator(".tracePanel");
  await expect(page.getByText(/Snapshot · 04\/09\/2026/)).toBeAttached();
  await expect(trace).toHaveAttribute("data-playback", "playing");
  await expect(page.locator(".traceInk")).toHaveCount(4);
  await expect(page.locator(".traceCaption")).toContainText("enrollments");
  await expect(page.locator(".traceCaption")).toContainText("library_loans");
  await expect(page.locator(".traceCount")).toHaveText("Level 2 / 3");
  await trace.getByText("Pause").click();
  await expect(trace).toHaveAttribute("data-playback", "paused");
  const offset = () =>
    page
      .locator(".traceInk")
      .nth(1)
      .evaluate((el) => getComputedStyle(el).strokeDashoffset);
  const frozen = await offset();
  const offsets = await trace
    .locator(".traceInk")
    .evaluateAll((els) =>
      els.map((el) => getComputedStyle(el).strokeDashoffset),
    );
  expect(offsets[1]).toEqual(offsets[2]);
  expect(offsets[3]).toEqual("1px");
  await page.waitForTimeout(200);
  expect(await offset()).toBe(frozen);
  await trace.screenshot({ path: "test-results/trace.png" });
  const canvas = page.locator(".impactCanvas");
  const enter = canvas.getByRole("button", {
    name: "Full screen",
    exact: true,
  });
  const exit = canvas.getByRole("button", { name: "Exit full screen" });
  await enter.click();
  await expect(exit).toBeVisible();
  await expect
    .poll(() => canvas.evaluate((el) => el.clientHeight === innerHeight))
    .toBeTruthy();
  await expect(trace).toHaveAttribute("data-playback", "paused");
  await expect(trace.locator(".react-flow__controls")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(enter).toBeVisible();
  expect(await offset()).toBe(frozen);
  await trace.getByText("Resume").click();
  await expect(page.locator(".traceCaption")).toContainText("grades");
  await expect(trace.getByText("Replay")).toBeVisible();
  await trace.getByText("Replay").click();
  await expect(trace.locator(".traceCaption")).toContainText(
    "DELETE → students",
  );
  await trace.getByText("Show all").click();
  await expect(trace).toHaveAttribute("data-playback", "done");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Toggle theme").click();
  await expect(trace.locator(".react-flow")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await expect(trace.locator(".react-flow")).toHaveCSS("color-scheme", "light");
  await page.setViewportSize({ width: 375, height: 820 });
  await page.getByRole("button", { name: "Group by table" }).click();
  await expect(trace).toHaveAttribute("data-playback", "playing");
  await expect(trace.getByText("Show all")).toBeInViewport();
  expect(
    await trace.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(trace).toHaveAttribute("data-playback", "done");
  await expect(trace.locator(".traceInk").first()).toHaveCSS("display", "none");
  await canvas.evaluate((el) =>
    Object.defineProperty(el, "requestFullscreen", { value: undefined }),
  );
  await enter.click();
  await expect(exit).toBeVisible();
  await expect
    .poll(() =>
      canvas.evaluate(
        (el) =>
          el.clientWidth === innerWidth && el.clientHeight === innerHeight,
      ),
    )
    .toBeTruthy();
  await exit.click();
  await expect(enter).toBeVisible();
  await expect(page.locator("header")).not.toHaveAttribute("inert", "");
});
