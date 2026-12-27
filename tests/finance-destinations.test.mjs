import { test } from "node:test";
import assert from "node:assert/strict";
import { groupDestinationSales, normalizeDestinationKey } from "../src/components/finance-destinations.ts";

test("accent, case and spacing variants of a destination are one bar", () => {
  assert.deepEqual(
    groupDestinationSales([
      { destination: "Brasília", sales: 100 },
      { destination: "Brasilia", sales: 50 },
      { destination: "  BRASÍLIA ", sales: 25 },
      { destination: "São Paulo", sales: 10 },
    ]),
    [
      { label: "Brasília", vendas: 175 },
      { label: "São Paulo", vendas: 10 },
    ],
  );
});

test("punctuation spacing variants group, display keeps the fuller spelling", () => {
  assert.deepEqual(
    groupDestinationSales([
      { destination: "Campinas-SP", sales: 5 },
      { destination: "Campinas - SP", sales: 10 },
    ]),
    [{ label: "Campinas - SP", vendas: 15 }],
  );
});

test("empty destination stays Sem destino and totals are preserved", () => {
  const rows = [
    { destination: "", sales: 7 },
    { destination: "   ", sales: 3 },
    { destination: "Recife", sales: 20 },
  ];
  const grouped = groupDestinationSales(rows);
  assert.deepEqual(grouped, [
    { label: "Recife", vendas: 20 },
    { label: "Sem destino", vendas: 10 },
  ]);
  assert.equal(
    grouped.reduce((sum, item) => sum + item.vendas, 0),
    rows.reduce((sum, row) => sum + row.sales, 0),
  );
});

test("a destination without UF merges into its single UF variant", () => {
  assert.deepEqual(
    groupDestinationSales([
      { destination: "Brasília", sales: 100 },
      { destination: "Brasilia", sales: 50 },
      { destination: "BRASILIA - DF", sales: 25 },
    ]),
    [{ label: "Brasília", vendas: 175 }],
  );
});

test("same city name in different states stays separate", () => {
  assert.deepEqual(
    groupDestinationSales([
      { destination: "Santa Cruz - RN", sales: 30 },
      { destination: "Santa Cruz - PB", sales: 20 },
      { destination: "Santa Cruz", sales: 10 },
    ]),
    [
      { label: "Santa Cruz - RN", vendas: 30 },
      { label: "Santa Cruz - PB", vendas: 20 },
      { label: "Santa Cruz", vendas: 10 },
    ],
  );
});

test("parenthetical descriptor does not split a destination", () => {
  assert.deepEqual(
    groupDestinationSales([
      { destination: "Campinas - SP (Viracopos)", sales: 40 },
      { destination: "Campinas - SP", sales: 10 },
    ]),
    [{ label: "Campinas - SP", vendas: 50 }],
  );
});

test("normalizeDestinationKey strips accents and case", () => {
  assert.equal(normalizeDestinationKey("  João Pessoa "), "joao pessoa");
});
