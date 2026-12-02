import { gmailThreadUrl } from "./gmailLinks";

// How "Gmail에서 열기" shows a conversation: in a small popup window (default) or in a new tab.
export type OpenMode = "popup" | "tab";

const OPEN_MODE_KEY = "correo_open_mode";

export async function loadOpenMode(): Promise<OpenMode> {
  const s = await chrome.storage.local.get(OPEN_MODE_KEY);
  return s[OPEN_MODE_KEY] === "tab" ? "tab" : "popup";
}

export async function saveOpenMode(mode: OpenMode): Promise<void> {
  await chrome.storage.local.set({ [OPEN_MODE_KEY]: mode });
}

export async function openThreadInGmail(threadId: string): Promise<void> {
  const url = await gmailThreadUrl(threadId);
  const mode = await loadOpenMode().catch(() => "popup" as OpenMode);
  if (mode === "popup") {
    try {
      await chrome.windows.create({ url, type: "popup", width: 1100, height: 820 });
      return;
    } catch {
      // No window API here (or it refused): fall back to a tab so the mail still opens.
    }
  }
  await chrome.tabs.create({ url });
}
