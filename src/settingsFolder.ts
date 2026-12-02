import { callHelper } from "./helper";
import { BACKUP_KEYS, applySettingsText, buildSettingsText } from "./settingsBackup";

// The personal-settings FOLDER: <install folder>\my-settings\
//   correo-settings.json        the current settings, kept in step with the browser
//   backups\correo-settings-*   rolling snapshots (newest 20)
//
// An extension cannot write into its own folder, so the local helper does the
// file work (src/helper.ts). The helper picks the folder: nothing here supplies a
// path. Updates keep the folder (the updater skips it).
//
// How the program uses it:
//   - every change to a setting is mirrored to the file (after a short pause);
//   - when a browser session starts, any setting the browser has NO value for is
//     filled in from the file, so removing and re-adding the extension, a new
//     profile, or copying the folder to another PC restores everything;
//   - "폴더에서 불러오기" applies the whole file on demand.
export interface FolderState {
  // Mirror changes to the folder, and fill gaps from it at the start of a session.
  auto: boolean;
  // Fingerprint of the content last written, so an unchanged setting set isn't rewritten.
  lastHash?: string;
  lastSavedAt?: number;
}

export interface FolderInfo {
  // The helper answered with the settings-folder commands.
  available: boolean;
  // A helper exists but is too old to know them (needs install.ps1 once more).
  outdated?: boolean;
  dir?: string;
  exists?: boolean;
  modified?: string;
  backups?: number;
  error?: string;
}

// Not in BACKUP_KEYS: this describes this PC's folder, not a personal preference to carry around.
const STATE_KEY = "correo_settings_folder";
const SEEDED_FLAG = "correo_settings_seeded";

export async function loadFolderState(): Promise<FolderState> {
  const s = (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] as Partial<FolderState> | undefined;
  return { auto: s?.auto !== false, lastHash: s?.lastHash, lastSavedAt: s?.lastSavedAt };
}

export async function saveFolderState(patch: Partial<FolderState>): Promise<FolderState> {
  const next = { ...(await loadFolderState()), ...patch };
  await chrome.storage.local.set({ [STATE_KEY]: next });
  return next;
}

// FNV-1a: enough to notice "nothing changed"; not a security measure.
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

export async function getFolderInfo(): Promise<FolderInfo> {
  const r = await callHelper<{ dir: string; exists: boolean; modified: string; backups: number }>({ type: "settingsInfo" });
  if (r.ok) return { available: true, dir: r.dir, exists: r.exists, modified: r.modified, backups: r.backups };
  // An older helper answers "unknown request": it exists but lacks these commands.
  const ping = await callHelper({ type: "ping" });
  return { available: false, outdated: ping.ok, error: r.error };
}

// Writes the current settings to the folder. force = also keep a snapshot now.
export async function saveToFolder(opts: { force?: boolean } = {}): Promise<{ ok: boolean; count: number; skipped?: boolean; error?: string }> {
  const { text, count, dataKey } = await buildSettingsText();
  const hash = fingerprint(dataKey);
  if (!opts.force && hash === (await loadFolderState()).lastHash) return { ok: true, count, skipped: true };
  const r = await callHelper({ type: "settingsWrite", text, snapshot: !!opts.force });
  if (!r.ok) return { ok: false, count, error: r.error };
  await saveFolderState({ lastHash: hash, lastSavedAt: Date.now() });
  return { ok: true, count };
}

// Applies the folder's file. onlyMissing = fill gaps only (what happens automatically).
export async function restoreFromFolder(opts: { onlyMissing?: boolean } = {}): Promise<{ ok: boolean; exists: boolean; restored: number; error?: string }> {
  const r = await callHelper<{ exists: boolean; text: string }>({ type: "settingsRead" });
  if (!r.ok) return { ok: false, exists: false, restored: 0, error: r.error };
  if (!r.exists || typeof r.text !== "string") return { ok: true, exists: false, restored: 0 };
  try {
    return { ok: true, exists: true, restored: await applySettingsText(r.text, opts) };
  } catch (e) {
    return { ok: false, exists: true, restored: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function openFolder(): Promise<{ ok: boolean; error?: string }> {
  return callHelper({ type: "settingsOpen" });
}

// Background worker: called after settings change (debounced by an alarm).
export async function mirrorIfChanged(): Promise<void> {
  if (!(await loadFolderState()).auto) return;
  await saveToFolder().catch(() => {});
}

// Background worker: once per browser session, fill in settings this browser
// has no value for from the folder's file. Quiet when there is no helper.
export async function seedFromFolderOncePerSession(): Promise<void> {
  try {
    const done = (await chrome.storage.session.get(SEEDED_FLAG))[SEEDED_FLAG];
    if (done) return;
    await chrome.storage.session.set({ [SEEDED_FLAG]: true });
  } catch {
    // No session storage: fall through (a repeat seed only fills gaps, so it is harmless).
  }
  if (!(await loadFolderState()).auto) return;
  await restoreFromFolder({ onlyMissing: true }).catch(() => {});
}

// For the worker's storage listener.
export function isBackedUpKey(changes: Record<string, unknown>): boolean {
  return BACKUP_KEYS.some((k) => k in changes);
}
