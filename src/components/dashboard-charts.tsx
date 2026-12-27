"use client";

import { Tooltip, ReferenceLine } from "recharts";
import { EvilAreaChart as Area } from "./evilcharts/recharts-area-chart";
import { EvilBarChart as Bar } from "./evilcharts/recharts-bar-chart";
import { dashboardSeries } from "./dashboard-series";
import "./dashboard-charts.css";

const series = (label: string, color: string) => ({ label, colors: { light: [color] } });
const financial = {
  sales: series("Vendas", "var(--rm-sales)"),
  costs: series("Despesas", "var(--rm-costs)"),
  profit: series("Lucro", "var(--rm-profit)"),
};
const volume = {
  budgets: series("Orçamentos", "var(--rm-budgets)"),
  issues: series("Emissões", "var(--rm-issues)"),
};
const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const format = (n: number, currency: boolean) => currency ? brl.format(n) : n.toLocaleString("pt-BR");

type Rows = ReturnType<typeof dashboardSeries>;
type Key = keyof typeof financial | keyof typeof volume;
const config = { ...financial, ...volume };

function ChartPanel({ rows, currency }: { rows: Rows; currency: boolean }) {
  const settings = currency ? financial : volume;
  const keys = Object.keys(settings) as Key[];
  const title = currency ? "Resultado financeiro" : "Orçamentos e emissões";
  const area = currency && rows.length > 1;
  const tooltip = (
    <Tooltip
      cursor={area ? { stroke: "var(--muted)", strokeDasharray: "4 4" } : { fill: "var(--muted)", opacity: 0.1 }}
      content={({ active, payload }) => {
        const row: Rows[number] | undefined = payload?.[0]?.payload;
        if (!active || !row) return null;
        return <div className="rm-tip"><b>{row.label}</b>
          {keys.map(k => <div key={k}><span>{config[k].label}</span><b>{format(row[k], currency)}</b></div>)}
        </div>;
      }}
    />
  );
  const axis = { dataKey: "label", minTickGap: 14, tick: { fill: "var(--muted)", fontSize: 11 } };
  const values = { width: currency ? 65 : 34, allowDecimals: currency, tick: axis.tick,
    tickFormatter: (n: number) => compact.format(n) };
  const grid = { stroke: "var(--line)", strokeDasharray: "3 5" };
  const base = currency && rows.some(r => r.profit < 0 || r.sales < 0 || r.costs < 0)
    ? <ReferenceLine y={0} stroke="var(--muted)" /> : null;
  return (
    <section className="rm-chart panel" aria-label={title}>
      <h3>{title}{currency && <small>BRL</small>}</h3>
      <div className="rm-keys">{keys.map(k => <span key={k}>
        <i style={{ background: config[k].colors.light[0] }} />{config[k].label}
      </span>)}</div>
      {currency && !rows.some(r => r.issues) ? (
        <p className="rm-no-sales">Nenhuma emissão neste período.</p>
      ) : area ? (
        <Area data={rows} config={financial} className="rm-plot aspect-auto" curveType="monotone">
          <Area.Grid {...grid} /><Area.XAxis {...axis} /><Area.YAxis {...values} />
          {base}{tooltip}
          <Area.Area dataKey="sales" variant="gradient" strokeVariant="solid" strokeWidth={2.5} />
          <Area.Area dataKey="costs" strokeVariant="dashed" strokeWidth={2} areaProps={{ fillOpacity: 0 }} />
          <Area.Area dataKey="profit" strokeVariant="solid" strokeWidth={2} areaProps={{ fillOpacity: 0.22 }} />
        </Area>
      ) : (
        <Bar data={rows} config={settings} className="rm-plot aspect-auto" barGap={rows.length > 14 ? 1 : 4}
          barCategoryGap={rows.length > 14 ? 0 : 5}>
          <Bar.Grid {...grid} /><Bar.XAxis {...axis} /><Bar.YAxis {...values} />
          {base}{tooltip}
          {keys.map(k => <Bar.Bar key={k} dataKey={k} radius={4} barProps={{ maxBarSize: 50, dataKey: k }} />)}
        </Bar>
      )}
      <details>
        <summary>Ver valores</summary>
        <table aria-label={title}>
          <thead><tr><th>Período</th>{keys.map(k => <th key={k}>{config[k].label}</th>)}</tr></thead>
          <tbody>{rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th>
            {keys.map(k => <td key={k}>{format(row[k], currency)}</td>)}</tr>)}</tbody>
        </table>
      </details>
    </section>
  );
}

export default function DashboardCharts({ rows }: { rows: Rows }) {
  if (!rows.some(r => r.issues || r.budgets)) {
    return <p className="rm-empty">Sem orçamentos ou emissões neste período. Selecione outro intervalo para visualizar os gráficos.</p>;
  }
  return <div className="rm-charts">
    <ChartPanel rows={rows} currency />
    <ChartPanel rows={rows} currency={false} />
  </div>;
}
