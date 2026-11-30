import type { ProviderConfig, ProviderId } from "./aiProviders";

// Unit prices (US$ per 1M tokens) found automatically, so nobody has to type
// them per model. The services' own APIs don't report prices, so this reads the
// public community price table the LiteLLM project maintains. It is a plain GET
// of a public file: nothing about the user, the key or the mail is sent.
// A price typed in the AI settings always wins over the automatic one.
const TABLE_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const CACHE_KEY = "correo_ai_price_cache";
const HIT_TTL_MS = 7 * 86_400_000;
const MISS_TTL_MS = 86_400_000;

export interface AutoPrice {
  priceIn: number; // US$ / 1M input tokens
  priceOut: number;
  source: string; // the table's name for the model it matched
}

interface CacheEntry {
  at: number;
  price: AutoPrice | null;
}
type Cache = Record<string, CacheEntry>;

interface TableRow {
  input_cost_per_token?: number;
  output_cost_per_token?: number;
  litellm_provider?: string;
}

const LITELLM_PROVIDER: Partial<Record<ProviderId, string>> = {
  anthropic: "anthropic",
  openai: "openai",
  gemini: "gemini",
};

let tablePromise: Promise<Record<string, TableRow>> | null = null;

function fetchTable(): Promise<Record<string, TableRow>> {
  tablePromise ??= fetch(TABLE_URL, { cache: "no-cache" })
    .then((r) => {
      if (!r.ok) throw new Error(`가격표를 불러오지 못했습니다 (${r.status})`);
      return r.json() as Promise<Record<string, TableRow>>;
    })
    .catch((e) => {
      tablePromise = null; // try again next time
      throw e;
    });
  return tablePromise;
}

// Names the table might use for this model, most specific first.
function candidates(providerId: ProviderId, rawModel: string): string[] {
  const model = rawModel.trim().replace(/^models\//, "");
  const undated = model.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");
  const out: string[] = [];
  for (const m of [model, undated]) {
    const prefix = LITELLM_PROVIDER[providerId];
    if (prefix) out.push(`${prefix}/${m}`);
    out.push(m);
  }
  return [...new Set(out)];
}

function priceFrom(row: TableRow, source: string): AutoPrice | null {
  const i = row.input_cost_per_token;
  const o = row.output_cost_per_token;
  if (typeof i !== "number" || typeof o !== "number") return null;
  return { priceIn: Number((i * 1_000_000).toPrecision(6)), priceOut: Number((o * 1_000_000).toPrecision(6)), source };
}

function lookup(table: Record<string, TableRow>, providerId: ProviderId, model: string): AutoPrice | null {
  const wanted = LITELLM_PROVIDER[providerId];
  for (const name of candidates(providerId, model)) {
    const row = table[name];
    if (row && (!wanted || !row.litellm_provider || row.litellm_provider.startsWith(wanted) || name.startsWith(`${wanted}/`))) {
      const p = priceFrom(row, name);
      if (p) return p;
    }
  }
  // Custom (OpenAI-compatible) services name models "vendor/model" or plain: match by the last part.
  if (providerId === "custom") {
    const bare = model.trim().split("/").pop() ?? "";
    const hit = Object.keys(table).find((k) => k === bare || k.endsWith(`/${bare}`));
    if (hit) return priceFrom(table[hit], hit);
  }
  return null;
}

async function loadCache(): Promise<Cache> {
  const s = await chrome.storage.local.get(CACHE_KEY);
  return (s[CACHE_KEY] as Cache | undefined) ?? {};
}

// null = no price found for this model. Throws only when the table can't be
// fetched and nothing is cached. `force` skips the cache (the "다시 검색" button).
export async function findAutoPrice(providerId: ProviderId, model: string, force = false): Promise<AutoPrice | null> {
  const name = model.trim();
  if (!name) return null;
  const key = `${providerId}:${name}`;
  const cache = await loadCache();
  const hit = cache[key];
  if (!force && hit && Date.now() - hit.at < (hit.price ? HIT_TTL_MS : MISS_TTL_MS)) return hit.price;
  try {
    const price = lookup(await fetchTable(), providerId, name);
    cache[key] = { at: Date.now(), price };
    await chrome.storage.local.set({ [CACHE_KEY]: cache }).catch(() => {});
    return price;
  } catch (e) {
    if (hit) return hit.price; // stale beats nothing
    throw e;
  }
}

// The provider config with its prices filled in: the typed price if both are
// set, else the automatic one (silently none if it can't be found).
export async function withAutoPrice(providerId: ProviderId, cfg: ProviderConfig): Promise<ProviderConfig> {
  if (cfg.priceIn !== undefined && cfg.priceOut !== undefined) return cfg;
  const auto = await findAutoPrice(providerId, cfg.model).catch(() => null);
  if (!auto) return cfg;
  return { ...cfg, priceIn: cfg.priceIn ?? auto.priceIn, priceOut: cfg.priceOut ?? auto.priceOut };
}
