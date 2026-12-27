"use client";

// Financeiro charts (EvilCharts, Recharts engine). Receives only the rows and
// totals already filtered/calculated by Finance in rm-app.tsx — no new data
// fetching and no financial calculation that can diverge from the cards.

import { useMemo } from "react";
import { ReferenceLine, Tooltip } from "recharts";
import { EvilAreaChart } from "@/components/evilcharts/recharts-area-chart";
import { EvilBarChart } from "@/components/evilcharts/recharts-bar-chart";
import { EvilRadialChart } from "@/components/evilcharts/recharts-radial-chart";

type ChartDatum = { label: string; vendas: number; lucro?: number };

const series = (label: string, color: string) => ({
  label,
  colors: { light: [color] },
});
const evolutionConfig = {
  vendas: series("Vendas", "#22D3EE"),
  lucro: series("Lucro", "#22C55E"),
};
const destinationConfig = { vendas: series("Vendas", "#22D3EE") };
const compactBrl = (value: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
const axisTick = { fill: "#9fc8ee", fontSize: 11 } as const;

function FinanceTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string | number; value?: number | string; color?: string }>;
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  const labels: Record<string, string> = { vendas: "Vendas", lucro: "Lucro" };
  return (
    <div className="rounded-md border border-[#1c3148] bg-[#030b16] px-3 py-2 shadow-lg">
      {label ? <p className="mb-1 text-xs font-bold text-white">{label}</p> : null}
      {payload.map((entry) => {
        const key = String(entry.dataKey ?? "");
        return (
          <p key={key} className="flex items-center gap-2 text-xs text-[#9fc8ee]">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: entry.color || "#22D3EE" }}
            />
            {labels[key] ?? key}:{" "}
            <strong className="text-white">{money(Number(entry.value) || 0)}</strong>
          </p>
        );
      })}
    </div>
  );
}

export type FinanceChartRow = {
  date: string;
  destination: string;
  sales: number;
  cost: number;
  profit: number;
};

type FinancePeriod = "today" | "week" | "month" | "year" | "custom";

// Same historical Airpass totals Finance adds to the cards in period=year/2026.
const AIRPASS_SALES = 41212.75;
const AIRPASS_COSTS = 36519.39;
const AIRPASS_LABEL = "Histórico Airpass 2026";

const money = (value: number) =>
  value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function parseDate(value: string) {
  return new Date(value.includes("T") ? value : `${value}T12:00:00`);
}

function ChartPanel({
  title,
  children,
  note,
}: {
  title: string;
  children: React.ReactNode;
  note?: string;
}) {
  return (
    <section className="min-w-0 overflow-hidden rounded-md border border-[#1c3148] bg-[#030b16] p-4">
      <h2 className="mb-3 font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-[#9fc8ee]">
        {title}
      </h2>
      {children}
      {note ? <p className="mt-3 text-xs text-[#9fc8ee]">{note}</p> : null}
    </section>
  );
}

export default function FinanceCharts({
  rows,
  sales,
  costs,
  period,
  range,
  includeAirpassHistory,
}: {
  rows: FinanceChartRow[];
  sales: number;
  costs: number;
  period: FinancePeriod;
  range: { from: string; to: string };
  includeAirpassHistory: boolean;
}) {
  const profit = sales - costs;
  const hasData = rows.length > 0 || includeAirpassHistory;

  const byMonth = useMemo(() => {
    if (period === "year") return true;
    if (period !== "custom" || !range.from || !range.to) return false;
    const days =
      (parseDate(range.to).getTime() - parseDate(range.from).getTime()) / 86_400_000;
    return days > 62;
  }, [period, range.from, range.to]);

  const evolution = useMemo<ChartDatum[]>(() => {
    const buckets = new Map<string, { label: string; vendas: number; lucro: number; sort: number }>();
    for (const row of rows) {
      const date = parseDate(row.date);
      if (Number.isNaN(date.getTime())) continue;
      const key = byMonth
        ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
        : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const label = byMonth
        ? new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(date).replace(".", "")
        : new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit" }).format(date);
      const bucket = buckets.get(key) ?? { label, vendas: 0, lucro: 0, sort: date.getTime() };
      bucket.vendas += row.sales;
      bucket.lucro += row.profit;
      buckets.set(key, bucket);
    }
    const series: ChartDatum[] = [...buckets.values()]
      .sort((a, b) => a.sort - b.sort)
      .map(({ label, vendas, lucro }) => ({ label, vendas, lucro }));
    if (includeAirpassHistory) {
      // Labeled separately so the chart reconciles with the cards without
      // silently mixing the historical total into the emissions.
      series.unshift({
        label: "Airpass 2026",
        vendas: AIRPASS_SALES,
        lucro: AIRPASS_SALES - AIRPASS_COSTS,
      });
    }
    return series;
  }, [rows, byMonth, includeAirpassHistory]);

  const destinations = useMemo<ChartDatum[]>(() => {
    const totals = new Map<string, number>();
    for (const row of rows) {
      const name = (row.destination || "Sem destino").trim() || "Sem destino";
      totals.set(name, (totals.get(name) ?? 0) + row.sales);
    }
    const top: ChartDatum[] = [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, vendas]) => ({
        label: name.length > 20 ? `${name.slice(0, 19)}…` : name,
        vendas,
      }));
    if (includeAirpassHistory) {
      top.push({ label: AIRPASS_LABEL, vendas: AIRPASS_SALES });
    }
    return top;
  }, [rows, includeAirpassHistory]);

  if (!hasData) {
    return (
      <ChartPanel title="Gráficos do período">
        <div className="grid min-h-[180px] place-content-center text-center">
          <p className="font-bold text-white">Sem movimentação neste período</p>
          <p className="mt-1 text-sm text-[#9fc8ee]">
            Os gráficos aparecem aqui quando houver emissões no período selecionado.
          </p>
        </div>
      </ChartPanel>
    );
  }

  const margin = sales > 0 ? (profit / sales) * 100 : 0;
  const marginLabel = `${margin.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  const airpassNote = includeAirpassHistory
    ? `Inclui ${AIRPASS_LABEL}: vendas ${money(AIRPASS_SALES)} · despesas ${money(AIRPASS_COSTS)} · lucro ${money(AIRPASS_SALES - AIRPASS_COSTS)}, igual aos cards acima.`
    : undefined;

  return (
    <div className="grid min-w-0 gap-5">
      <ChartPanel
        title={`Evolução — vendas x lucro (${byMonth ? "por mês" : "por dia"})`}
        note={airpassNote}
      >
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#9fc8ee]">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: "#22D3EE" }} />
            Vendas
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: "#22C55E" }} />
            Lucro
          </span>
        </div>
        <EvilAreaChart
          data={evolution}
          config={evolutionConfig}
          className="aspect-auto h-[260px] w-full"
          curveType="monotone"
        >
          <EvilAreaChart.Grid stroke="var(--line)" strokeDasharray="3 5" />
          <EvilAreaChart.XAxis dataKey="label" minTickGap={14} tick={axisTick} />
          <EvilAreaChart.YAxis
            width={65}
            tick={axisTick}
            tickFormatter={(value: number) => compactBrl(value)}
          />
          {evolution.some((row) => (row.lucro ?? 0) < 0) ? (
            <ReferenceLine y={0} stroke="var(--muted)" />
          ) : null}
          <Tooltip
            cursor={{ stroke: "var(--muted)", strokeDasharray: "4 4" }}
            content={<FinanceTooltip />}
          />
          <EvilAreaChart.Area
            dataKey="vendas"
            variant="gradient"
            strokeVariant="solid"
            strokeWidth={2.5}
          />
          <EvilAreaChart.Area
            dataKey="lucro"
            strokeVariant="solid"
            strokeWidth={2}
            areaProps={{ fillOpacity: 0.22 }}
          />
        </EvilAreaChart>
      </ChartPanel>
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <ChartPanel title="Vendas por destino (top destinos)">
          <EvilBarChart
            data={destinations}
            config={destinationConfig}
            className="aspect-auto h-[260px] w-full"
            barCategoryGap={8}
          >
            <EvilBarChart.Grid stroke="var(--line)" strokeDasharray="3 5" />
            <EvilBarChart.XAxis dataKey="label" minTickGap={4} tick={axisTick} interval={0} />
            <EvilBarChart.YAxis
              width={65}
              tick={axisTick}
              tickFormatter={(value: number) => compactBrl(value)}
            />
            <Tooltip
              cursor={{ fill: "var(--muted)", opacity: 0.1 }}
              content={<FinanceTooltip />}
            />
            <EvilBarChart.Bar
              dataKey="vendas"
              radius={4}
              barProps={{ maxBarSize: 50, dataKey: "vendas" }}
            />
          </EvilBarChart>
        </ChartPanel>
        <ChartPanel
          title="Margem de lucro do período"
          note={
            profit < 0
              ? `▲ Lucro negativo no período: ${money(profit)} sobre vendas de ${money(sales)}.`
              : `Lucro de ${money(profit)} sobre vendas de ${money(sales)} (despesas de ${money(costs)}).`
          }
        >
          <EvilRadialChart
            value={Math.min(100, Math.max(0, margin))}
            config={{
              margem: {
                label: "Margem de lucro",
                color: profit < 0 ? "#F97316" : "#22C55E",
              },
            }}
            centerLabel={marginLabel}
            centerDetail="margem de lucro"
          />
        </ChartPanel>
      </div>
    </div>
  );
}
