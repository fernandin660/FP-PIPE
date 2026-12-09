import { NextResponse } from "next/server";
import { exigirAcesso } from "../../../../../lib/gate";
import { criarClienteSupabaseAdmin } from "../../../../../lib/supabase/admin";
import { baixarCorpo, marcarLidoZoho } from "../../../../../lib/email-caixa";

export const dynamic = "force-dynamic";

/** Abre um e-mail: devolve o corpo (baixa da Zoho na primeira vez). */
export async function GET(_req: Request, ctx: RouteContext<"/api/email/mensagens/[id]">) {
  const gate = await exigirAcesso();
  if (gate.resposta) return gate.resposta;
  const { supabase, usuarioId } = gate.ctx!;
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ erro: "E-mail inválido." }, { status: 400 });

  // Passa pelas regras do banco: só abre se o usuário pode ver a mensagem.
  const { data: msg } = await supabase
    .from("email_mensagens")
    .select("id, usuario_id, message_id, folder_id, corpo_html, lido")
    .eq("id", id)
    .maybeSingle();
  if (!msg) return NextResponse.json({ erro: "E-mail não encontrado." }, { status: 404 });

  const admin = criarClienteSupabaseAdmin();
  if (!admin) return NextResponse.json({ erro: "Banco indisponível." }, { status: 503 });
  let html = msg.corpo_html as string | null;
  if (html == null) {
    try {
      html = await baixarCorpo(admin, msg);
    } catch (e) {
      return NextResponse.json({ erro: e instanceof Error ? e.message : "Não foi possível abrir." }, { status: 502 });
    }
  }
  if (!msg.lido && msg.usuario_id === usuarioId) {
    await admin.from("email_mensagens").update({ lido: true }).eq("id", id);
    void marcarLidoZoho(admin, usuarioId, msg.message_id);
  }
  return NextResponse.json({ html });
}
