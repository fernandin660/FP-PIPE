"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Cadeado, ComporEmail, LeitorEmail, dataEmail, rascunhoResposta, type EmailItem, type Rascunho } from "./comum";

/**
 * E-mails de uma empresa/lead (ficha do negócio e da organização).
 * Mostra os e-mails vinculados (enviados e recebidos) e permite escrever
 * já vinculado à empresa — igual ao Pipedrive.
 */
export default function EmailsDoLead({
  companyId,
  leadPipelineId = null,
  emailSugerido = null,
  nomeSugerido = null,
}: {
  companyId: string;
  leadPipelineId?: string | null;
  emailSugerido?: string | null;
  nomeSugerido?: string | null;
}) {
  const [mensagens, setMensagens] = useState<EmailItem[]>([]);
  const [remetente, setRemetente] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [aberta, setAberta] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await fetch(`/api/email/mensagens?company_id=${companyId}&limite=50`);
      const d = await r.json().catch(() => null);
      if (r.ok && d) {
        setMensagens(d.mensagens ?? []);
        setRemetente(d.conexao?.email ?? null);
      }
    } finally {
      setCarregando(false);
    }
  }, [companyId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const novo = () =>
    setRascunho({
      para: emailSugerido ?? "",
      assunto: "",
      corpo: nomeSugerido ? `Olá ${nomeSugerido.split(" ")[0]},\n\n` : "",
      companyId,
      leadPipelineId,
    });

  return (
    <section className="rounded-xl border border-pipe-border bg-pipe-bg p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-pipe-muted">E-mails</p>
        {remetente ? (
          <button onClick={novo} className="rounded-full border border-pipe-border bg-white px-3 py-1 text-xs font-medium text-pipe-ink hover:border-pipe-ink/30">
            ✉ Escrever e-mail
          </button>
        ) : (
          <Link href="/disparos" className="text-xs text-pipe-blue underline">
            Conectar e-mail
          </Link>
        )}
      </div>

      {carregando ? (
        <p className="text-sm text-pipe-muted">Carregando e-mails…</p>
      ) : mensagens.length === 0 ? (
        <p className="text-sm text-pipe-muted">Nenhum e-mail com esta empresa ainda.</p>
      ) : (
        <ul className="space-y-2">
          {mensagens.map((m) => (
            <li key={m.id} className="rounded-lg border border-pipe-border bg-white">
              <button onClick={() => setAberta(aberta === m.id ? null : m.id)} className="w-full px-3 py-2.5 text-left">
                <div className="flex items-start justify-between gap-2">
                  <p className="truncate text-sm font-medium text-pipe-ink">
                    <span className="mr-1.5 text-pipe-muted" title={m.direcao === "enviado" ? "Enviado" : "Recebido"}>
                      {m.direcao === "enviado" ? "↗" : "↙"}
                    </span>
                    {m.assunto || "(sem assunto)"}
                  </p>
                  <span className="shrink-0 text-[11px] text-pipe-muted">{dataEmail(m.data_envio)}</span>
                </div>
                <p className="mt-0.5 truncate text-xs text-pipe-muted">
                  {m.de_nome || m.de_email} → {m.para.join(", ")}
                </p>
                {aberta !== m.id && m.resumo && <p className="mt-1 line-clamp-2 text-xs text-pipe-ink-soft">{m.resumo}</p>}
              </button>
              {aberta === m.id && (
                <div className="border-t border-pipe-border px-3 pb-3 pt-2">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <Cadeado visibilidade={m.visibilidade} />
                    {remetente && (
                      <button
                        onClick={() => setRascunho({ ...rascunhoResposta(m, remetente), companyId, leadPipelineId })}
                        className="rounded-full border border-pipe-border px-3 py-1 text-xs text-pipe-ink hover:border-pipe-ink/30"
                      >
                        ↩ Responder
                      </button>
                    )}
                  </div>
                  <LeitorEmail id={m.id} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {rascunho && (
        <ComporEmail
          key={JSON.stringify(rascunho)}
          rascunho={rascunho}
          remetente={remetente}
          aoFechar={() => setRascunho(null)}
          aoEnviar={() => void carregar()}
        />
      )}
    </section>
  );
}
