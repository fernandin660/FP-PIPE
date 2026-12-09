import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CAMPOS_CONEXAO_ZOHO, baseMailZoho, remetenteZoho, tokenZoho, type ConexaoZoho } from "./zoho";

/*
 * Caixa de e-mail conectada (Zoho Mail).
 *
 * - Sincroniza Entrada e Enviados da caixa do usuário para email_mensagens.
 * - Vincula cada mensagem à empresa/pessoa do CRM pelo endereço de e-mail
 *   (de/para/cc). Vinculada → "compartilhado" (a equipe vê na ficha do lead).
 *   Sem vínculo → "privado" (só o dono da caixa vê).
 * - O corpo do e-mail só é baixado quando alguém abre a mensagem.
 */

export type Conexao = ConexaoZoho & { provedor: string; organizacao_id: string; enderecos: string[] | null };
const CAMPOS_CONEXAO = `provedor, organizacao_id, enderecos, ${CAMPOS_CONEXAO_ZOHO}`;

export async function carregarConexao(admin: SupabaseClient, usuarioId: string): Promise<Conexao | null> {
  const { data } = await admin.from("email_conexoes").select(CAMPOS_CONEXAO).eq("usuario_id", usuarioId).maybeSingle<Conexao>();
  return data ?? null;
}

/* ---------- utilidades ---------- */

const ENTIDADES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };
function decodificar(s: string): string {
  return s.replace(/&(lt|gt|quot|#39|amp);/g, (m) => ENTIDADES[m] ?? m);
}

/** Extrai endereços de um campo como `"Nome"<a@b.com>, c@d.com`. */
export function extrairEmails(valor: unknown): string[] {
  if (typeof valor !== "string" || !valor) return [];
  const texto = decodificar(valor);
  const achados = texto.match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
  return Array.from(new Set(achados.map((e) => e.toLowerCase())));
}

function nomeRemetente(sender: unknown, email: string | null): string | null {
  if (typeof sender !== "string" || !sender.trim()) return null;
  const n = decodificar(sender).replace(/<[^>]*>/g, "").replace(/"/g, "").trim();
  return n && n.toLowerCase() !== email ? n.slice(0, 200) : null;
}

/* ---------- API Zoho ---------- */

async function zoho<T>(admin: SupabaseClient, conexao: Conexao, caminho: string, init?: RequestInit): Promise<T> {
  const token = await tokenZoho(admin, conexao);
  const r = await fetch(`${baseMailZoho(conexao)}/api/accounts/${encodeURIComponent(conexao.account_id ?? "")}${caminho}`, {
    ...init,
    headers: { Authorization: `Zoho-oauthtoken ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(20000),
  });
  const dados = (await r.json().catch(() => ({}))) as T & { status?: { code?: number; description?: string } };
  if (!r.ok) throw new Error(`Zoho ${r.status}: ${dados?.status?.description ?? "erro"}`);
  return dados;
}

type PastaZoho = { folderId?: string; folderName?: string; folderType?: string };
type MensagemZoho = {
  messageId?: string | number;
  threadId?: string | number;
  folderId?: string | number;
  fromAddress?: string;
  sender?: string;
  toAddress?: string;
  ccAddress?: string;
  subject?: string;
  summary?: string;
  receivedTime?: string | number;
  sentDateInGMT?: string | number;
  status?: string;
  hasAttachment?: string | boolean;
};

async function idsPastas(admin: SupabaseClient, conexao: Conexao) {
  const { data } = await admin.from("email_sync").select("pasta_entrada, pasta_enviados").eq("usuario_id", conexao.usuario_id).maybeSingle();
  if (data?.pasta_entrada && data?.pasta_enviados) return { entrada: data.pasta_entrada as string, enviados: data.pasta_enviados as string };
  const r = await zoho<{ data?: PastaZoho[] }>(admin, conexao, "/folders");
  const pastas = r.data ?? [];
  const achar = (tipo: string) => pastas.find((p) => (p.folderType ?? "").toLowerCase() === tipo)?.folderId;
  const entrada = achar("inbox");
  const enviados = achar("sent");
  if (!entrada || !enviados) throw new Error("Não encontrei as pastas Entrada/Enviados na Zoho.");
  await admin.from("email_sync").upsert({ usuario_id: conexao.usuario_id, pasta_entrada: String(entrada), pasta_enviados: String(enviados) });
  return { entrada: String(entrada), enviados: String(enviados) };
}

/* ---------- vínculo com o CRM ---------- */

type Vinculo = { company_id: string | null; contato_id: string | null; lead_pipeline_id: string | null };

async function vincular(admin: SupabaseClient, orgId: string, emails: string[]): Promise<Map<string, Vinculo>> {
  const mapa = new Map<string, Vinculo>();
  if (emails.length === 0) return mapa;
  const { data } = await admin.rpc("email_vinculos", { p_org: orgId, p_emails: emails });
  const linhas = (data ?? []) as { email: string; company_id: string | null; contato_id: string | null }[];
  for (const l of linhas) {
    const atual = mapa.get(l.email);
    // Preferir a linha que traz a pessoa (contato) — ela também traz a empresa.
    if (!atual || (!atual.contato_id && l.contato_id)) {
      mapa.set(l.email, { company_id: l.company_id ?? atual?.company_id ?? null, contato_id: l.contato_id ?? null, lead_pipeline_id: null });
    }
  }
  const empresas = Array.from(new Set(Array.from(mapa.values()).map((v) => v.company_id).filter(Boolean))) as string[];
  if (empresas.length) {
    const { data: leads } = await admin
      .from("lead_pipeline")
      .select("id, company_id, atualizado_em")
      .eq("organizacao_id", orgId)
      .in("company_id", empresas)
      .order("atualizado_em", { ascending: false });
    const porEmpresa = new Map<string, string>();
    for (const l of leads ?? []) if (!porEmpresa.has(l.company_id)) porEmpresa.set(l.company_id, l.id);
    for (const v of mapa.values()) if (v.company_id) v.lead_pipeline_id = porEmpresa.get(v.company_id) ?? null;
  }
  return mapa;
}

/** Vínculo de uma mensagem: o primeiro endereço externo que bate com o CRM. */
function vinculoDe(enderecos: string[], proprios: Set<string>, mapa: Map<string, Vinculo>): Vinculo | null {
  for (const e of enderecos) {
    if (proprios.has(e)) continue;
    const v = mapa.get(e);
    if (v) return v;
  }
  return null;
}

/* ---------- sincronização ---------- */

type Linha = Record<string, unknown> & { message_id: string; _enderecos: string[] };

function paraLinha(m: MensagemZoho, conexao: Conexao, pasta: "entrada" | "enviados"): Linha | null {
  if (m.messageId == null) return null;
  const de = extrairEmails(m.fromAddress)[0] ?? null;
  const para = extrairEmails(m.toAddress);
  const cc = extrairEmails(m.ccAddress);
  const ms = Number(m.receivedTime ?? m.sentDateInGMT ?? Date.now());
  return {
    organizacao_id: conexao.organizacao_id,
    usuario_id: conexao.usuario_id,
    provedor: "zoho",
    message_id: String(m.messageId),
    thread_id: m.threadId != null ? String(m.threadId) : null,
    folder_id: m.folderId != null ? String(m.folderId) : null,
    pasta,
    direcao: pasta === "enviados" ? "enviado" : "recebido",
    de_email: de,
    de_nome: nomeRemetente(m.sender, de),
    para,
    cc,
    assunto: m.subject ? decodificar(String(m.subject)).slice(0, 500) : null,
    resumo: m.summary ? decodificar(String(m.summary)).slice(0, 400) : null,
    data_envio: new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString(),
    lido: pasta === "enviados" ? true : String(m.status ?? "1") !== "0",
    tem_anexo: m.hasAttachment === true || m.hasAttachment === "1",
    _enderecos: [de, ...para, ...cc].filter(Boolean) as string[],
  };
}

export type ResultadoSync = { ok: boolean; novas: number; vinculadas: number; erro?: string; pulou?: boolean };

/**
 * Sincroniza a caixa de um usuário. `minIntervaloSeg` evita chamadas
 * repetidas à Zoho (a rota pública do agendador usa 8 min).
 */
export async function sincronizarCaixa(
  admin: SupabaseClient,
  usuarioId: string,
  { minIntervaloSeg = 60 }: { minIntervaloSeg?: number } = {},
): Promise<ResultadoSync> {
  const conexao = await carregarConexao(admin, usuarioId);
  if (!conexao) return { ok: false, novas: 0, vinculadas: 0, erro: "Caixa de e-mail não conectada." };
  if (conexao.provedor !== "zoho") return { ok: false, novas: 0, vinculadas: 0, erro: "Por enquanto a caixa de entrada funciona com Zoho Mail." };

  // Trava simples: uma sincronização por vez e no mínimo `minIntervaloSeg` entre elas.
  const agora = new Date();
  const { data: estado } = await admin.from("email_sync").select("ultima_sync, em_andamento_ate").eq("usuario_id", usuarioId).maybeSingle();
  if (estado?.em_andamento_ate && new Date(estado.em_andamento_ate) > agora) return { ok: true, novas: 0, vinculadas: 0, pulou: true };
  if (estado?.ultima_sync && agora.getTime() - new Date(estado.ultima_sync).getTime() < minIntervaloSeg * 1000) {
    return { ok: true, novas: 0, vinculadas: 0, pulou: true };
  }
  const primeira = !estado?.ultima_sync;
  await admin.from("email_sync").upsert({ usuario_id: usuarioId, em_andamento_ate: new Date(agora.getTime() + 120000).toISOString() });

  try {
    const pastas = await idsPastas(admin, conexao);
    const paginas = primeira ? 4 : 1; // 1ª vez: até 200 por pasta; depois: as 50 mais recentes
    const linhas: Linha[] = [];
    for (const [pasta, folderId] of [["entrada", pastas.entrada], ["enviados", pastas.enviados]] as const) {
      for (let p = 0; p < paginas; p++) {
        const r = await zoho<{ data?: MensagemZoho[] }>(
          admin,
          conexao,
          `/messages/view?folderId=${encodeURIComponent(folderId)}&start=${p * 50 + 1}&limit=50`,
        );
        const lote = (r.data ?? []).map((m) => paraLinha(m, conexao, pasta)).filter(Boolean) as Linha[];
        linhas.push(...lote);
        if (lote.length < 50) break;
      }
    }

    const proprios = new Set([conexao.email, conexao.remetente, ...(conexao.enderecos ?? [])].filter(Boolean).map((e) => String(e).toLowerCase()));
    const todos = Array.from(new Set(linhas.flatMap((l) => l._enderecos))).filter((e) => !proprios.has(e));
    const mapa = await vincular(admin, conexao.organizacao_id, todos);

    let vinculadas = 0;
    const registros = linhas.map(({ _enderecos, ...l }) => {
      const v = vinculoDe(_enderecos, proprios, mapa);
      if (v) vinculadas++;
      return { ...l, ...(v ?? { company_id: null, contato_id: null, lead_pipeline_id: null }), visibilidade: v ? "compartilhado" : "privado" };
    });

    // Novas mensagens entram; as que já existem não são sobrescritas
    // (preserva vínculos manuais e o corpo já baixado).
    const { data: inseridas, error } = await admin
      .from("email_mensagens")
      .upsert(registros, { onConflict: "usuario_id,message_id", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error(error.message);

    // Mensagens antigas sem vínculo: tenta de novo (o contato pode ter sido cadastrado depois).
    await revincularPendentes(admin, conexao, proprios);

    await admin.from("email_sync").upsert({ usuario_id: usuarioId, ultima_sync: new Date().toISOString(), ultimo_erro: null, em_andamento_ate: null });
    return { ok: true, novas: inseridas?.length ?? 0, vinculadas };
  } catch (e) {
    const erro = e instanceof Error ? e.message : "Falha ao sincronizar.";
    await admin.from("email_sync").upsert({ usuario_id: usuarioId, ultimo_erro: erro.slice(0, 300), em_andamento_ate: null });
    return { ok: false, novas: 0, vinculadas: 0, erro };
  }
}

async function revincularPendentes(admin: SupabaseClient, conexao: Conexao, proprios: Set<string>) {
  const { data: pendentes } = await admin
    .from("email_mensagens")
    .select("id, de_email, para, cc")
    .eq("usuario_id", conexao.usuario_id)
    .is("company_id", null)
    .eq("vinculo_manual", false)
    .gte("data_envio", new Date(Date.now() - 90 * 86400000).toISOString())
    .limit(500);
  if (!pendentes?.length) return;
  const enderecosDe = (m: { de_email: string | null; para: string[]; cc: string[] }) =>
    [m.de_email, ...(m.para ?? []), ...(m.cc ?? [])].filter(Boolean) as string[];
  const todos = Array.from(new Set(pendentes.flatMap(enderecosDe))).filter((e) => !proprios.has(e));
  const mapa = await vincular(admin, conexao.organizacao_id, todos);
  if (mapa.size === 0) return;
  for (const m of pendentes) {
    const v = vinculoDe(enderecosDe(m), proprios, mapa);
    if (v) await admin.from("email_mensagens").update({ ...v, visibilidade: "compartilhado" }).eq("id", m.id);
  }
}

/* ---------- leitura e envio ---------- */

export async function baixarCorpo(admin: SupabaseClient, mensagem: { id: string; usuario_id: string; message_id: string; folder_id: string | null }): Promise<string> {
  const conexao = await carregarConexao(admin, mensagem.usuario_id);
  if (!conexao || conexao.provedor !== "zoho" || !mensagem.folder_id) throw new Error("Não foi possível abrir este e-mail.");
  const r = await zoho<{ data?: { content?: string } }>(
    admin,
    conexao,
    `/folders/${encodeURIComponent(mensagem.folder_id)}/messages/${encodeURIComponent(mensagem.message_id)}/content?includeBlockContent=true`,
  );
  const html = r.data?.content ?? "";
  await admin.from("email_mensagens").update({ corpo_html: html }).eq("id", mensagem.id);
  return html;
}

export async function marcarLidoZoho(admin: SupabaseClient, usuarioId: string, messageId: string) {
  const conexao = await carregarConexao(admin, usuarioId);
  if (!conexao || conexao.provedor !== "zoho") return;
  await zoho(admin, conexao, "/updatemessage", { method: "PUT", body: JSON.stringify({ mode: "markAsRead", messageId: [messageId] }) }).catch(() => null);
}

export type NovoEmail = {
  para: string[];
  cc?: string[];
  assunto: string;
  corpo: string;
  responderA?: { message_id: string } | null;
  /** Vínculo explícito (ex.: e-mail enviado pela ficha do lead). Já validado pela rota. */
  vincularA?: { company_id: string; lead_pipeline_id: string | null } | null;
};

/**
 * Envia pela caixa do usuário e já grava em "Enviados", vinculado ao CRM.
 * Corpo em texto simples (escapado para HTML com quebras de linha).
 */
export async function enviarDaCaixa(admin: SupabaseClient, usuarioId: string, msg: NovoEmail) {
  const conexao = await carregarConexao(admin, usuarioId);
  if (!conexao) throw new Error("Conecte sua caixa de e-mail em Disparos antes de enviar.");
  if (conexao.provedor !== "zoho") throw new Error("Por enquanto o envio pelo CRM funciona com Zoho Mail.");

  const html = msg.corpo
    .split("\n")
    .map((l) => l.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"))
    .join("<br>");
  const corpo = {
    fromAddress: remetenteZoho(conexao),
    toAddress: msg.para.join(","),
    ...(msg.cc?.length ? { ccAddress: msg.cc.join(",") } : {}),
    subject: msg.assunto,
    content: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${html}</div>`,
    mailFormat: "html",
    ...(msg.responderA ? { action: "reply" } : {}),
  };
  const caminho = msg.responderA ? `/messages/${encodeURIComponent(msg.responderA.message_id)}` : "/messages";
  const r = await zoho<{ data?: { messageId?: string | number; threadId?: string | number } }>(admin, conexao, caminho, {
    method: "POST",
    body: JSON.stringify(corpo),
  });

  const proprios = new Set([conexao.email, conexao.remetente, ...(conexao.enderecos ?? [])].filter(Boolean).map((e) => String(e).toLowerCase()));
  const enderecos = [...msg.para, ...(msg.cc ?? [])].map((e) => e.toLowerCase());
  const mapa = await vincular(admin, conexao.organizacao_id, enderecos.filter((e) => !proprios.has(e)));
  const automatico = vinculoDe(enderecos, proprios, mapa);
  const v: Vinculo | null = msg.vincularA
    ? {
        company_id: msg.vincularA.company_id,
        lead_pipeline_id: msg.vincularA.lead_pipeline_id ?? automatico?.lead_pipeline_id ?? null,
        contato_id: automatico?.company_id === msg.vincularA.company_id ? automatico.contato_id : null,
      }
    : automatico;
  const messageId = r.data?.messageId != null ? String(r.data.messageId) : `local-${crypto.randomUUID()}`;
  const { data: linha } = await admin
    .from("email_mensagens")
    .upsert(
      {
        organizacao_id: conexao.organizacao_id,
        usuario_id: usuarioId,
        provedor: "zoho",
        message_id: messageId,
        thread_id: r.data?.threadId != null ? String(r.data.threadId) : null,
        pasta: "enviados",
        direcao: "enviado",
        de_email: remetenteZoho(conexao).toLowerCase(),
        para: msg.para.map((e) => e.toLowerCase()),
        cc: (msg.cc ?? []).map((e) => e.toLowerCase()),
        assunto: msg.assunto.slice(0, 500),
        resumo: msg.corpo.replace(/\s+/g, " ").slice(0, 400),
        corpo_html: corpo.content,
        data_envio: new Date().toISOString(),
        lido: true,
        ...(v ?? { company_id: null, contato_id: null, lead_pipeline_id: null }),
        visibilidade: v ? "compartilhado" : "privado",
        vinculo_manual: Boolean(msg.vincularA),
      },
      { onConflict: "usuario_id,message_id" },
    )
    .select("id, company_id, lead_pipeline_id")
    .maybeSingle();
  return { id: linha?.id ?? null, company_id: linha?.company_id ?? null, lead_pipeline_id: linha?.lead_pipeline_id ?? null };
}
