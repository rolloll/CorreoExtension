// "공용 주소" (generic/role mailbox): an address whose local part is one of these
// words (or starts with one followed by . - _), e.g. noreply@, info.kr@. The
// list is editable in 설정; this is only the starting point.
export const GENERIC_PREFIXES_KEY = "correo_generic_prefixes";

export const DEFAULT_GENERIC_PREFIXES: string[] = [
  "info", "sales", "support", "admin", "contact", "no-reply", "noreply",
  "help", "team", "office", "service", "hr", "marketing", "billing",
  "orders", "order", "notice", "notification", "notifications", "newsletter",
  "webmaster", "postmaster", "enquiry", "enquiries", "inquiry", "inquiries",
  "cs", "care", "general", "mail", "hello", "press", "media", "pr",
];

export async function loadGenericPrefixes(): Promise<string[]> {
  const s = await chrome.storage.local.get(GENERIC_PREFIXES_KEY);
  const saved = s[GENERIC_PREFIXES_KEY];
  return Array.isArray(saved) ? (saved as string[]).map((p) => String(p).trim().toLowerCase()).filter(Boolean) : DEFAULT_GENERIC_PREFIXES;
}

// The list in effect, readable synchronously by the sync code. It is loaded at
// start-up and follows every change made in 설정, in any extension page or the
// background worker.
let current: string[] = DEFAULT_GENERIC_PREFIXES;

export function getGenericPrefixes(): string[] {
  return current;
}

export async function refreshGenericPrefixes(): Promise<string[]> {
  current = await loadGenericPrefixes();
  return current;
}

if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[GENERIC_PREFIXES_KEY]) void refreshGenericPrefixes();
  });
  void refreshGenericPrefixes().catch(() => {});
}

export async function saveGenericPrefixes(list: string[]): Promise<void> {
  await chrome.storage.local.set({ [GENERIC_PREFIXES_KEY]: list });
}

export function isGenericLocalPart(addr: string, prefixes: string[]): boolean {
  const local = (addr.split("@")[0] || "").toLowerCase();
  return prefixes.some((p) => local === p || local.startsWith(`${p}.`) || local.startsWith(`${p}-`) || local.startsWith(`${p}_`));
}
