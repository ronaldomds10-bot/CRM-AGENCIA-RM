"use client";

import { useEffect, useMemo, useState } from "react";
import { calcTrade, simulateTransfer, type TradeInput } from "@/lib/miles-trading";

type Row = { id: string; op_date: string; origin: "propria" | "terceiro"; account_name: string; holder_name: string; points_program: string; miles_program: string; points_qty: number; bonus_pct: number; discount_pct: number; list_milheiro_cents: number | null; transfer_enabled: boolean; transfer_bonus_pct: number; transfer_ratio: number; miles_qty_override: number | null; paid_cents: number | null; buy_milheiro_cents: number | null; fees_cents: number; status: "estoque" | "vendida"; sale_milheiro_cents: number | null; sold_miles: number | null; sale_date: string | null; buyer: string; notes: string };
const headers = { "Content-Type": "application/json", "X-RM-CSRF": "1" };
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const brl = (cents: number | null | undefined) => cents == null ? "—" : (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (n: number | null | undefined) => n == null ? "—" : n.toLocaleString("pt-BR");
const dmy = (v: string | null) => v ? new Date(`${v}T12:00:00`).toLocaleDateString("pt-BR") : "—";
const parseNum = (s: string) => { const t = s.trim().replace(/[^\d,.-]/g, ""); if (!t) return null; const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/\./g, "")); return Number.isFinite(n) ? n : null; };
const cents = (s: string) => { const n = parseNum(s); return n == null ? null : Math.round(n * 100); };
const progs = ["Esfera", "Livelo", "Smiles", "LATAM Pass", "Azul Fidelidade", "TAP Miles&Go", "Iberia Club", "Flying Blue", "Aeroplan", "Outro"];
const empty = { id: "", opDate: today(), origin: "propria", accountName: "", holderName: "", pointsProgram: "Esfera", milesProgram: "Smiles", pointsQty: "", bonusPct: "", discountPct: "", listMilheiro: "", transferEnabled: false, transferBonus: "", transferRatio: "1", ratioTouched: false, milesQty: "", paid: "", buyMilheiro: "", fees: "", status: "estoque", saleMilheiro: "", soldMiles: "", saleDate: "", buyer: "", notes: "" };
type Draft = typeof empty;

const toInput = (d: Draft): TradeInput => ({ opDate: d.opDate, origin: d.origin === "terceiro" ? "terceiro" : "propria", accountName: d.accountName, holderName: d.holderName, pointsProgram: d.pointsProgram, milesProgram: d.milesProgram, pointsQty: Math.round(parseNum(d.pointsQty) || 0), bonusPct: parseNum(d.bonusPct) || 0, discountPct: parseNum(d.discountPct) || 0, listMilheiroCents: d.listMilheiro ? cents(d.listMilheiro) : null, transferEnabled: d.transferEnabled, transferBonusPct: parseNum(d.transferBonus) || 0, transferRatio: parseNum(d.transferRatio) || 1, milesQtyOverride: d.milesQty ? Math.round(parseNum(d.milesQty) || 0) : null, paidCents: d.paid ? cents(d.paid) : null, buyMilheiroCents: d.buyMilheiro ? cents(d.buyMilheiro) : null, feesCents: cents(d.fees) || 0, status: d.status === "vendida" ? "vendida" : "estoque", saleMilheiroCents: d.saleMilheiro ? cents(d.saleMilheiro) : null, soldMiles: d.soldMiles ? Math.round(parseNum(d.soldMiles) || 0) : null, saleDate: d.saleDate, buyer: d.buyer, notes: d.notes });
const fromRow = (r: Row): TradeInput => ({ opDate: r.op_date, origin: r.origin, accountName: r.account_name, holderName: r.holder_name, pointsProgram: r.points_program, milesProgram: r.miles_program, pointsQty: r.points_qty, bonusPct: r.bonus_pct, discountPct: r.discount_pct, listMilheiroCents: r.list_milheiro_cents, transferEnabled: r.transfer_enabled, transferBonusPct: r.transfer_bonus_pct, transferRatio: r.transfer_ratio, milesQtyOverride: r.miles_qty_override, paidCents: r.paid_cents, buyMilheiroCents: r.buy_milheiro_cents, feesCents: r.fees_cents, status: r.status, saleMilheiroCents: r.sale_milheiro_cents, soldMiles: r.sold_miles, saleDate: r.sale_date || "", buyer: r.buyer, notes: r.notes });
const f2 = (c: number | null) => c == null ? "" : (c / 100).toFixed(2).replace(".", ",");
const toDraft = (r: Row): Draft => ({ id: r.id, opDate: r.op_date, origin: r.origin, accountName: r.account_name, holderName: r.holder_name, pointsProgram: r.points_program, milesProgram: r.miles_program, pointsQty: String(r.points_qty), bonusPct: r.bonus_pct ? String(r.bonus_pct).replace(".", ",") : "", discountPct: r.discount_pct ? String(r.discount_pct).replace(".", ",") : "", listMilheiro: f2(r.list_milheiro_cents), transferEnabled: r.transfer_enabled, transferBonus: r.transfer_bonus_pct ? String(r.transfer_bonus_pct).replace(".", ",") : "", transferRatio: String(r.transfer_ratio).replace(".", ","), ratioTouched: true, milesQty: r.miles_qty_override ? String(r.miles_qty_override) : "", paid: f2(r.paid_cents), buyMilheiro: f2(r.buy_milheiro_cents), fees: r.fees_cents ? f2(r.fees_cents) : "", status: r.status, saleMilheiro: f2(r.sale_milheiro_cents), soldMiles: r.sold_miles ? String(r.sold_miles) : "", saleDate: r.sale_date || "", buyer: r.buyer, notes: r.notes });

export default function MilesTrading() {
  const [rows, setRows] = useState<Row[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  const [d, setD] = useState<Draft>({ ...empty });
  const [filter, setFilter] = useState({ origin: "", program: "", status: "" });
  const refresh = async () => { const r = await fetch("/api/miles-trading", { cache: "no-store" }); const j = await r.json(); if (!r.ok) throw Error(j.error || "Falha ao carregar."); setRows(j.ops); setLoaded(true); };
  useEffect(() => { void refresh().catch(e => setError(e.message)); }, []);
  const live = useMemo(() => calcTrade(toInput(d)), [d]);
  const set = (k: keyof Draft, v: string | boolean) => setD(cur => ({ ...cur, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const i = toInput(d);
      const r = await fetch("/api/miles-trading", { method: "POST", headers, body: JSON.stringify({ id: d.id, ...i }) });
      const j = await r.json(); if (!r.ok) throw Error(j.error || "Falha ao salvar.");
      setNotice(d.id ? "Operação atualizada." : "Operação registrada."); setD({ ...empty, opDate: today() }); await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Falha ao salvar."); } finally { setBusy(false); }
  };
  const del = async (id: string) => { if (!window.confirm("Excluir esta operação? Não pode ser desfeito.")) return; const r = await fetch(`/api/miles-trading?id=${id}`, { method: "DELETE", headers }); if (r.ok) await refresh(); else setError("Falha ao excluir."); };
  const calcs = useMemo(() => rows.map(r => ({ r, c: calcTrade(fromRow(r)) })), [rows]);
  const shown = calcs.filter(({ r }) => (!filter.origin || r.origin === filter.origin) && (!filter.program || r.miles_program === filter.program || r.points_program === filter.program) && (!filter.status || r.status === filter.status));
  const sum = useMemo(() => {
    let stockMiles = 0, invested = 0, realized = 0, projected = 0, thirdProfit = 0;
    for (const { r, c } of shown) {
      invested += c.costTotalCents;
      if (r.status === "estoque") { stockMiles += c.milesQty; if (c.profitCents != null) projected += c.profitCents; }
      else if (c.profitCents != null) { realized += c.profitCents; if (r.origin === "terceiro") thirdProfit += c.profitCents; }
    }
    return { stockMiles, invested, realized, projected, thirdProfit };
  }, [shown]);
  const money = (v: number) => <strong style={{ color: v < 0 ? "#f87171" : "#4ade80" }}>{brl(v)}</strong>;
  return <div className="cpf-control">
    <link rel="stylesheet" href="/cpf-control.css" />
    <header className="cpf-head"><div><h1>Compra e venda de milhas</h1><p>Controle separado: não mistura com orçamentos, emissões nem Controle de CPFs.</p></div><button className="dark-mini" onClick={() => void refresh()}>Atualizar</button></header>
    {error ? <p className="cpf-alert error" role="alert">{error}</p> : null}{notice ? <p className="cpf-alert">{notice}</p> : null}
    <div className="cpf-stats">
      <div><strong>{num(sum.stockMiles)}</strong><span>Milhas em estoque</span></div>
      <div><strong>{brl(sum.invested)}</strong><span>Total investido</span></div>
      <div>{money(sum.realized)}<span>Lucro realizado</span></div>
      <div>{money(sum.projected)}<span>Lucro projetado (estoque com milheiro alvo)</span></div>
    </div>
    <form className="cpf-form" onSubmit={save}>
      <h2>{d.id ? "Editar operação" : "Nova operação"}</h2>
      <div className="cpf-fields">
        <label>Data<input className="input" type="date" required value={d.opDate} onChange={e => set("opDate", e.target.value)} /></label>
        <label>Origem das milhas<select className="input" value={d.origin} onChange={e => set("origin", e.target.value)}><option value="propria">Minha conta (uso próprio)</option><option value="terceiro">Conta de terceiro</option></select></label>
        <label>Conta (apelido)<input className="input" required placeholder="Ex.: Esfera Ronaldo" value={d.accountName} onChange={e => set("accountName", e.target.value)} /></label>
        {d.origin === "terceiro" ? <label>Titular (terceiro)<input className="input" required value={d.holderName} onChange={e => set("holderName", e.target.value)} /></label> : null}
        <label>Programa de pontos (compra)<select className="input" value={d.pointsProgram} onChange={e => set("pointsProgram", e.target.value)}>{progs.map(p => <option key={p}>{p}</option>)}</select></label>
        {d.transferEnabled ? <label>Programa de milhas (destino da transferência)<select className="input" value={d.milesProgram} onChange={e => { const v = e.target.value; setD(cur => ({ ...cur, milesProgram: v, transferRatio: cur.ratioTouched ? cur.transferRatio : /iberia/i.test(v) ? "2" : "1" })); }}>{progs.map(p => <option key={p}>{p}</option>)}</select></label> : null}
        <label>Quantidade de pontos<input className="input" inputMode="numeric" required value={d.pointsQty} onChange={e => set("pointsQty", e.target.value)} /></label>
        <label>Desconto na compra (%)<input className="input" inputMode="decimal" placeholder="Ex.: 50 (não muda a quantidade de pontos)" value={d.discountPct} onChange={e => set("discountPct", e.target.value)} /></label>
        <label>Preço de tabela do milheiro de pontos (R$, opcional)<input className="input" inputMode="decimal" placeholder="Com o desconto, calcula o milheiro pago" value={d.listMilheiro} onChange={e => set("listMilheiro", e.target.value)} /></label>
        <label>{d.origin === "terceiro" ? "Milheiro pago ao terceiro (R$)" : "Milheiro de pontos pago (R$)"}<input className="input" inputMode="decimal" placeholder={live.effectiveMilheiroCents != null ? brl(live.effectiveMilheiroCents) : "Ex.: 35,00"} value={d.buyMilheiro} onChange={e => set("buyMilheiro", e.target.value)} /></label>
        <label>Quanto pagou no total (R$)<input className="input" inputMode="decimal" placeholder={live.effectiveMilheiroCents != null ? `${brl(live.paidCents)} (calculado)` : "0,00"} value={d.paid} onChange={e => set("paid", e.target.value)} /></label>
        <label>Bônus na compra (%) (pontos extras)<input className="input" inputMode="decimal" placeholder="Só se a compra deu pontos a mais" value={d.bonusPct} onChange={e => set("bonusPct", e.target.value)} /></label>
        <label className="cpf-check"><input type="checkbox" checked={d.transferEnabled} onChange={e => set("transferEnabled", e.target.checked)} /> Vou transferir os pontos para um programa de milhas (opcional)</label>
        {d.transferEnabled ? <label>Proporção da transferência (pontos para 1 milha)<input className="input" inputMode="decimal" placeholder="1 = 1:1 · 2 = 2:1" value={d.transferRatio} onChange={e => setD(cur => ({ ...cur, transferRatio: e.target.value, ratioTouched: true }))} /><small>Padrão 1:1 (programas nacionais). Iberia: 2:1, ou seja, 2 pontos viram 1 milha antes do bônus. Sugerido automaticamente pelo destino, mas dá pra editar.</small></label> : null}
        {d.transferEnabled ? <label>Bônus da transferência (%)<input className="input" inputMode="decimal" placeholder="Ex.: 25 (ainda não sabe? deixe vazio e simule abaixo)" value={d.transferBonus} onChange={e => set("transferBonus", e.target.value)} /><small>Milhas extras que o programa dá na promoção de transferência. Ex.: 25% = para cada 100 milhas transferidas você recebe 125. É aplicado depois da proporção. Sem promoção, deixe vazio (0%).</small></label> : null}
        <label>Milhas finais (auto, pode ajustar)<input className="input" inputMode="numeric" placeholder={num(live.milesQty)} value={d.milesQty} onChange={e => set("milesQty", e.target.value)} /></label>
        <label>Taxas / outros custos (R$)<input className="input" inputMode="decimal" value={d.fees} onChange={e => set("fees", e.target.value)} /></label>
        <label>Situação<select className="input" value={d.status} onChange={e => set("status", e.target.value)}><option value="estoque">Em estoque</option><option value="vendida">Vendida</option></select></label>
        <label>{d.status === "vendida" ? "Milheiro vendido (R$)" : "Milheiro alvo de venda (R$, opcional)"}<input className="input" inputMode="decimal" required={d.status === "vendida"} value={d.saleMilheiro} onChange={e => set("saleMilheiro", e.target.value)} /></label>
        {d.status === "vendida" ? <>
          <label>Milhas vendidas (vazio = todas)<input className="input" inputMode="numeric" value={d.soldMiles} onChange={e => set("soldMiles", e.target.value)} /></label>
          <label>Data da venda<input className="input" type="date" value={d.saleDate} onChange={e => set("saleDate", e.target.value)} /></label>
          <label>Comprador<input className="input" value={d.buyer} onChange={e => set("buyer", e.target.value)} /></label>
        </> : null}
        <label className="cpf-wide">Observações<textarea className="input" value={d.notes} onChange={e => set("notes", e.target.value)} /></label>
        <div className="cpf-wide" style={{ display: "flex", flexWrap: "wrap", gap: 18 }}>
          <span>Pontos: <strong>{num(live.pointsTotal)}</strong></span>
          <span>{d.transferEnabled ? "Milhas finais" : "Pontos finais"}: <strong>{num(live.milesQty)}</strong></span>
          {live.effectiveMilheiroCents != null ? <span>Milheiro de pontos: <strong>{brl(live.effectiveMilheiroCents)}</strong></span> : null}
          <span>Custo total: <strong>{brl(live.costTotalCents)}</strong></span>
          <span>Custo do milheiro final: <strong>{brl(live.costMilheiroCents)}</strong></span>
          {live.profitCents != null ? <span>{live.realized ? "Lucro" : "Lucro projetado"}: {money(live.profitCents)}{live.profitPct != null ? ` (${live.profitPct.toFixed(1).replace(".", ",")}%)` : ""}</span> : null}
        </div>
        {d.transferEnabled ? <div className="cpf-wide"><h2 style={{ fontSize: 14 }}>Simulação: vários bônus de transferência</h2>
          <div className="table-wrap"><table><thead><tr><th>Bônus</th><th>Milhas finais</th><th>Custo do milheiro</th><th>{d.saleMilheiro ? "Lucro (milheiro de venda informado)" : "Lucro (informe o milheiro de venda)"}</th></tr></thead><tbody>{simulateTransfer(toInput(d), [0, 10, 15, 20, 25, 30, 40, 50, 80, 100]).map(({ bonus, calc }) => <tr key={bonus} style={parseNum(d.transferBonus) === bonus ? { outline: "1px solid #4ade80" } : undefined}><td>{bonus}%</td><td>{num(calc.milesQty)}</td><td>{brl(calc.costMilheiroCents)}</td><td>{calc.profitCents != null ? <>{money(calc.profitCents)}{calc.profitPct != null ? ` (${calc.profitPct.toFixed(1).replace(".", ",")}%)` : ""}</> : "—"}</td></tr>)}</tbody></table></div></div> : null}
        <button className="primary-button" disabled={busy}>{d.id ? "Salvar edição" : "Registrar operação"}</button>
        {d.id ? <button type="button" className="dark-mini" onClick={() => setD({ ...empty, opDate: today() })}>Cancelar edição</button> : null}
      </div>
      <small>Pago = pontos ÷ 1.000 × milheiro de pontos pago (ou tabela × (1 − desconto)). Desconto não altera os pontos; bônus na compra aumenta os pontos. Na transferência: milhas = pontos ÷ proporção × (1 + bônus da transferência). Custo do milheiro = (pago + taxas) ÷ milhas finais × 1.000. Lucro = venda − custo proporcional às milhas vendidas.</small>
    </form>
    <section className="cpf-form">
      <h2>Operações</h2>
      <div className="cpf-filters">
        <select className="input" value={filter.origin} onChange={e => setFilter({ ...filter, origin: e.target.value })}><option value="">Todas as origens</option><option value="propria">Minha conta</option><option value="terceiro">Terceiros</option></select>
        <select className="input" value={filter.program} onChange={e => setFilter({ ...filter, program: e.target.value })}><option value="">Todos os programas</option>{progs.map(p => <option key={p}>{p}</option>)}</select>
        <select className="input" value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value })}><option value="">Todas as situações</option><option value="estoque">Em estoque</option><option value="vendida">Vendidas</option></select>
      </div>
      {sum.thirdProfit ? <p className="cpf-note">Lucro realizado só em contas de terceiros: {brl(sum.thirdProfit)}</p> : null}
      {!shown.length ? <p className="cpf-empty">{loaded ? "Nenhuma operação registrada." : "Carregando…"}</p> : <div className="table-wrap"><table><thead><tr><th>Data</th><th>Conta</th><th>Programas</th><th>Pontos</th><th>Desc.</th><th>Bônus compra</th><th>Transf.</th><th>Milhas finais</th><th>Pago</th><th>Custo do milheiro</th><th>Milheiro venda</th><th>Venda total</th><th>Lucro</th><th>Situação</th><th>Ações</th></tr></thead><tbody>{shown.map(({ r, c }) => <tr key={r.id}>
        <td>{dmy(r.op_date)}</td>
        <td>{r.account_name}<small>{r.origin === "terceiro" ? `Terceiro: ${r.holder_name}` : "Minha conta"}</small></td>
        <td>{r.points_program}{r.transfer_enabled ? ` → ${r.miles_program}` : ""}</td>
        <td>{num(r.points_qty)}</td><td>{r.discount_pct ? `${String(r.discount_pct).replace(".", ",")}%` : "—"}</td><td>{r.bonus_pct ? `${String(r.bonus_pct).replace(".", ",")}%` : "—"}</td><td>{r.transfer_enabled ? `${r.miles_program} ${String(r.transfer_ratio).replace(".", ",")}:1 +${String(r.transfer_bonus_pct).replace(".", ",")}%` : "sem transferência"}</td><td>{num(c.milesQty)}</td>
        <td>{brl(c.costTotalCents)}</td><td>{brl(c.costMilheiroCents)}</td>
        <td>{brl(r.sale_milheiro_cents)}</td><td>{r.sale_milheiro_cents != null ? brl(c.saleTotalCents) : "—"}</td>
        <td>{c.profitCents != null ? <>{money(c.profitCents)}{!c.realized ? <small>projetado</small> : null}</> : "—"}</td>
        <td>{r.status === "vendida" ? `Vendida ${dmy(r.sale_date)}${r.buyer ? ` · ${r.buyer}` : ""}` : "Em estoque"}</td>
        <td><button className="cpf-text-button" onClick={() => { setD(toDraft(r)); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</button> <button className="cpf-text-button" onClick={() => void del(r.id)}>Excluir</button></td>
      </tr>)}</tbody></table></div>}
    </section>
  </div>;
}
