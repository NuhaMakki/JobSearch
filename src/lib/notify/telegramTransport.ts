/**
 * Talks to the Telegram Bot API.
 *
 * Thin on purpose — its real job is to turn the two network failures that
 * actually happen into messages that say what to do about them, instead of
 * Node's uninformative "fetch failed":
 *
 *   ENOTFOUND              the DNS resolver won't return an address for
 *                          api.telegram.org (some ISPs block it)
 *   SELF_SIGNED_CERT_IN_CHAIN
 *                          something is intercepting TLS with its own root
 *                          certificate — usually antivirus HTTPS scanning, which
 *                          Windows trusts but Node does not
 *
 * Neither happens on Vercel, so this only ever bites during local development.
 */

const HOST = "api.telegram.org";

export type ApiResult = { status: number; body: string };

export class TelegramUnreachable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TelegramUnreachable";
  }
}

function explain(err: unknown): TelegramUnreachable | null {
  const code = (err as { cause?: { code?: string } })?.cause?.code;

  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return new TelegramUnreachable(
      `Cannot resolve ${HOST} — your DNS resolver is blocking it. ` +
        "Switch your DNS to 1.1.1.1 / 8.8.8.8, or use a VPN. " +
        "(This does not affect the deployed app: Vercel resolves it fine.)",
    );
  }

  if (code === "SELF_SIGNED_CERT_IN_CHAIN" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") {
    return new TelegramUnreachable(
      "TLS to Telegram is being intercepted by a local root certificate (antivirus " +
        "HTTPS scanning). Windows trusts it but Node does not. Either turn off " +
        "encrypted-connection scanning, or point NODE_EXTRA_CA_CERTS at that root " +
        "certificate. (This does not affect the deployed app.)",
    );
  }

  return null;
}

/** Call a Bot API method, e.g. callTelegram("sendMessage", { chat_id, text }). */
export async function callTelegram(method: string, payload: unknown): Promise<ApiResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");

  try {
    const res = await fetch(`https://${HOST}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
      signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, body: await res.text() };
  } catch (err) {
    throw explain(err) ?? err;
  }
}
