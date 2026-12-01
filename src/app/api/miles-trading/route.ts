import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { getSessionUser } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { isTrustedMutation, readJsonBody, RequestInputError } from "@/lib/security";

export const runtime = "nodejs";

let ready: Promise<unknown> | null = null;
function schema() {
  if (!ready) {
    ready = getPool().query(`
      CREATE TABLE IF NOT EXISTS miles_trade_ops (
        id UUID PRIMARY KEY,
        agency_id UUID NOT NULL REFERENCES agencies(id),
        created_by TEXT NOT NULL,
        op_date DATE NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('propria','terceiro')),
        account_name TEXT NOT NULL DEFAULT '',
        holder_name TEXT NOT NULL DEFAULT '',
        points_program TEXT NOT NULL DEFAULT '',
        miles_program TEXT NOT NULL DEFAULT '',
        points_qty BIGINT NOT NULL DEFAULT 0 CHECK (points_qty >= 0),
        bonus_pct NUMERIC(7,2) NOT NULL DEFAULT 0 CHECK (bonus_pct >= 0),
        miles_qty_override BIGINT CHECK (miles_qty_override >= 0),
        paid_cents BIGINT CHECK (paid_cents >= 0),
        buy_milheiro_cents BIGINT CHECK (buy_milheiro_cents >= 0),
        fees_cents BIGINT NOT NULL DEFAULT 0 CHECK (fees_cents >= 0),
        status TEXT NOT NULL DEFAULT 'estoque' CHECK (status IN ('estoque','vendida')),
        sale_milheiro_cents BIGINT CHECK (sale_milheiro_cents >= 0),
        sold_miles BIGINT CHECK (sold_miles >= 0),
        sale_date DATE,
        buyer TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE miles_trade_ops ADD COLUMN IF NOT EXISTS discount_pct NUMERIC(7,2) NOT NULL DEFAULT 0 CHECK (discount_pct >= 0 AND discount_pct <= 100);
      ALTER TABLE miles_trade_ops ADD COLUMN IF NOT EXISTS list_milheiro_cents BIGINT CHECK (list_milheiro_cents >= 0);
      ALTER TABLE miles_trade_ops ADD COLUMN IF NOT EXISTS transfer_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE miles_trade_ops ADD COLUMN IF NOT EXISTS transfer_bonus_pct NUMERIC(7,2) NOT NULL DEFAULT 0 CHECK (transfer_bonus_pct >= 0);
      ALTER TABLE miles_trade_ops ADD COLUMN IF NOT EXISTS transfer_ratio NUMERIC(6,2) NOT NULL DEFAULT 1 CHECK (transfer_ratio > 0 AND transfer_ratio <= 100);
      ALTER TABLE miles_trade_ops DROP CONSTRAINT IF EXISTS miles_trade_ops_status_check;
      ALTER TABLE miles_trade_ops ADD CONSTRAINT miles_trade_ops_status_check CHECK (status IN ('estoque','vendida','uso_proprio'));
      CREATE INDEX IF NOT EXISTS miles_trade_ops_agency ON miles_trade_ops(agency_id, op_date DESC);
    `).catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const text = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max);
const date = (v: unknown) => { const s = String(v ?? ""); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) ? s : null; };
const int = (v: unknown, max = 1e12) => { if (v === null || v === undefined || v === "") return null; const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 0 || n > max) throw new RequestInputError("Valor numérico inválido."); return n; };

function parse(body: Record<string, unknown>) {
  const opDate = date(body.opDate);
  if (!opDate) throw new RequestInputError("Data da operação inválida.");
  const origin = body.origin === "terceiro" ? "terceiro" : "propria";
  const bonus = Number(body.bonusPct ?? 0);
  if (!Number.isFinite(bonus) || bonus < 0 || bonus > 1000) throw new RequestInputError("Bônus inválido.");
  const discount = Number(body.discountPct ?? 0), tbonus = Number(body.transferBonusPct ?? 0);
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw new RequestInputError("Desconto inválido.");
  if (!Number.isFinite(tbonus) || tbonus < 0 || tbonus > 1000) throw new RequestInputError("Bônus da transferência inválido.");
  const ratio = Number(body.transferRatio ?? 1);
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 100) throw new RequestInputError("Proporção da transferência inválida.");
  const status = body.status === "vendida" ? "vendida" : body.status === "uso_proprio" ? "uso_proprio" : "estoque";
  const saleMilheiro = status === "uso_proprio" ? null : int(body.saleMilheiroCents);
  if (status === "vendida" && saleMilheiro == null) throw new RequestInputError("Informe o milheiro da venda.");
  return [opDate, origin, text(body.accountName), text(body.holderName), text(body.pointsProgram, 60), text(body.milesProgram, 60),
    int(body.pointsQty) ?? 0, bonus, int(body.milesQtyOverride), int(body.paidCents), int(body.buyMilheiroCents), int(body.feesCents) ?? 0,
    status, saleMilheiro, int(body.soldMiles), date(body.saleDate), text(body.buyer), text(body.notes, 1000), discount, int(body.listMilheiroCents), body.transferEnabled === true, tbonus, ratio];
}

const cols = "transfer_ratio,discount_pct,list_milheiro_cents,transfer_enabled,transfer_bonus_pct,id,op_date,origin,account_name,holder_name,points_program,miles_program,points_qty,bonus_pct,miles_qty_override,paid_cents,buy_milheiro_cents,fees_cents,status,sale_milheiro_cents,sold_miles,sale_date,buyer,notes";

export async function GET(request: NextRequest) {
  const user = await getSessionUser(request);
  if (!user) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  try {
    await schema();
    const r = await getPool().query(`SELECT ${cols} FROM miles_trade_ops WHERE agency_id=$1 ORDER BY op_date DESC, created_at DESC`, [user.dataAgencyId]);
    const rows = r.rows.map((x) => ({ ...x, op_date: String(x.op_date instanceof Date ? x.op_date.toISOString() : x.op_date).slice(0, 10), sale_date: x.sale_date ? String(x.sale_date instanceof Date ? x.sale_date.toISOString() : x.sale_date).slice(0, 10) : null,
      points_qty: Number(x.points_qty), bonus_pct: Number(x.bonus_pct), miles_qty_override: x.miles_qty_override == null ? null : Number(x.miles_qty_override), paid_cents: x.paid_cents == null ? null : Number(x.paid_cents), buy_milheiro_cents: x.buy_milheiro_cents == null ? null : Number(x.buy_milheiro_cents), fees_cents: Number(x.fees_cents), sale_milheiro_cents: x.sale_milheiro_cents == null ? null : Number(x.sale_milheiro_cents), sold_miles: x.sold_miles == null ? null : Number(x.sold_miles), discount_pct: Number(x.discount_pct), list_milheiro_cents: x.list_milheiro_cents == null ? null : Number(x.list_milheiro_cents), transfer_bonus_pct: Number(x.transfer_bonus_pct), transfer_ratio: Number(x.transfer_ratio) }));
    return NextResponse.json({ ops: rows }, { headers: { "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "Não foi possível carregar as operações." }, { status: 503 }); }
}

export async function POST(request: NextRequest) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "Requisição não permitida." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  try {
    await schema();
    const body = await readJsonBody<Record<string, unknown>>(request, 16384);
    const v = parse(body);
    const id = text(body.id, 40);
    if (id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RequestInputError("Registro inválido.");
      const r = await getPool().query(`UPDATE miles_trade_ops SET op_date=$3,origin=$4,account_name=$5,holder_name=$6,points_program=$7,miles_program=$8,points_qty=$9,bonus_pct=$10,miles_qty_override=$11,paid_cents=$12,buy_milheiro_cents=$13,fees_cents=$14,status=$15,sale_milheiro_cents=$16,sold_miles=$17,sale_date=$18,buyer=$19,notes=$20,discount_pct=$21,list_milheiro_cents=$22,transfer_enabled=$23,transfer_bonus_pct=$24,transfer_ratio=$25,updated_at=NOW() WHERE id=$1 AND agency_id=$2`, [id, user.dataAgencyId, ...v]);
      if (!r.rowCount) throw new RequestInputError("Operação não encontrada.", 404);
      return NextResponse.json({ id });
    }
    const nid = randomUUID();
    await getPool().query(`INSERT INTO miles_trade_ops (id,agency_id,created_by,op_date,origin,account_name,holder_name,points_program,miles_program,points_qty,bonus_pct,miles_qty_override,paid_cents,buy_milheiro_cents,fees_cents,status,sale_milheiro_cents,sold_miles,sale_date,buyer,notes,discount_pct,list_milheiro_cents,transfer_enabled,transfer_bonus_pct,transfer_ratio) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`, [nid, user.dataAgencyId, user.id, ...v]);
    return NextResponse.json({ id: nid });
  } catch (error) {
    if (error instanceof RequestInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "Não foi possível salvar a operação." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!isTrustedMutation(request)) return NextResponse.json({ error: "Requisição não permitida." }, { status: 403 });
  const user = await getSessionUser(request);
  if (!user) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  const id = request.nextUrl.searchParams.get("id") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Registro inválido." }, { status: 400 });
  try {
    await schema();
    await getPool().query("DELETE FROM miles_trade_ops WHERE id=$1 AND agency_id=$2", [id, user.dataAgencyId]);
    return NextResponse.json({ ok: true });
  } catch { return NextResponse.json({ error: "Não foi possível excluir." }, { status: 500 }); }
}
