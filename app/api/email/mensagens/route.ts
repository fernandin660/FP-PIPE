import { NextResponse } from "next/server";
import { exigirAcesso } from "../../../../lib/gate";

export const dynamic = "force-dynamic";

const CAMPOS =
  "id, usuario_id, pasta, direcao, de_email, de_nome, para, cc, assunto, resumo, data_envio, lido, tem_anexo, visibilidade, thread_id, company_id, lead_pipeline_id, contato_id, empresa:companies(id, nome_fantasia, razao_social)";

/**
 * Lista e-mails.
 * - ?pasta=entrada|enviados → caixa do usuário logado
 * - ?company_id=…           → todos os e-mails vinculados à empresa (ficha do lead)
 * A visibilidade é garantida pelas regras do banco (RLS).
 */
export async function GET(req: Request) {
  const gate = await exigirAcesso();
  if (gate.resposta) return gate.resposta;
  const { supabase, usuarioId, orgId } = gate.ctx!;
  const url = new URL(req.url);
  const pasta = url.searchParams.get("pasta");
  const empresa = url.searchParams.get("company_id");
  const busca = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const antes = url.searchParams.get("antes");
  const limite = Math.min(Number(url.searchParams.get("limite")) || 50, 100);

  let consulta = supabase.from("email_mensagens").select(CAMPOS).eq("organizacao_id", orgId).order("data_envio", { ascending: false }).limit(limite);
  if (empresa) {
    if (!/^[0-9a-f-]{36}$/i.test(empresa)) return NextResponse.json({ erro: "Empresa inválida." }, { status: 400 });
    consulta = consulta.eq("company_id", empresa);
  } else {
    consulta = consulta.eq("usuario_id", usuarioId).eq("pasta", pasta === "enviados" ? "enviados" : "entrada");
  }
  if (antes && !Number.isNaN(Date.parse(antes))) consulta = consulta.lt("data_envio", antes);
  if (busca) {
    const termo = busca.replace(/[%,()]/g, " ");
    consulta = consulta.or(`assunto.ilike.%${termo}%,de_email.ilike.%${termo}%,de_nome.ilike.%${termo}%,resumo.ilike.%${termo}%`);
  }
  const { data, error } = await consulta;
  if (error) return NextResponse.json({ erro: "Falha ao carregar e-mails." }, { status: 500 });

  const [{ data: conexao }, { data: sync }] = await Promise.all([
    supabase.from("email_conexoes").select("provedor, email, remetente").eq("usuario_id", usuarioId).maybeSingle(),
    supabase.from("email_sync").select("ultima_sync, ultimo_erro").eq("usuario_id", usuarioId).maybeSingle(),
  ]);
  return NextResponse.json({
    mensagens: data ?? [],
    conexao: conexao ? { provedor: conexao.provedor, email: conexao.remetente || conexao.email } : null,
    sync: sync ?? null,
  });
}
