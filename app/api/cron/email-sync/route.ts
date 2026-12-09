import { NextResponse } from "next/server";
import { criarClienteSupabaseAdmin } from "../../../../lib/supabase/admin";
import { sincronizarCaixa } from "../../../../lib/email-caixa";

/*
 * Chamado pelo agendador do banco (pg_cron) a cada 10 minutos.
 * Aberto de propósito e inofensivo: só traz e-mails da Zoho para o banco,
 * e cada caixa é sincronizada no máximo a cada 8 minutos (chamar de novo
 * não faz nada).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST() {
  const admin = criarClienteSupabaseAdmin();
  if (!admin) return NextResponse.json({ erro: "Banco indisponível." }, { status: 503 });
  const { data: conexoes } = await admin.from("email_conexoes").select("usuario_id").eq("provedor", "zoho").limit(50);
  const resultados: Record<string, string> = {};
  const inicio = Date.now();
  for (const c of conexoes ?? []) {
    if (Date.now() - inicio > 45000) break;
    const r = await sincronizarCaixa(admin, c.usuario_id, { minIntervaloSeg: 480 });
    resultados[c.usuario_id.slice(0, 8)] = r.pulou ? "pulou" : r.ok ? `+${r.novas}` : "erro";
  }
  return NextResponse.json({ ok: true, resultados });
}
