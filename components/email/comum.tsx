"use client";

import { useEffect, useMemo, useState } from "react";
import { Aviso, BotaoPrimario, BotaoSecundario, Janela, Rotulo, classeCampo } from "../crm/ui";

export type EmailItem = {
  id: string;
  usuario_id: string;
  pasta: "entrada" | "enviados";
  direcao: "recebido" | "enviado";
  de_email: string | null;
  de_nome: string | null;
  para: string[];
  cc: string[];
  assunto: string | null;
  resumo: string | null;
  data_envio: string;
  lido: boolean;
  tem_anexo: boolean;
  visibilidade: "privado" | "compartilhado";
  thread_id: string | null;
  company_id: string | null;
  lead_pipeline_id: string | null;
  contato_id: string | null;
  empresa: { id: string; nome_fantasia: string | null; razao_social: string | null } | null;
};

export function nomeEmpresa(e: EmailItem["empresa"]): string | null {
  return e ? e.nome_fantasia || e.razao_social || null : null;
}

/** "16:21" hoje, "8 de dez." no ano, "8/12/25" antes. */
export function dataEmail(iso: string): string {
  const d = new Date(iso);
  const agora = new Date();
  const tz = "America/Sao_Paulo";
  const dia = (x: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: tz, dateStyle: "short" }).format(x);
  if (dia(d) === dia(agora)) return new Intl.DateTimeFormat("pt-BR", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
  if (d.getFullYear() === agora.getFullYear())
    return new Intl.DateTimeFormat("pt-BR", { timeZone: tz, day: "numeric", month: "short" }).format(d).replace(".", "") + ".";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: tz, day: "2-digit", month: "2-digit", year: "2-digit" }).format(d);
}

export function dataCompleta(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "long", timeStyle: "short" }).format(new Date(iso));
}

export function Cadeado({ visibilidade }: { visibilidade: EmailItem["visibilidade"] }) {
  const privado = visibilidade === "privado";
  return (
    <span
      title={privado ? "Privado: só você vê (não está vinculado a nenhum lead)" : "Compartilhado: a equipe vê na ficha do lead"}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
        privado ? "border-pipe-border text-pipe-muted" : "border-[#c9d1fb] bg-[#eef1fe] text-[#1b2c8f]"
      }`}
    >
      <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        {privado ? (
          <path d="M4 7V5a4 4 0 1 1 8 0v2h1v8H3V7h1Zm2 0h4V5a2 2 0 1 0-4 0v2Z" />
        ) : (
          <path d="M5 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm6 1a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM0 15c0-2.8 2.2-4 5-4s5 1.2 5 4H0Zm11 0c0-1.3-.4-2.4-1.2-3.2.4-.1.8-.1 1.2-.1 2.6 0 5 1 5 3.3H11Z" />
        )}
      </svg>
      {privado ? "Privado" : "Compartilhado"}
    </span>
  );
}

/**
 * Mostra o HTML de um e-mail com segurança: iframe isolado (sem scripts),
 * links abrem em nova aba e imagens externas ficam bloqueadas até o clique
 * (evita rastreadores e conteúdo malicioso).
 */
export function LeitorEmail({ id }: { id: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [imagens, setImagens] = useState(false);
  const [altura, setAltura] = useState(240);

  useEffect(() => {
    let vivo = true;
    fetch(`/api/email/mensagens/${id}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!vivo) return;
        if (!r.ok) setErro(d.erro ?? "Não foi possível abrir o e-mail.");
        else setHtml(d.html ?? "");
      })
      .catch(() => vivo && setErro("Falha de conexão."));
    return () => {
      vivo = false;
    };
  }, [id]);

  const temImagemExterna = useMemo(() => (html ? /<img[^>]+src=["']?https?:/i.test(html) : false), [html]);
  const doc = useMemo(() => {
    if (html == null) return "";
    const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${imagens ? " https: http:" : ""}`;
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><base target="_blank"><style>body{margin:0;padding:4px 2px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111114;word-wrap:break-word}img{max-width:100%;height:auto}blockquote{margin:8px 0;padding-left:10px;border-left:2px solid #d6d4cd;color:#5e5e66}</style></head><body>${html}</body></html>`;
  }, [html, imagens]);

  if (erro) return <Aviso>{erro}</Aviso>;
  if (html == null) return <p className="text-sm text-pipe-muted">Abrindo e-mail…</p>;
  return (
    <div>
      {temImagemExterna && !imagens && (
        <button onClick={() => setImagens(true)} className="mb-2 text-xs text-pipe-blue underline">
          Mostrar imagens externas
        </button>
      )}
      <iframe
        title="Conteúdo do e-mail"
        sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
        referrerPolicy="no-referrer"
        srcDoc={doc}
        className="w-full rounded-lg border border-pipe-border bg-white"
        style={{ height: altura }}
        onLoad={(e) => {
          const corpo = e.currentTarget.contentDocument?.body;
          if (corpo) setAltura(Math.min(Math.max(corpo.scrollHeight + 24, 160), 1400));
        }}
      />
    </div>
  );
}

export type Rascunho = {
  para: string;
  cc?: string;
  assunto: string;
  corpo: string;
  responderAId?: string | null;
  companyId?: string | null;
  leadPipelineId?: string | null;
};

/** Janela de escrever/responder e-mail (envia pela caixa conectada). */
export function ComporEmail({
  rascunho,
  remetente,
  aoFechar,
  aoEnviar,
}: {
  rascunho: Rascunho | null;
  remetente: string | null;
  aoFechar: () => void;
  aoEnviar?: () => void;
}) {
  const [para, setPara] = useState(rascunho?.para ?? "");
  const [cc, setCc] = useState(rascunho?.cc ?? "");
  const [mostrarCc, setMostrarCc] = useState(Boolean(rascunho?.cc));
  const [assunto, setAssunto] = useState(rascunho?.assunto ?? "");
  const [corpo, setCorpo] = useState(rascunho?.corpo ?? "");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  async function enviar() {
    setErro("");
    setEnviando(true);
    try {
      const r = await fetch("/api/email/enviar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          para,
          cc: mostrarCc ? cc : "",
          assunto,
          corpo,
          responder_a_id: rascunho?.responderAId ?? null,
          company_id: rascunho?.companyId ?? null,
          lead_pipeline_id: rascunho?.leadPipelineId ?? null,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErro(d.erro ?? "Não foi possível enviar.");
        return;
      }
      aoEnviar?.();
      aoFechar();
    } catch {
      setErro("Falha de conexão.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Janela aberta={rascunho !== null} titulo={rascunho?.responderAId ? "Responder e-mail" : "Novo e-mail"} aoFechar={aoFechar} largura="max-w-2xl">
      <div className="space-y-3">
        {remetente ? (
          <p className="text-xs text-pipe-muted">
            De: <span className="text-pipe-ink">{remetente}</span>
          </p>
        ) : (
          <Aviso>Conecte sua caixa de e-mail em Disparos para enviar.</Aviso>
        )}
        <div>
          <div className="flex items-end justify-between">
            <Rotulo htmlFor="email-para">Para</Rotulo>
            {!mostrarCc && (
              <button onClick={() => setMostrarCc(true)} className="mb-1.5 text-xs text-pipe-muted hover:text-pipe-ink">
                + Cc
              </button>
            )}
          </div>
          <input id="email-para" className={classeCampo} value={para} onChange={(e) => setPara(e.target.value)} placeholder="nome@empresa.com" />
        </div>
        {mostrarCc && (
          <div>
            <Rotulo htmlFor="email-cc">Cc</Rotulo>
            <input id="email-cc" className={classeCampo} value={cc} onChange={(e) => setCc(e.target.value)} />
          </div>
        )}
        <div>
          <Rotulo htmlFor="email-assunto">Assunto</Rotulo>
          <input id="email-assunto" className={classeCampo} value={assunto} onChange={(e) => setAssunto(e.target.value)} />
        </div>
        <div>
          <Rotulo htmlFor="email-corpo">Mensagem</Rotulo>
          <textarea id="email-corpo" rows={10} className={`${classeCampo} resize-y`} value={corpo} onChange={(e) => setCorpo(e.target.value)} />
        </div>
        {erro && <Aviso>{erro}</Aviso>}
        <div className="flex justify-end gap-2 pt-1">
          <BotaoSecundario onClick={aoFechar}>Cancelar</BotaoSecundario>
          <BotaoPrimario onClick={() => void enviar()} disabled={enviando || !remetente || !para.trim() || !assunto.trim() || !corpo.trim()}>
            {enviando ? "Enviando…" : "Enviar"}
          </BotaoPrimario>
        </div>
      </div>
    </Janela>
  );
}

/** Monta a resposta: destinatário, "Re:" e o texto citado. */
export function rascunhoResposta(m: EmailItem, meuEmail: string | null): Rascunho {
  const destino = m.direcao === "recebido" ? m.de_email ?? "" : m.para.filter((e) => e !== meuEmail).join(", ");
  const assunto = m.assunto ?? "";
  return {
    para: destino,
    assunto: /^re:/i.test(assunto) ? assunto : `Re: ${assunto}`,
    corpo: `\n\n— Em ${dataCompleta(m.data_envio)}, ${m.de_nome ?? m.de_email ?? ""} escreveu:\n${(m.resumo ?? "").slice(0, 300)}…`,
    responderAId: m.usuario_id ? m.id : null,
    companyId: m.company_id,
    leadPipelineId: m.lead_pipeline_id,
  };
}
