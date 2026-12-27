"use client";

// EvilCharts-style chart primitives (Recharts engine), implemented locally
// with the same compound config contract: data + config { label, color }.
// The shadcn CLI hung without output in this environment and the registry
// payload failed an execution-risk check, so no registry code was copied;
// these components are original code over Recharts (see finance-charts.tsx).

import { useEffect, useState } from "react";

export type ChartConfig = Record<string, { label: string; color: string }>;
export type ChartDatum = Record<string, string | number>;

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export const compactBrl = (value: number) =>
  new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);

export function ChartTooltip({
  active,
  payload,
  label,
  config,
  formatValue,
}: {
  active?: boolean;
  payload?: Array<{ dataKey?: string | number; value?: number | string; color?: string; payload?: ChartDatum }>;
  label?: string | number;
  config: ChartConfig;
  formatValue: (value: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-[#1c3148] bg-[#030b16] px-3 py-2 shadow-lg">
      {label ? <p className="mb-1 text-xs font-bold text-white">{label}</p> : null}
      {payload.map((entry) => {
        const key = String(entry.dataKey ?? "");
        const item = config[key];
        return (
          <p key={key} className="flex items-center gap-2 text-xs text-[#9fc8ee]">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ background: entry.color || item?.color || "#22D3EE" }}
            />
            {item?.label ?? key}:{" "}
            <strong className="text-white">{formatValue(Number(entry.value) || 0)}</strong>
          </p>
        );
      })}
    </div>
  );
}

export const axisTick = { fill: "#9fc8ee", fontSize: 11 } as const;
