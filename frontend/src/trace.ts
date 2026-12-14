import type { Link } from "./model";

// Group outgoing edges by their source's shortest distance from the operation.
// Filters can leave disconnected fragments, including cycles without a root.
export function traceLevels<T extends Link>(
  ids: string[],
  links: T[],
  limit = Infinity,
) {
  const outgoing = new Map<string, T[]>();
  const targets = new Set<string>();
  for (const link of links) {
    const list = outgoing.get(link.source) ?? [];
    list.push(link);
    outgoing.set(link.source, list);
    targets.add(link.target);
  }
  const levels: T[][] = [];
  const seen = new Set<string>();
  function visit(roots: string[]) {
    let frontier = roots;
    roots.forEach((id) => seen.add(id));
    let depth = 0;
    while (frontier.length) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const edge of outgoing.get(id) ?? []) {
          (levels[depth] ??= []).push(edge);
          if (!seen.has(edge.target)) {
            seen.add(edge.target);
            next.push(edge.target);
          }
        }
      }
      frontier = next;
      depth++;
    }
  }
  visit(ids.filter((id, i) => i === 0 || !targets.has(id)));
  for (const id of ids) if (!seen.has(id)) visit([id]);
  const visible: T[][] = [];
  for (const level of levels) {
    if (limit <= 0) break;
    visible.push(level.slice(0, limit));
    limit -= level.length;
  }
  return visible;
}
