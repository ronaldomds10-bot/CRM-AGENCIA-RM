// Compra e venda de milhas: módulo isolado (tabelas miles_trade_*, sem vínculo com CRM/CPF).
export type TradeInput = {
  opDate: string;
  origin: "propria" | "terceiro";
  accountName: string;
  holderName: string;
  pointsProgram: string;
  milesProgram: string;
  pointsQty: number;
  bonusPct: number;
  milesQtyOverride: number | null;
  paidCents: number | null;
  buyMilheiroCents: number | null;
  feesCents: number;
  status: "estoque" | "vendida";
  saleMilheiroCents: number | null;
  soldMiles: number | null;
  saleDate: string;
  buyer: string;
  notes: string;
};

export type TradeCalc = {
  milesQty: number;
  paidCents: number;
  costTotalCents: number;
  costMilheiroCents: number;
  soldMiles: number;
  saleTotalCents: number;
  profitCents: number | null;
  profitPct: number | null;
  realized: boolean;
};

export function calcTrade(t: TradeInput): TradeCalc {
  const milesQty = t.milesQtyOverride && t.milesQtyOverride > 0 ? t.milesQtyOverride : Math.round(t.pointsQty * (1 + t.bonusPct / 100));
  let paid = t.paidCents;
  if (paid == null && t.buyMilheiroCents != null) paid = Math.round((milesQty / 1000) * t.buyMilheiroCents);
  const paidCents = paid ?? 0;
  const costTotalCents = paidCents + (t.feesCents || 0);
  const costMilheiroCents = milesQty > 0 ? Math.round((costTotalCents / milesQty) * 1000) : 0;
  const soldMiles = t.soldMiles && t.soldMiles > 0 ? Math.min(t.soldMiles, milesQty) : milesQty;
  const hasSale = t.saleMilheiroCents != null;
  const saleTotalCents = hasSale ? Math.round((soldMiles / 1000) * (t.saleMilheiroCents as number)) : 0;
  const proportionalCost = milesQty > 0 ? Math.round((costTotalCents * soldMiles) / milesQty) : 0;
  const profitCents = hasSale ? saleTotalCents - proportionalCost : null;
  const profitPct = hasSale && proportionalCost > 0 ? ((saleTotalCents - proportionalCost) / proportionalCost) * 100 : null;
  return { milesQty, paidCents, costTotalCents, costMilheiroCents, soldMiles, saleTotalCents, profitCents, profitPct, realized: t.status === "vendida" && hasSale };
}
