"use client";

import { PolarAngleAxis, RadialBar, RadialBarChart, ResponsiveContainer } from "recharts";
import { usePrefersReducedMotion, type ChartConfig } from "./chart";

export function EvilRadialChart({
  value,
  config,
  centerLabel,
  centerDetail,
  height = 260,
}: {
  /** Percentage 0-100 for the arc (already clamped by the caller). */
  value: number;
  config: ChartConfig;
  centerLabel: string;
  centerDetail: string;
  height?: number;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const [key] = Object.keys(config);
  const color = config[key]?.color ?? "#22C55E";
  const data = [{ name: config[key]?.label ?? key, value, fill: color }];
  return (
    <div style={{ height }} className="relative w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <RadialBarChart
          data={data}
          innerRadius="72%"
          outerRadius="100%"
          startAngle={90}
          endAngle={-270}
          margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
        >
          <PolarAngleAxis type="number" domain={[0, 100]} angleAxisId={0} tick={false} />
          <RadialBar
            dataKey="value"
            angleAxisId={0}
            cornerRadius={8}
            background={{ fill: "rgba(255,255,255,0.07)" }}
            isAnimationActive={!reducedMotion}
            animationDuration={700}
          />
        </RadialBarChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <strong className="text-3xl font-black tabular-nums text-white">{centerLabel}</strong>
        <span className="text-xs text-[#9fc8ee]">{centerDetail}</span>
      </div>
    </div>
  );
}
