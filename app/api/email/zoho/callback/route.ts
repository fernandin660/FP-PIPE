import { NextResponse } from "next/server";
import { criptografarToken, validarEstadoOAuth, origemApp } from "../../../../../lib/email-oauth";
import { criarClienteSupabaseAdmin } from "../../../../../lib/supabase/admin";
import { SERVIDOR_CONTAS_PADRAO, servidorContasValido, servidorMailDe, trocarCodigoZoho } from "../../../../../lib/zoho";

type Endereco = { mailId?: string; isPrimary?: boolean; isConfirmed?: boolean };

export async function GET(request: Request) {
  const origem = origemApp(new URL(request.url).origin);
  const url = new URL(request.url);
  const estadoValido = await validarEstadoOAuth(url.searchParams.get("state") ?? "");
  if (!estadoValido) return NextResponse.redirect(`${origem}/disparos?email=estado_invalido`);
  const { usuarioId, orgId } = estadoValido;
  const code = url.searchParams.get("code");
  if (!code) return NextResponse.redirect(`${origem}/disparos?email=cancelado`);

  // Centro de dados da conta: só domínios oficiais da Zoho (protege o client_secret).
  const recebido = url.searchParams.get("accounts-server");
  const servidorContas = recebido ? servidorContasValido(recebido) : SERVIDOR_CONTAS_PADRAO;
  if (!servidorContas) return NextResponse.redirect(`${origem}/disparos?email=servidor_invalido`);
  const servidorMail = servidorMailDe(servidorContas);

  let tokens: Awaited<ReturnType<typeof trocarCodigoZoho>>;
  try {
    tokens = await trocarCodigoZoho(servidorContas, code, `${origem}/api/email/zoho/callback`);
  } catch (erro) {
    console.error("Erro token Zoho:", erro instanceof Error ? erro.message : erro);
    return NextResponse.redirect(`${origem}/disparos?email=erro_token`);
  }
  if (!tokens.refresh_token || !tokens.access_token) return NextResponse.redirect(`${origem}/disparos?email=sem_refresh_token`);

  const contasResposta = await fetch(`${servidorMail}/api/accounts`, {
    headers: { Authorization: `Zoho-oauthtoken ${tokens.access_token}` },
    signal: AbortSignal.timeout(10000),
  });
  const contas = (await contasResposta.json().catch(() => ({}))) as { data?: Array<{ accountId?: string; emailAddress?: unknown; primaryEmailAddress?: string }> };
  const conta = contas.data?.[0];
  if (!conta?.accountId) return NextResponse.redirect(`${origem}/disparos?email=zoho_sem_conta`);

  const lista: Endereco[] = Array.isArray(conta.emailAddress) ? (conta.emailAddress as Endereco[]) : [];
  const confirmados = lista.filter((e) => e.mailId && e.isConfirmed !== false).map((e) => e.mailId!.toLowerCase());
  const principal = (
    conta.primaryEmailAddress ||
    lista.find((e) => e.isPrimary && e.mailId)?.mailId ||
    confirmados[0] ||
    (typeof conta.emailAddress === "string" ? conta.emailAddress : "")
  ).toLowerCase();
  if (!principal) return NextResponse.redirect(`${origem}/disparos?email=zoho_sem_conta`);

  const admin = criarClienteSupabaseAdmin();
  if (!admin) return NextResponse.redirect(`${origem}/disparos?email=erro_banco`);
  const { error } = await admin.from("email_conexoes").upsert(
    {
      usuario_id: usuarioId,
      organizacao_id: orgId,
      provedor: "zoho",
      account_id: String(conta.accountId),
      email: principal,
      enderecos: Array.from(new Set([principal, ...confirmados])),
      remetente: principal,
      refresh_token_criptografado: criptografarToken(tokens.refresh_token),
      access_token_criptografado: criptografarToken(tokens.access_token),
      access_token_expira_em: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000).toISOString(),
      servidor_contas: servidorContas,
      servidor_mail: servidorMail,
      escopos: (tokens.scope ?? "").split(/[ ,]+/).filter(Boolean),
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: "usuario_id" },
  );
  if (error) {
    console.error("Erro ao salvar conexão Zoho:", error.message);
    return NextResponse.redirect(`${origem}/disparos?email=erro_salvar`);
  }
  return NextResponse.redirect(`${origem}/disparos?email=conectado`);
}
