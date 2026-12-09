import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { criptografarToken, descriptografarToken, limparVariavelOAuth } from "./email-oauth";

/*
 * Zoho Mail: centros de dados, tokens e chamadas à API.
 *
 * Segurança
 * - O servidor de contas vem do parâmetro "accounts-server" do callback.
 *   Só aceitamos os domínios oficiais da Zoho (lista abaixo): sem isso, um
 *   link forjado poderia fazer o FP Pipe mandar o client_secret para outro
 *   servidor.
 * - Tokens ficam criptografados (AES-256-GCM). O token de acesso (1 h) é
 *   reaproveitado até faltar 2 min para vencer: a Zoho limita quantos tokens
 *   novos podem ser pedidos em pouco tempo.
 */

export const ESCOPOS_ZOHO = [
  "ZohoMail.accounts.READ",
  "ZohoMail.messages.ALL",
  "ZohoMail.folders.READ",
].join(",");

/** Servidor de contas → servidor da API de e-mail. */
const CENTROS: Record<string, string> = {
  "https://accounts.zoho.com": "https://mail.zoho.com",
  "https://accounts.zoho.eu": "https://mail.zoho.eu",
  "https://accounts.zoho.in": "https://mail.zoho.in",
  "https://accounts.zoho.com.au": "https://mail.zoho.com.au",
  "https://accounts.zoho.jp": "https://mail.zoho.jp",
  "https://accounts.zohocloud.ca": "https://mail.zohocloud.ca",
  "https://accounts.zoho.sa": "https://mail.zoho.sa",
  "https://accounts.zoho.com.cn": "https://mail.zoho.com.cn",
};

export const SERVIDOR_CONTAS_PADRAO = "https://accounts.zoho.com";

/** Valida o servidor de contas recebido; devolve null se não for oficial. */
export function servidorContasValido(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const limpo = valor.trim().replace(/\/+$/, "").toLowerCase();
  return limpo in CENTROS ? limpo : null;
}

export function servidorMailDe(servidorContas: string): string {
  return CENTROS[servidorContas] ?? CENTROS[SERVIDOR_CONTAS_PADRAO];
}

export type ConexaoZoho = {
  usuario_id: string;
  account_id: string | null;
  email: string;
  remetente: string | null;
  refresh_token_criptografado: string;
  access_token_criptografado: string | null;
  access_token_expira_em: string | null;
  servidor_contas: string | null;
  servidor_mail: string | null;
};

export const CAMPOS_CONEXAO_ZOHO =
  "usuario_id, account_id, email, remetente, refresh_token_criptografado, access_token_criptografado, access_token_expira_em, servidor_contas, servidor_mail";

/** Troca o code do OAuth por tokens no centro de dados certo. */
export async function trocarCodigoZoho(servidorContas: string, code: string, redirectUri: string) {
  const r = await fetch(`${servidorContas}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: limparVariavelOAuth(process.env.ZOHO_OAUTH_CLIENT_ID),
      client_secret: limparVariavelOAuth(process.env.ZOHO_OAUTH_CLIENT_SECRET),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const dados = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!r.ok || dados.error) throw new Error(`Zoho token: ${dados.error ?? r.status}`);
  return dados;
}

/**
 * Token de acesso válido para a conexão: reaproveita o salvo ou renova
 * com o refresh token (e salva o novo, criptografado).
 */
export async function tokenZoho(admin: SupabaseClient, conexao: ConexaoZoho): Promise<string> {
  const margem = 2 * 60 * 1000;
  if (
    conexao.access_token_criptografado &&
    conexao.access_token_expira_em &&
    new Date(conexao.access_token_expira_em).getTime() - margem > Date.now()
  ) {
    try {
      return descriptografarToken(conexao.access_token_criptografado);
    } catch {
      // segue para renovar
    }
  }

  const servidorContas = servidorContasValido(conexao.servidor_contas) ?? SERVIDOR_CONTAS_PADRAO;
  const r = await fetch(`${servidorContas}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: descriptografarToken(conexao.refresh_token_criptografado),
      client_id: limparVariavelOAuth(process.env.ZOHO_OAUTH_CLIENT_ID),
      client_secret: limparVariavelOAuth(process.env.ZOHO_OAUTH_CLIENT_SECRET),
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const dados = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!r.ok || !dados.access_token) {
    throw new Error(
      dados.error === "invalid_code" || dados.error === "invalid_client"
        ? "A conexão com a Zoho expirou. Reconecte a sua caixa."
        : "Não foi possível renovar a conexão com a Zoho.",
    );
  }
  const expiraEm = new Date(Date.now() + (dados.expires_in ?? 3600) * 1000).toISOString();
  const cifrado = criptografarToken(dados.access_token);
  await admin
    .from("email_conexoes")
    .update({ access_token_criptografado: cifrado, access_token_expira_em: expiraEm })
    .eq("usuario_id", conexao.usuario_id);
  conexao.access_token_criptografado = cifrado;
  conexao.access_token_expira_em = expiraEm;
  return dados.access_token;
}

/** Endereço que aparece como remetente. */
export function remetenteZoho(conexao: Pick<ConexaoZoho, "remetente" | "email">): string {
  return conexao.remetente || conexao.email;
}

/**
 * Servidor da API de e-mail. Sempre derivado do servidor de contas VALIDADO
 * (nunca lido direto do banco: o próprio usuário pode editar a sua linha).
 */
export function baseMailZoho(conexao: Pick<ConexaoZoho, "servidor_contas">): string {
  return servidorMailDe(servidorContasValido(conexao.servidor_contas) ?? SERVIDOR_CONTAS_PADRAO);
}

/** Envia um e-mail pela caixa do usuário. Devolve o messageId da Zoho, se vier. */
export async function enviarEmailZoho(
  admin: SupabaseClient,
  conexao: ConexaoZoho,
  msg: { para: string; assunto: string; conteudo: string; formato?: "plaintext" | "html" },
): Promise<{ ok: boolean; status: number; messageId: string | null; erro?: string }> {
  if (!conexao.account_id) return { ok: false, status: 400, messageId: null, erro: "Conta Zoho sem accountId." };
  const token = await tokenZoho(admin, conexao);
  const r = await fetch(`${baseMailZoho(conexao)}/api/accounts/${encodeURIComponent(conexao.account_id)}/messages`, {
    method: "POST",
    headers: { Authorization: `Zoho-oauthtoken ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      fromAddress: remetenteZoho(conexao),
      toAddress: msg.para,
      subject: msg.assunto,
      content: msg.conteudo,
      mailFormat: msg.formato ?? "plaintext",
    }),
    signal: AbortSignal.timeout(30000),
  });
  const dados = (await r.json().catch(() => ({}))) as { data?: { messageId?: string | number }; status?: { description?: string } };
  return {
    ok: r.ok,
    status: r.status,
    messageId: dados.data?.messageId != null ? String(dados.data.messageId) : null,
    erro: r.ok ? undefined : dados.status?.description ?? `Zoho ${r.status}`,
  };
}
