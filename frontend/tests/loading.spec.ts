import { test, expect } from "@playwright/test";
import { basename, join } from "node:path";

// Run after npm run build:cloud. Serve only the compiled assets and stub the API.
test("pending workspace action is stable and recovers from errors", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let submissions = 0;
  await page.route("**/*", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/" || path.startsWith("/assets/"))
      return route.fulfill({
        path: join(
          "dist-cloud",
          path === "/" ? "index.html" : "assets/" + basename(path),
        ),
      });
    if (path === "/api/session")
      return route.fulfill({ json: { authenticated:true,readers: [] } });
    if (path !== "/api/workspaces") return route.abort();
    if (req.method() === "GET") return route.fulfill({ json: [] });
    submissions++;
    await gate;
    return route.fulfill({
      status: 400,
      json: { message: "Workspace name taken" },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "New workspace" }).click();
  await page.getByPlaceholder("Workspace name").fill("Test");
  const submit = page.getByRole("button", { name: "Create workspace" });
  const rect = await submit.boundingBox();
  await submit.click();
  await expect(submit).toBeDisabled();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  const animation = () =>
    submit.evaluate((el) => getComputedStyle(el, "::after").animationName);
  expect(await animation()).toBe("dl-spin");
  expect(await submit.boundingBox()).toEqual(rect);
  await page.keyboard.press("Enter");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await animation()).toBe("none");
  release();
  await expect(page.getByRole("alert")).toContainText("Workspace name taken");
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveAttribute("aria-busy", "false");
  expect(submissions).toBe(1);
});

