import { NextResponse } from "next/server";
import { exigirAcesso } from "../../../../lib/gate";
import { exigirRateLimit } from "../../../../lib/rate-limit";
import { criarClienteSupabaseAdmin } from "../../../../lib/supabase/admin";
import { enviarDaCaixa } from "../../../../lib/email-caixa";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const EMAIL = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const UUID = /^[0-9a-f-]{36}$/i;

function lista(v: unknown): string[] {
  const bruto = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\s]+/) : [];
  return Array.from(new Set(bruto.map((e) => String(e).trim().toLowerCase()).filter(Boolean)));
}

/** Envia um e-mail 1:1 pela caixa conectada do usuário (caixa ou ficha do lead). */
export async function POST(req: Request) {
  const bloqueado = await exigirRateLimit(req, "email-enviar", 20, 60);
  if (bloqueado) return bloqueado;
  const gate = await exigirAcesso();
  if (gate.resposta) return gate.resposta;
  const { supabase, usuarioId, orgId } = gate.ctx!;

  const corpo = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const para = lista(corpo?.para);
  const cc = lista(corpo?.cc);
  const assunto = String(corpo?.assunto ?? "").trim().slice(0, 300);
  const texto = String(corpo?.corpo ?? "").slice(0, 20000);
  if (para.length === 0 || para.length + cc.length > 10 || ![...para, ...cc].every((e) => EMAIL.test(e))) {
    return NextResponse.json({ erro: "Confira os destinatários (até 10 endereços válidos)." }, { status: 400 });
  }
  if (!assunto || !texto.trim()) return NextResponse.json({ erro: "Preencha assunto e mensagem." }, { status: 400 });

  // Resposta a um e-mail: precisa ser da caixa do próprio usuário.
  let responderA: { message_id: string } | null = null;
  if (corpo?.responder_a_id) {
    const id = String(corpo.responder_a_id);
    if (!UUID.test(id)) return NextResponse.json({ erro: "E-mail original inválido." }, { status: 400 });
    const { data } = await supabase.from("email_mensagens").select("message_id, usuario_id").eq("id", id).maybeSingle();
    if (!data || data.usuario_id !== usuarioId || String(data.message_id).startsWith("local-")) responderA = null;
    else responderA = { message_id: data.message_id };
  }

  // Vínculo explícito (envio pela ficha): a empresa tem de ser da organização.
  let vincularA: { company_id: string; lead_pipeline_id: string | null } | null = null;
  if (corpo?.company_id) {
    const cid = String(corpo.company_id);
    if (!UUID.test(cid)) return NextResponse.json({ erro: "Empresa inválida." }, { status: 400 });
    const { data: emp } = await supabase.from("companies").select("id").eq("id", cid).eq("organizacao_id", orgId).maybeSingle();
    if (!emp) return NextResponse.json({ erro: "Empresa não encontrada." }, { status: 404 });
    let lid: string | null = null;
    if (corpo.lead_pipeline_id && UUID.test(String(corpo.lead_pipeline_id))) {
      const { data: lp } = await supabase.from("lead_pipeline").select("id").eq("id", String(corpo.lead_pipeline_id)).eq("organizacao_id", orgId).maybeSingle();
      lid = lp?.id ?? null;
    }
    vincularA = { company_id: cid, lead_pipeline_id: lid };
  }

  const admin = criarClienteSupabaseAdmin();
  if (!admin) return NextResponse.json({ erro: "Banco indisponível." }, { status: 503 });
  try {
    const r = await enviarDaCaixa(admin, usuarioId, { para, cc, assunto, corpo: texto, responderA, vincularA });
    if (r.lead_pipeline_id) {
      await admin.from("pipeline_historico").insert({
        organizacao_id: orgId,
        lead_pipeline_id: r.lead_pipeline_id,
        company_id: r.company_id,
        usuario_id: usuarioId,
        tipo_evento: "email_enviado",
        dados: { assunto, email_destino: para.join(", "), email_id: r.id },
      });
    }
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    return NextResponse.json({ erro: e instanceof Error ? e.message : "Falha ao enviar." }, { status: 502 });
  }
}
