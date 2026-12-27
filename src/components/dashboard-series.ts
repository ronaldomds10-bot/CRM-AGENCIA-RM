export type Period = "today" | "week" | "month" | "year";
type Sale = { date: string; sales: number; costs: number };

export function dashboardDate(value: string) {
  return new Date(value.includes("T") ? value : `${value}T12:00:00`);
}

// Use only records already selected by the dashboard, with the same local calendar.
export function dashboardSeries(period: Period, now: Date, sales: Sale[], quotes: string[]) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (period === "week") start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  if (period === "month") start.setDate(1);
  if (period === "year") start.setMonth(0, 1);
  const index = (d: Date) => {
    if (period === "year") return d.getMonth();
    if (period === "month") return d.getDate() - 1;
    if (period === "week") return (d.getDay() + 6) % 7;
    return 0;
  };
  const rows = Array.from({ length: period === "year" ? 12 : period === "month" ? 31 : period === "week" ? 7 : 1 }, (_, i) => {
    const d = new Date(start);
    if (period === "year") d.setMonth(i);
    else d.setDate(d.getDate() + i);
    const label = d.toLocaleDateString("pt-BR", period === "year" ? { month: "short" } : { day: "2-digit", month: "2-digit" });
    return { label, sales: 0, costs: 0, profit: 0, budgets: 0, issues: 0 };
  });
  // Retain future records accepted by the CRM, without projecting future zeroes.
  let last = index(now);
  function bucket(value: string) {
    const i = index(dashboardDate(value));
    last = Math.max(last, i);
    return rows[i];
  }
  for (const sale of sales) {
    const row = bucket(sale.date);
    row.sales += sale.sales;
    row.costs += sale.costs;
    row.profit = row.sales - row.costs;
    row.issues++;
  }
  for (const date of quotes) bucket(date).budgets++;
  return rows.slice(0, last + 1);
}
