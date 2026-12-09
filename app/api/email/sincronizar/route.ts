import { NextResponse } from "next/server";
import { exigirAcesso } from "../../../../lib/gate";
import { criarClienteSupabaseAdmin } from "../../../../lib/supabase/admin";
import { sincronizarCaixa } from "../../../../lib/email-caixa";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Botão "Atualizar" da caixa: sincroniza a caixa do usuário logado. */
export async function POST() {
  const gate = await exigirAcesso();
  if (gate.resposta) return gate.resposta;
  const admin = criarClienteSupabaseAdmin();
  if (!admin) return NextResponse.json({ erro: "Banco indisponível." }, { status: 503 });
  const r = await sincronizarCaixa(admin, gate.ctx!.usuarioId, { minIntervaloSeg: 20 });
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
