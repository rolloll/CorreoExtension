// Backup / restore of the user's settings as one JSON file, for when Chrome
// wipes extension storage (removing and re-adding the extension, e.g. after
// loading a new folder). Only configuration is included, never the caches.
//
// The same text is what the settings folder keeps (see settingsFolder.ts), so a
// file exported here and the folder's correo-settings.json are interchangeable.
export const BACKUP_KEYS = [
  "correo_tracker", // read-tracking server address + token
  "correo_tracked", // pixels minted for sent mail (links opens to mails)
  "correo_telegram", // bot token, chat id, watched addresses
  "correo_ai_config", // AI service keys and models
  "correo_groups", // user-defined groups + keywords
  "correo_other_group", // name of the fallback group
  "correo_summary_prompt", // edited AI summary prompt
  "correo_aliases", // my addresses
  "correo_prefs", // 답장 screen filters
  "correo_panel_width",
  "correo_label_config", // which Gmail label each built-in action uses
  "correo_generic_prefixes", // words that make an address a 공용 주소
  "correo_app_config", // 고급 설정 numbers
  "correo_open_mode", // open Gmail in a popup or a tab
  "correo_ai_krw_rate", // USD to KRW rate for AI cost estimates
];

export const SETTINGS_FORMAT = "correo-settings-v1";

interface BackupFile {
  format: string;
  exportedAt: string;
  version: string;
  data: Record<string, unknown>;
}

// The current settings as backup-file text. `dataKey` identifies the content
// alone (no timestamp), so callers can tell whether anything changed.
export async function buildSettingsText(): Promise<{ text: string; count: number; dataKey: string }> {
  const stored = await chrome.storage.local.get(BACKUP_KEYS);
  const file: BackupFile = {
    format: SETTINGS_FORMAT,
    exportedAt: new Date().toISOString(),
    version: chrome.runtime.getManifest().version,
    data: stored,
  };
  return { text: JSON.stringify(file, null, 2), count: Object.keys(stored).length, dataKey: JSON.stringify(stored) };
}

// Parses and validates backup text; throws a readable error for anything that
// isn't a Correo settings file. Unknown keys in the file are ignored.
export function parseSettingsText(text: string): Record<string, unknown> {
  let parsed: Partial<BackupFile>;
  try {
    parsed = JSON.parse(text) as Partial<BackupFile>;
  } catch {
    throw new Error("JSON 파일이 아닙니다.");
  }
  if (parsed.format !== SETTINGS_FORMAT || typeof parsed.data !== "object" || parsed.data === null) {
    throw new Error("Correo 설정 백업 파일이 아닙니다.");
  }
  const data: Record<string, unknown> = {};
  for (const key of BACKUP_KEYS) if (key in parsed.data) data[key] = (parsed.data as Record<string, unknown>)[key];
  return data;
}

// Writes the settings in `text` into storage and returns how many were written.
// With onlyMissing, a setting that already has a value is left alone (used to
// fill gaps from the settings folder without overriding what the user set).
export async function applySettingsText(text: string, opts: { onlyMissing?: boolean } = {}): Promise<number> {
  const data = parseSettingsText(text);
  let toSet = data;
  if (opts.onlyMissing) {
    const present = await chrome.storage.local.get(Object.keys(data));
    toSet = Object.fromEntries(Object.entries(data).filter(([k]) => !(k in present)));
  }
  if (Object.keys(toSet).length > 0) await chrome.storage.local.set(toSet);
  return Object.keys(toSet).length;
}

export async function exportSettings(): Promise<number> {
  const { text, count } = await buildSettingsText();
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const day = new Date().toISOString().slice(0, 10);
  void chrome.downloads.download({ url, filename: `correo-settings-${day}.json`, saveAs: true }).finally(() => {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  return count;
}

// Returns how many settings were restored.
export function importSettings(text: string): Promise<number> {
  return applySettingsText(text);
}
