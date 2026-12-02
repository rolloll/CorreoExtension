import { REPLY_TO_MINE, listIncomingToAddresses, listRepliesToMyMail, type IncomingMail } from "./gmail/api";

// Telegram alerts for new mail (archived by a label rule or not) addressed to chosen accounts. Runs in the
// background worker on the existing 1-minute alarm; only the subject (and
// sender) leave Gmail, never the body.
export interface TelegramConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  addresses: string[];
  includeCc: boolean;
  // Senders that never trigger an alert: full addresses, or "@domain.com" for a whole domain.
  blockedSenders: string[];
  // Senders that always trigger an alert, even when the mail is not addressed to a watched account.
  alwaysSenders: string[];
  // A reply to mail I sent triggers an alert whatever address it was sent to (e.g. the shared
  // account I sent from). Missing = on.
  repliesToMine: boolean;
}

interface TelegramState {
  lastSec: number;
  notified: string[];
  // Ids already looked at for "reply to my mail" that were not alerts, so they are not looked at again.
  checked?: string[];
}

const CONFIG_KEY = "correo_telegram";
const STATE_KEY = "correo_telegram_state";
const NOTIFIED_CAP = 300;
const CHECKED_CAP = 500;
const MAX_LOOKBACK_SEC = 24 * 3600;
const MAX_INDIVIDUAL = 10;

export const DEFAULT_TELEGRAM: TelegramConfig = {
  enabled: false,
  botToken: "",
  chatId: "",
  addresses: [],
  includeCc: false,
  blockedSenders: [],
  alwaysSenders: [],
  repliesToMine: true,
};

export async function loadTelegramConfig(): Promise<TelegramConfig> {
  const s = await chrome.storage.local.get(CONFIG_KEY);
  return { ...DEFAULT_TELEGRAM, ...(s[CONFIG_KEY] as Partial<TelegramConfig> | undefined) };
}

export async function saveTelegramConfig(cfg: TelegramConfig): Promise<void> {
  await chrome.storage.local.set({ [CONFIG_KEY]: cfg });
  // A fresh start shouldn't replay mail that arrived while alerts were off.
  if (!cfg.enabled) await chrome.storage.local.remove(STATE_KEY);
}

export async function sendTelegram(cfg: Pick<TelegramConfig, "botToken" | "chatId">, text: string): Promise<void> {
  const resp = await fetch(`https://api.telegram.org/bot${cfg.botToken.trim()}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: cfg.chatId.trim(), text: text.slice(0, 4000), disable_web_page_preview: true }),
  });
  const data = (await resp.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
  if (!resp.ok || !data?.ok) throw new Error(data?.description || `텔레그램 오류 (${resp.status})`);
}

// Finds the chat that last messaged the bot (the user sends it any message
// first), so they don't have to dig the id out of the API by hand.
export async function findChatId(botToken: string): Promise<string | null> {
  const resp = await fetch(`https://api.telegram.org/bot${botToken.trim()}/getUpdates`);
  const data = (await resp.json().catch(() => null)) as {
    ok?: boolean;
    description?: string;
    result?: { message?: { chat?: { id?: number } }; channel_post?: { chat?: { id?: number } } }[];
  } | null;
  if (!resp.ok || !data?.ok) throw new Error(data?.description || `텔레그램 오류 (${resp.status})`);
  for (const u of [...(data.result ?? [])].reverse()) {
    const id = u.message?.chat?.id ?? u.channel_post?.chat?.id;
    if (id !== undefined) return String(id);
  }
  return null;
}

export interface BotInfo {
  username: string;
  name: string;
}

// Validates a pasted token and tells us the bot's @username (so the guide can
// link straight to it).
export async function getBotInfo(botToken: string): Promise<BotInfo> {
  const resp = await fetch(`https://api.telegram.org/bot${botToken.trim()}/getMe`);
  const data = (await resp.json().catch(() => null)) as {
    ok?: boolean;
    description?: string;
    result?: { username?: string; first_name?: string };
  } | null;
  if (!resp.ok || !data?.ok || !data.result?.username) {
    throw new Error(
      resp.status === 401 || resp.status === 404 ? "토큰이 올바르지 않습니다." : data?.description || `텔레그램 오류 (${resp.status})`,
    );
  }
  return { username: data.result.username, name: data.result.first_name ?? data.result.username };
}

function formatMail(m: IncomingMail): string {
  const reply = m.matched === REPLY_TO_MINE;
  return `${reply ? "↩" : "📧"} ${m.subject.slice(0, 500)}\n보낸 사람: ${m.from.slice(0, 200)}\n${reply ? "내가 보낸 메일의 회신" : `받는 주소: ${m.matched}`}`;
}

let inFlight = false;

export async function checkTelegram(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    const cfg = await loadTelegramConfig();
    const replies = cfg.repliesToMine !== false;
    if (!cfg.enabled || !cfg.botToken.trim() || !cfg.chatId.trim() || (cfg.addresses.length === 0 && (cfg.alwaysSenders ?? []).length === 0 && !replies)) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const stored = (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] as TelegramState | undefined;
    if (!stored) {
      // First run: start from now instead of sending the existing backlog.
      await chrome.storage.local.set({ [STATE_KEY]: { lastSec: nowSec, notified: [] } satisfies TelegramState });
      return;
    }
    const afterSec = Math.max(stored.lastSec - 60, nowSec - MAX_LOOKBACK_SEC);
    const watched = await listIncomingToAddresses(cfg.addresses, afterSec, cfg.includeCc, new Set(stored.notified), cfg.blockedSenders ?? [], cfg.alwaysSenders ?? []);

    // Replies to mail I sent, addressed to anyone (looked at only for mail the watch rules did not already catch).
    let mails = watched;
    let examined: string[] = [];
    let incomplete = false;
    if (replies) {
      const skip = new Set([...stored.notified, ...(stored.checked ?? []), ...watched.map((m) => m.id)]);
      const r = await listRepliesToMyMail(afterSec, skip, cfg.blockedSenders ?? []);
      examined = r.examined;
      incomplete = r.incomplete;
      mails = [...watched, ...r.mails].sort((a, b) => a.timeMs - b.timeMs);
    }

    const notified = [...stored.notified];
    let advanced = true;
    try {
      for (const m of mails.slice(0, MAX_INDIVIDUAL)) {
        await sendTelegram(cfg, formatMail(m));
        notified.push(m.id);
      }
      if (mails.length > MAX_INDIVIDUAL) {
        const rest = mails.slice(MAX_INDIVIDUAL);
        await sendTelegram(cfg, `📧 그 외 새 메일 ${rest.length}건\n` + rest.map((m) => `· ${m.subject.slice(0, 80)}`).join("\n"));
        for (const m of rest) notified.push(m.id);
      }
    } catch {
      // Keep lastSec where it was so unsent mail is retried on the next tick.
      advanced = false;
    }
    await chrome.storage.local.set({
      [STATE_KEY]: {
        // Not advanced while some new mail is still waiting to be looked at (incomplete).
        lastSec: advanced && !incomplete ? nowSec : stored.lastSec,
        notified: notified.slice(-NOTIFIED_CAP),
        checked: [...(stored.checked ?? []), ...examined].slice(-CHECKED_CAP),
      } satisfies TelegramState,
    });
  } catch {
    // Not signed in to Gmail yet or a transient network error: try again next minute.
  } finally {
    inFlight = false;
  }
}
