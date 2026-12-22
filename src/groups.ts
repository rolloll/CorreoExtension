import type { DayMessage } from "./gmail/api";

// Local-only grouping for the date-range view (not Gmail labels): a message
// belongs to the first group, in order, with a keyword found in its subject
// or in any sender/recipient name or address; otherwise to the fallback group.
export interface MailGroup {
  name: string;
  keywords: string[];
}

// Name of the group for mail that matches no keyword. Only the initial value is
// built in; it is editable (and stored) like any other group name.
export const DEFAULT_OTHER_GROUP = "기타";
const OTHER_KEY = "correo_other_group";

const GROUPS_KEY = "correo_groups";

// No categories are built in: each user decides which ones to use (기간 탭 →
// 그룹 설정). An empty list means "no grouping".
export const DEFAULT_GROUPS: MailGroup[] = [];

export async function loadGroups(): Promise<MailGroup[]> {
  const s = await chrome.storage.local.get(GROUPS_KEY);
  return (s[GROUPS_KEY] as MailGroup[] | undefined) ?? DEFAULT_GROUPS;
}

// Whether the user has ever made a choice (even "none"): until then the date-range
// view offers to set categories up. An explicit empty list counts as a choice.
export async function isGroupsConfigured(): Promise<boolean> {
  const s = await chrome.storage.local.get(GROUPS_KEY);
  return Array.isArray(s[GROUPS_KEY]);
}

export async function saveGroups(groups: MailGroup[]): Promise<void> {
  await chrome.storage.local.set({ [GROUPS_KEY]: groups });
}

export async function loadOtherGroup(): Promise<string> {
  const s = await chrome.storage.local.get(OTHER_KEY);
  const v = s[OTHER_KEY];
  return typeof v === "string" && v.trim() ? v : DEFAULT_OTHER_GROUP;
}

export async function saveOtherGroup(name: string): Promise<void> {
  await chrome.storage.local.set({ [OTHER_KEY]: name });
}

// Hierarchy: a group name may be a path like "웹툰/태국/레진TH" (대분류/중분류/
// 소분류, like nested Gmail labels). Parents need no group of their own — they
// exist wherever a child path does — and selecting a parent includes all of
// its descendants.
export const GROUP_SEP = "/";

export function groupPath(name: string): string[] {
  return name.split(GROUP_SEP).map((s) => s.trim()).filter(Boolean);
}

// Is `path` the group `filter` itself or somewhere below it?
export function inGroup(path: string, filter: string): boolean {
  return path === filter || path.startsWith(filter + GROUP_SEP);
}

// Groups the user assigned by hand to a whole conversation (threadId -> group
// name). They win over the keyword rules.
const THREAD_GROUPS_KEY = "correo_thread_groups";

export async function loadThreadGroups(): Promise<Record<string, string>> {
  const s = await chrome.storage.local.get(THREAD_GROUPS_KEY);
  return (s[THREAD_GROUPS_KEY] as Record<string, string> | undefined) ?? {};
}

export async function saveThreadGroups(map: Record<string, string>): Promise<void> {
  await chrome.storage.local.set({ [THREAD_GROUPS_KEY]: map });
}

export function groupOf(
  m: DayMessage,
  groups: MailGroup[],
  otherName: string = DEFAULT_OTHER_GROUP,
  manual: Record<string, string> = {},
): string {
  // A manual choice only counts while that group still exists.
  const picked = manual[m.threadId];
  if (picked && (picked === otherName || groups.some((g) => g.name === picked))) return picked;
  const haystack = [m.subject, ...[...m.fromAddrs, ...m.toAddrs, ...m.ccAddrs].flatMap((a) => [a.addr, a.name ?? ""])]
    .join("\n")
    .toLowerCase();
  // The first matching group wins, except that a deeper (sub-)group beats its
  // parent wherever it sits in the list.
  let best: MailGroup | null = null;
  let bestDepth = 0;
  for (const g of groups) {
    if (!g.keywords.some((k) => k && haystack.includes(k.toLowerCase()))) continue;
    const depth = groupPath(g.name).length;
    if (depth > bestDepth) {
      best = g;
      bestDepth = depth;
    }
  }
  return best ? best.name : otherName;
}
