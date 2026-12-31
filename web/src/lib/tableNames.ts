// What a table is called on the page. Two projects can sit in folders with the same name.
import type { TableInfo } from "../../../shared/types.ts";

type Named = Pick<TableInfo, "id" | "name" | "path">;

/** The table's name, with as many folders above it as it takes to tell it from the others: "shop/web". */
export function tableLabel(table: Named, tables: Named[]): string {
  const above = (t: Named) => t.path.split(/[\\/]+/).filter(Boolean).slice(0, -1);
  const like = tables.filter((t) => t.id !== table.id && t.name.toLowerCase() === table.name.toLowerCase());
  if (like.length === 0) return table.name;
  const mine = above(table);
  const upTo = (folders: string[], n: number) => folders.slice(-n).join("/").toLowerCase();
  let n = 1;
  while (n < mine.length && like.some((t) => upTo(above(t), n) === upTo(mine, n))) n++;
  return [...mine.slice(-n), table.name].join("/");
}
