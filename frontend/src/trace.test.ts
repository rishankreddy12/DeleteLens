import { expect, it } from "vitest";
import { traceLevels } from "./trace";

it("visits the selected rows before descendants and retains shared, cyclic and parallel links", () => {
  const links = ["a>b", "b>c", "op>a", "op>d", "d>b", "c>a", "b>b", "a>b"];
  const edges = links.map((pair, i) => {
    const [source, target] = pair.split(">");
    return { source, target, action: "CASCADE", constraint: String(i) };
  });
  expect(
    traceLevels(["op", "a", "b", "c", "d"], edges).map((level) =>
      level.map((e) => e.constraint),
    ),
  ).toEqual([["2", "3"], ["0", "7", "4"], ["1", "6"], ["5"]]);
});
it("keeps filtered fragments without inventing connections", () => {
  const edges = [
    ["c", "d"],
    ["b", "c"],
    ["e", "e"],
  ].map(([source, target]) => ({
    source,
    target,
    action: "CHECK",
    constraint: "fk",
  }));
  expect(traceLevels(["op", "c", "d", "b", "e"], edges)).toEqual([
    [edges[1], edges[2]],
    [edges[0]],
  ]);
  expect(traceLevels([], [])).toEqual([]);
});
