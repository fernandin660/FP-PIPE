import { NextResponse } from "next/server";
import { exigirAcesso } from "../../../../../lib/gate";
import { criarEstadoOAuth, origemApp } from "../../../../../lib/email-oauth";
import { ESCOPOS_ZOHO, SERVIDOR_CONTAS_PADRAO } from "../../../../../lib/zoho";

export async function GET(request: Request) {
  const gate = await exigirAcesso();
  if (gate.resposta) return gate.resposta;
  const clientId = (process.env.ZOHO_OAUTH_CLIENT_ID ?? "").trim();
  if (!clientId) return NextResponse.json({ erro: "Integração Zoho ainda não configurada." }, { status: 503 });
  const appUrl = origemApp(new URL(request.url).origin);
  // accounts.zoho.com encaminha para o centro de dados da conta (EU, IN…);
  // o callback informa qual foi em "accounts-server".
  const url = new URL(`${SERVIDOR_CONTAS_PADRAO}/oauth/v2/auth`);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", `${appUrl.replace(/\/$/, "")}/api/email/zoho/callback`);
  url.searchParams.set("scope", ESCOPOS_ZOHO);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", criarEstadoOAuth(gate.ctx!.usuarioId, gate.ctx!.orgId));
  return NextResponse.redirect(url);
}
