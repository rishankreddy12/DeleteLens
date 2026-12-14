import type { Catalog, Preview, Report, Row, Table } from "../src/model";
export function analyze(
  source: {
    matchRows(
      table: Table,
      fields: string[],
      tuples: (string | null)[][],
    ): [number, Row][];
  },
  catalog: Catalog,
  request: Preview,
  overrides: Preview["overrides"],
  guard: () => Promise<void>,
): Promise<Report>;
