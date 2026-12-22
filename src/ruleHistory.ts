// Rules that left no Gmail filter behind ("이미 받은 메일" only, or the
// sole-recipient check) exist nowhere in Gmail, so 규칙 목록 keeps them here.

export interface PastRule {
  who: "from" | "to";
  address: string;
  labelId: string;
  solo: boolean;
}

const KEY = "correo_rule_history";

export async function loadPastRules(): Promise<PastRule[]> {
  const s = await chrome.storage.local.get(KEY);
  return (s[KEY] as PastRule[] | undefined) ?? [];
}

export async function addPastRule(rule: PastRule): Promise<void> {
  const rest = (await loadPastRules()).filter(
    (r) => !(r.who === rule.who && r.labelId === rule.labelId && r.address.toLowerCase() === rule.address.toLowerCase()),
  );
  await chrome.storage.local.set({ [KEY]: [...rest, rule] });
}

export async function removePastRule(rule: Omit<PastRule, "solo">): Promise<void> {
  const rest = (await loadPastRules()).filter(
    (r) => !(r.who === rule.who && r.labelId === rule.labelId && r.address.toLowerCase() === rule.address.toLowerCase()),
  );
  await chrome.storage.local.set({ [KEY]: rest });
}
