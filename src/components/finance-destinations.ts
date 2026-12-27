// Grouping for the Financeiro "Vendas por destino" chart. Destination names
// are typed by hand, so the same place arrives as "Brasília", "Brasilia",
// "BRASILIA - DF" or "Campinas - SP (Viracopos)" — those must be one bar, not
// several. Only the chart grouping is normalized; the stored destination on
// each emission is never changed.

export function normalizeDestinationKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s*([-/,])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// Split "Campinas - SP (Viracopos)" into base "campinas" + UF "sp": the
// parenthetical descriptor never distinguishes a destination, and a missing
// UF ("Brasília") refers to the same place as the single UF variant present
// ("BRASILIA - DF"). Two different UFs ("Santa Cruz - RN" x "Santa Cruz - PB")
// stay separate, because there the UF is what tells them apart.
function parseDestination(name: string): { base: string; uf: string | null } {
  const withoutDescriptor = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const match = withoutDescriptor.match(/^(.*?)\s*[-/,]\s*([A-Za-z]{2})$/);
  if (match && match[1].trim()) {
    return { base: normalizeDestinationKey(match[1]), uf: match[2].toLowerCase() };
  }
  return { base: normalizeDestinationKey(withoutDescriptor), uf: null };
}

function accentCount(name: string): number {
  return (name.normalize("NFD").match(/[\u0300-\u036f]/g) ?? []).length;
}

export type DestinationSales = { label: string; vendas: number };

type Group = { vendas: number; variants: Map<string, number> };

export function groupDestinationSales(
  rows: Array<{ destination: string; sales: number }>,
): DestinationSales[] {
  const byBase = new Map<string, Map<string, Group>>();
  for (const row of rows) {
    const name = (row.destination || "").replace(/\s+/g, " ").trim() || "Sem destino";
    const { base, uf } = parseDestination(name);
    const ufGroups = byBase.get(base) ?? new Map<string, Group>();
    const group = ufGroups.get(uf ?? "") ?? { vendas: 0, variants: new Map() };
    group.vendas += row.sales;
    group.variants.set(name, (group.variants.get(name) ?? 0) + 1);
    ufGroups.set(uf ?? "", group);
    byBase.set(base, ufGroups);
  }

  const groups: Group[] = [];
  for (const ufGroups of byBase.values()) {
    const withUf = [...ufGroups.entries()].filter(([uf]) => uf !== "");
    const withoutUf = ufGroups.get("");
    if (withoutUf && withUf.length === 1) {
      // "Brasília" + "BRASILIA - DF": one place, one bar.
      const target = withUf[0][1];
      target.vendas += withoutUf.vendas;
      for (const [variant, count] of withoutUf.variants) {
        target.variants.set(variant, (target.variants.get(variant) ?? 0) + count);
      }
      groups.push(target);
    } else {
      groups.push(...ufGroups.values());
    }
  }

  return groups
    .map((group) => {
      // Display the most-used spelling; on a tie prefer no parenthetical
      // descriptor, then the accented one ("Brasília" over "Brasilia"),
      // then the longer, more complete name.
      const label = [...group.variants.entries()].sort(
        (a, b) =>
          b[1] - a[1] ||
          Number(a[0].includes("(")) - Number(b[0].includes("(")) ||
          accentCount(b[0]) - accentCount(a[0]) ||
          b[0].length - a[0].length,
      )[0][0];
      return { label, vendas: group.vendas };
    })
    .sort((a, b) => b.vendas - a.vendas);
}
