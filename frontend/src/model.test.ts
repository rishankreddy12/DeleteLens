import { expect, it } from "vitest";
import {
  paths,
  label,
  displayDate,
  displayCell,
  workspaceSlug,
  workspaceUrl,
  resolveWorkspace,
  type Workspace,
} from "./model";
it("formats workspace names and resolves only unambiguous account links", () => {
  const a: Workspace = {
    id: "1",
    name: " Campus   Impact LAB! ",
    mode: "SANDBOX",
    created: "",
  };
  const b = { ...a, id: "2", name: "campus-impact-lab" };
  const url = (path: string) => new URL(path, "https://example.com");
  expect(workspaceUrl(a, [a])).toBe("/workspaces/campus-impact-lab");
  expect(workspaceSlug("Résumé / 文書")).toBe("résumé-文書");
  expect(workspaceSlug("...")).toBe("workspace");
  expect(resolveWorkspace(url(workspaceUrl(a, [a])), [a, b])).toBeUndefined();
  const link = url(workspaceUrl(b, [a, b]));
  expect(resolveWorkspace(link, [a, b])).toBe(b);
  expect(resolveWorkspace(link, [a])).toBeUndefined();
  expect(resolveWorkspace(url("/workspaces/%FF"), [a])).toBeUndefined();
});
it("uses padded local dates and preserves database times and non-date values", () => {
  expect(displayDate("2026-02-03T17:15:00")).toBe("03/02/2026");
  expect(displayDate("2026-02-03T17:15:00", true)).toMatch(/^03\/02\/2026, .+/);
  expect(displayCell("2026-02-03", "date")).toBe("03/02/2026");
  expect(
    displayCell("2026-02-03 00:01:00+05:30", "timestamp with time zone"),
  ).toBe("03/02/2026 00:01:00+05:30");
  expect(displayCell("2026-02-03", "text")).toBe("2026-02-03");
});
it("retains both paths to shared records", () => {
  const edges = [
    ["a", "b"],
    ["a", "c"],
    ["b", "d"],
    ["c", "d"],
  ].map(([source, target]) => ({
    source,
    target,
    action: "CASCADE",
    constraint: "fk",
  }));
  expect(paths("d", edges)).toEqual([
    ["a", "b", "d"],
    ["a", "c", "d"],
  ]);
});
it("terminates cycles", () =>
  expect(
    paths("a", [
      { source: "a", target: "a", constraint: "fk", action: "CASCADE" },
    ]),
  ).toEqual([]));
it("renders null changes", () =>
  expect(label({ customer_id: null })).toEqual("customer_id = NULL"));
