// Grouping for the Financeiro "Vendas por destino" chart. Destination names
// are typed by hand, so the same place arrives as "Brasília", "Brasilia" or
// "BRASÍLIA " — those must be one bar, not three. Only the chart grouping is
// normalized; the stored destination on each emission is never changed.

export function normalizeDestinationKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s*([-/,])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function accentCount(name: string): number {
  return (name.normalize("NFD").match(/[\u0300-\u036f]/g) ?? []).length;
}

export type DestinationSales = { label: string; vendas: number };

export function groupDestinationSales(
  rows: Array<{ destination: string; sales: number }>,
): DestinationSales[] {
  const groups = new Map<
    string,
    { vendas: number; variants: Map<string, number> }
  >();
  for (const row of rows) {
    const name = (row.destination || "").replace(/\s+/g, " ").trim() || "Sem destino";
    const key = normalizeDestinationKey(name);
    const group = groups.get(key) ?? { vendas: 0, variants: new Map() };
    group.vendas += row.sales;
    group.variants.set(name, (group.variants.get(name) ?? 0) + 1);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => {
      // Display the most-used spelling; on a tie prefer the accented one
      // ("Brasília" over "Brasilia"), then the longer, more complete name.
      const label = [...group.variants.entries()].sort(
        (a, b) =>
          b[1] - a[1] ||
          accentCount(b[0]) - accentCount(a[0]) ||
          b[0].length - a[0].length,
      )[0][0];
      return { label, vendas: group.vendas };
    })
    .sort((a, b) => b.vendas - a.vendas);
}
