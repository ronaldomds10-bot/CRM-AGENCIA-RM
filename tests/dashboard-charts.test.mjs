import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import React from "react";
import { dashboardDate, dashboardSeries } from "../src/components/dashboard-series.ts";

// Exercise the actual Dashboard filters, independently of auth, React DOM and the database.
const src = readFileSync(new URL("../src/components/rm-app.tsx", import.meta.url), "utf8");
const file = ts.createSourceFile("rm-app.tsx", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const code = file.statements.filter(n => ts.isFunctionDeclaration(n) &&
  ["Dashboard", "issueCost"].includes(n.name?.text)).map(n => n.getText(file)).join("\n");
const { outputText } = ts.transpileModule(code, {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
});

function render(period, quotes) {
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : ["2026-01-02T15:00:00"])); }
  }
  const parts = ["Segment", "Metric", "DashboardCharts", "HolidayDashboardCard", "Panel", "TimelineItem"];
  const Dashboard = new Function("React", "Date", "useState", "dashboardDate", "dashboardSeries",
    "dashboardAgenda", "money", ...parts, outputText + "\nreturn Dashboard;")(
    React, FixedDate, () => [period, () => {}], dashboardDate, dashboardSeries,
    () => [], value => value, ...parts);
  const tree = Dashboard({ quotes, clients: [], events: [] });
  const metrics = [];
  let rows;
  function visit(node) {
    if (!node?.props) return;
    if (node.type === "Metric") metrics.push(Number(node.props.value));
    if (node.type === "DashboardCharts") rows = node.props.rows;
    for (const child of [node.props.children].flat(Infinity)) visit(child);
  }
  visit(tree);
  const totals = ["sales", "profit", "costs", "budgets", "issues"].map(k =>
    rows.reduce((sum, row) => sum + row[k], 0));
  assert.deepEqual(totals, metrics);
  return { rows, totals };
}

const issue = { isIssue: true, createdAt: "2025-12-31", flightOut: {}, cashPrice: 90,
  issue: { saleDate: "2026-01-02", method: "miles", pointsAmount: 5000, thousandCost: 20, fees: 5 } };
const records = [issue, { ...issue, status: "cancelado" }, { ...issue, isDemo: true },
  { ...issue, client: "Cliente Exemplo" }, { ...issue, createdAt: "", issue: {} },
  { ...issue, issue: {}, cost: 50 }, { createdAt: "2026-01-02T13:00:00", isIssue: false }];

test("Hoje usa a venda, inclui taxas e prejuízos e ignora cancelados e exemplos", () => {
  assert.deepEqual(render("today", records).totals, [90, -15, 105, 1, 1]);
});
test("Semana inclui a virada do ano e usa a criação se faltar data da venda", () => {
  const { rows, totals } = render("week", records);
  assert.deepEqual(rows.map(r => r.label), ["29/12", "30/12", "31/12", "01/01", "02/01"]);
  assert.deepEqual(totals, [180, 25, 155, 1, 2]);
});
test("Mês e ano preservam o período e incluem registros futuros já aceitos pelo CRM", () => {
  const quotes = [...records, { createdAt: "2026-01-18" }, { createdAt: "2026-04-05" }];
  const month = render("month", quotes);
  assert.equal(month.rows.length, 18);
  assert.equal(month.totals[3], 2);
  const year = render("year", quotes);
  assert.equal(year.rows.length, 4);
  assert.equal(year.totals[3], 3);
});
test("Período vazio ou datas inválidas não criam valores", () => {
  assert.deepEqual(render("week", [{ createdAt: "inválida" }, { createdAt: null }]).totals, [0, 0, 0, 0, 0]);
});
