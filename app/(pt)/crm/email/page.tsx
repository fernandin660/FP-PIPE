"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import MolduraCrm from "../../../../components/crm/MolduraCrm";
import { Aviso } from "../../../../components/crm/ui";
import {
  Cadeado,
  ComporEmail,
  LeitorEmail,
  dataCompleta,
  dataEmail,
  nomeEmpresa,
  rascunhoResposta,
  type EmailItem,
  type Rascunho,
} from "../../../../components/email/comum";

type Resposta = {
  mensagens: EmailItem[];
  conexao: { provedor: string; email: string } | null;
  sync: { ultima_sync: string | null; ultimo_erro: string | null } | null;
};

const PASTAS = [
  { chave: "entrada", rotulo: "Caixa de entrada" },
  { chave: "enviados", rotulo: "Enviados" },
] as const;

function Icone({ tipo }: { tipo: "entrada" | "enviados" | "atualizar" | "busca" | "clipe" }) {
  const d = {
    entrada: "M2 9h3l1 2h4l1-2h3M2 9l2-6h8l2 6v4H2V9Z",
    enviados: "M2 8 14 2l-3 12-3-5-6-1Z",
    atualizar: "M13 8a5 5 0 1 1-1.5-3.5M13 2v3h-3",
    busca: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10Zm3.5-1.5L14 14",
    clipe: "M10 4 5.5 8.5a1.5 1.5 0 0 0 2 2L12 6a3 3 0 0 0-4-4L3.5 6.5a4.5 4.5 0 0 0 6.4 6.4L13 10",
  }[tipo];
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default function CaixaEmail() {
  const [pasta, setPasta] = useState<"entrada" | "enviados">("entrada");
  const [busca, setBusca] = useState("");
  const [buscaAtiva, setBuscaAtiva] = useState("");
  const [dados, setDados] = useState<Resposta | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);
  const [erro, setErro] = useState("");
  const [aberta, setAberta] = useState<EmailItem | null>(null);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const q = new URLSearchParams({ pasta, limite: "100" });
      if (buscaAtiva) q.set("q", buscaAtiva);
      const r = await fetch(`/api/email/mensagens?${q}`);
      const d = await r.json().catch(() => null);
      if (!r.ok) setErro(d?.erro ?? "Falha ao carregar.");
      else {
        setErro("");
        setDados(d);
      }
    } finally {
      setCarregando(false);
    }
  }, [pasta, buscaAtiva]);

  const sincronizar = useCallback(async () => {
    setSincronizando(true);
    try {
      const r = await fetch("/api/email/sincronizar", { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok && d.erro) setErro(d.erro);
      await carregar();
    } finally {
      setSincronizando(false);
    }
  }, [carregar]);

  useEffect(() => {
    queueMicrotask(() => void carregar());
  }, [carregar]);

  // Ao abrir a tela, busca e-mails novos (no máx. 1x a cada 20 s no servidor).
  useEffect(() => {
    queueMicrotask(() => void sincronizar());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conexao = dados?.conexao ?? null;
  const mensagens = dados?.mensagens ?? [];
  const naoLidas = pasta === "entrada" ? mensagens.filter((m) => !m.lido).length : 0;

  function abrir(m: EmailItem) {
    setAberta(m);
    if (!m.lido) setDados((d) => (d ? { ...d, mensagens: d.mensagens.map((x) => (x.id === m.id ? { ...x, lido: true } : x)) } : d));
  }

  return (
    <MolduraCrm titulo="E-mail" largura="max-w-[1400px]">
      {!carregando && !conexao && (
        <div className="mb-6 rounded-2xl border border-pipe-border bg-white p-6">
          <p className="text-pipe-ink">Conecte sua caixa de e-mail para ver e enviar e-mails pelo CRM.</p>
          <Link href="/disparos" className="mt-3 inline-block text-sm text-pipe-blue underline">
            Conectar em Disparos
          </Link>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Pastas */}
        <aside className="space-y-1">
          <button
            onClick={() => setRascunho({ para: "", assunto: "", corpo: "" })}
            disabled={!conexao}
            className="mb-3 w-full rounded-lg bg-pipe-lime px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
          >
            + Novo e-mail
          </button>
          {PASTAS.map((p) => (
            <button
              key={p.chave}
              onClick={() => {
                setPasta(p.chave);
                setAberta(null);
              }}
              aria-current={pasta === p.chave ? "page" : undefined}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition ${
                pasta === p.chave ? "bg-[#eef1fe] font-medium text-[#1b2c8f]" : "text-pipe-ink-soft hover:bg-white"
              }`}
            >
              <Icone tipo={p.chave} />
              <span className="flex-1">{p.rotulo}</span>
              {p.chave === "entrada" && naoLidas > 0 && pasta === "entrada" && (
                <span className="rounded-full bg-pipe-blue px-2 py-0.5 text-[11px] font-semibold text-white">{naoLidas}</span>
              )}
            </button>
          ))}
          {conexao && (
            <p className="px-3 pt-4 text-[11px] leading-relaxed text-pipe-muted">
              Conectado: <span className="break-all text-pipe-ink-soft">{conexao.email}</span>
              {dados?.sync?.ultima_sync && (
                <>
                  <br />
                  Atualizado {dataEmail(dados.sync.ultima_sync)}
                </>
              )}
            </p>
          )}
        </aside>

        {/* Lista + leitura */}
        <section className="min-w-0 rounded-2xl border border-pipe-border bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-pipe-border px-4 py-3">
            <button
              onClick={() => void sincronizar()}
              disabled={sincronizando || !conexao}
              className="inline-flex items-center gap-1.5 rounded-lg border border-pipe-border px-3 py-1.5 text-sm text-pipe-ink-soft hover:text-pipe-ink disabled:opacity-50"
              title="Buscar e-mails novos"
            >
              <span className={sincronizando ? "animate-spin" : ""}>
                <Icone tipo="atualizar" />
              </span>
              {mensagens.length} conversas
            </button>
            <form
              className="ml-auto flex items-center gap-2 rounded-lg border border-pipe-border px-3 py-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                setBuscaAtiva(busca.trim());
              }}
            >
              <Icone tipo="busca" />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar e-mails"
                className="w-48 bg-transparent text-sm outline-none placeholder:text-pipe-muted"
              />
            </form>
          </div>

          {erro && (
            <div className="px-4 pt-3">
              <Aviso>{erro}</Aviso>
            </div>
          )}

          {aberta ? (
            <article className="p-5">
              <button onClick={() => setAberta(null)} className="mb-4 text-sm text-pipe-muted hover:text-pipe-ink">
                ← Voltar para {pasta === "entrada" ? "a caixa de entrada" : "enviados"}
              </button>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="text-xl font-medium tracking-[-0.02em] text-pipe-ink">{aberta.assunto || "(sem assunto)"}</h2>
                <div className="flex items-center gap-2">
                  <Cadeado visibilidade={aberta.visibilidade} />
                  <button
                    onClick={() => setRascunho(rascunhoResposta(aberta, conexao?.email ?? null))}
                    className="rounded-full border border-pipe-border px-4 py-1.5 text-sm text-pipe-ink hover:border-pipe-ink/30"
                  >
                    ↩ Responder
                  </button>
                </div>
              </div>
              <p className="mt-2 text-sm text-pipe-muted">
                <span className="text-pipe-ink">{aberta.de_nome ? `${aberta.de_nome} <${aberta.de_email}>` : aberta.de_email}</span>
                {" → "}
                {aberta.para.join(", ")}
                {aberta.cc.length > 0 && ` · cc ${aberta.cc.join(", ")}`}
              </p>
              <p className="mt-1 text-xs text-pipe-muted">{dataCompleta(aberta.data_envio)}</p>
              {aberta.empresa && (
                <p className="mt-3 text-sm">
                  Vinculado a{" "}
                  <Link href={`/crm/organizacoes/${aberta.empresa.id}`} className="text-pipe-blue underline">
                    {nomeEmpresa(aberta.empresa)}
                  </Link>
                </p>
              )}
              <div className="mt-5">
                <LeitorEmail key={aberta.id} id={aberta.id} />
              </div>
            </article>
          ) : carregando && !dados ? (
            <p className="px-4 py-10 text-center text-sm text-pipe-muted">Carregando…</p>
          ) : mensagens.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-pipe-muted">
              {buscaAtiva ? "Nenhum e-mail encontrado." : sincronizando ? "Buscando seus e-mails…" : "Nenhum e-mail aqui ainda."}
            </p>
          ) : (
            <ul className="divide-y divide-pipe-border">
              {mensagens.map((m) => {
                const quem =
                  pasta === "enviados"
                    ? `Para: ${m.para[0] ?? ""}${m.para.length > 1 ? ` +${m.para.length - 1}` : ""}`
                    : m.de_nome || m.de_email || "(desconhecido)";
                const empresa = nomeEmpresa(m.empresa);
                return (
                  <li key={m.id}>
                    <button
                      onClick={() => abrir(m)}
                      className="grid w-full grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 text-left hover:bg-pipe-bg sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)_minmax(0,170px)_auto_64px]"
                    >
                      <span className={`truncate text-sm ${m.lido ? "text-pipe-ink-soft" : "font-semibold text-pipe-ink"}`}>{quem}</span>
                      <span className="truncate text-sm">
                        <span className={m.lido ? "text-pipe-ink" : "font-semibold text-pipe-ink"}>{m.assunto || "(sem assunto)"}</span>
                        <span className="text-pipe-muted"> {m.resumo}</span>
                      </span>
                      <span className="hidden truncate text-xs text-pipe-muted sm:block">
                        {empresa && (
                          <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full border border-pipe-border px-2 py-0.5">
                            {empresa}
                          </span>
                        )}
                      </span>
                      <span className="hidden items-center gap-2 sm:flex">
                        {m.tem_anexo && (
                          <span className="text-pipe-muted" title="Tem anexo">
                            <Icone tipo="clipe" />
                          </span>
                        )}
                        <Cadeado visibilidade={m.visibilidade} />
                      </span>
                      <span className="text-right text-xs text-pipe-muted">{dataEmail(m.data_envio)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {rascunho && (
        <ComporEmail
          key={JSON.stringify(rascunho)}
          rascunho={rascunho}
          remetente={conexao?.email ?? null}
          aoFechar={() => setRascunho(null)}
          aoEnviar={() => {
            if (pasta === "enviados") void carregar();
          }}
        />
      )}
    </MolduraCrm>
  );
}
