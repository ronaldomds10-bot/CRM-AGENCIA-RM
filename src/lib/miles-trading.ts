// Compra e venda de milhas: módulo isolado (tabela miles_trade_ops, sem vínculo com CRM/CPF).
export type TradeInput = {
  opDate: string;
  origin: "propria" | "terceiro";
  accountName: string;
  holderName: string;
  pointsProgram: string;
  milesProgram: string;
  pointsQty: number;            // pontos comprados (pagos)
  bonusPct: number;             // legado, sempre 0 (não existe bônus na compra)
  discountPct: number;          // desconto na compra sobre o preço de tabela (não altera a quantidade)
  listMilheiroCents: number | null; // preço de tabela do milheiro de pontos
  transferEnabled: boolean;     // etapa opcional: transferir pontos para um programa de milhas
  transferBonusPct: number;     // bônus da transferência (aplicado depois da proporção)
  transferRatio: number;        // pontos necessários para 1 milha (1 = 1:1; Iberia = 2)
  milesQtyOverride: number | null;
  paidCents: number | null;
  buyMilheiroCents: number | null; // milheiro de pontos efetivamente pago
  feesCents: number;
  status: "estoque" | "vendida" | "uso_proprio";
  saleMilheiroCents: number | null;
  soldMiles: number | null;
  saleDate: string;
  buyer: string;
  notes: string;
};

export type TradeCalc = {
  pointsTotal: number;
  milesQty: number;
  effectiveMilheiroCents: number | null;
  paidCents: number;
  costTotalCents: number;
  costMilheiroCents: number;   // custo por milheiro das milhas finais
  soldMiles: number;
  saleTotalCents: number;
  profitCents: number | null;
  profitPct: number | null;
  realized: boolean;
};

export function calcTrade(t: TradeInput): TradeCalc {
  const pointsTotal = t.pointsQty; // sem bônus na compra: só desconto e bônus da transferência
  const ratio = t.transferRatio > 0 ? t.transferRatio : 1;
  const auto = t.transferEnabled ? Math.round((pointsTotal / ratio) * (1 + (t.transferBonusPct || 0) / 100)) : pointsTotal;
  const milesQty = t.milesQtyOverride && t.milesQtyOverride > 0 ? t.milesQtyOverride : auto;
  const effectiveMilheiroCents = t.buyMilheiroCents != null ? t.buyMilheiroCents
    : t.listMilheiroCents != null ? Math.round(t.listMilheiroCents * (1 - (t.discountPct || 0) / 100)) : null;
  const paidCents = t.paidCents != null ? t.paidCents : effectiveMilheiroCents != null ? Math.round((t.pointsQty / 1000) * effectiveMilheiroCents) : 0;
  const costTotalCents = paidCents + (t.feesCents || 0);
  const costMilheiroCents = milesQty > 0 ? Math.round((costTotalCents / milesQty) * 1000) : 0;
  const soldMiles = t.soldMiles && t.soldMiles > 0 ? Math.min(t.soldMiles, milesQty) : milesQty;
  const hasSale = t.status !== "uso_proprio" && t.saleMilheiroCents != null;
  const saleTotalCents = hasSale ? Math.round((soldMiles / 1000) * (t.saleMilheiroCents as number)) : 0;
  const proportionalCost = milesQty > 0 ? Math.round((costTotalCents * soldMiles) / milesQty) : 0;
  const profitCents = hasSale ? saleTotalCents - proportionalCost : null;
  const profitPct = hasSale && proportionalCost > 0 ? ((saleTotalCents - proportionalCost) / proportionalCost) * 100 : null;
  return { pointsTotal, milesQty, effectiveMilheiroCents, paidCents, costTotalCents, costMilheiroCents, soldMiles, saleTotalCents, profitCents, profitPct, realized: t.status === "vendida" && hasSale };
}

// Simulação: mesmo pagamento, vários bônus de transferência.
export function simulateTransfer(t: TradeInput, bonuses: number[]) {
  return bonuses.map((b) => ({ bonus: b, calc: calcTrade({ ...t, transferEnabled: true, transferBonusPct: b, milesQtyOverride: null }) }));
}
