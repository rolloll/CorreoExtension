// Which Gmail label each built-in action uses. None of it is baked into the
// code: the user picks (or creates) the label in 설정 → 라벨 지정. The Gmail
// label ID is remembered, so renaming a label or the "라벨 정리" reordering
// (which prefixes names with 01_, 02_ ...) never breaks the link; the name is
// only the fallback for when no ID is stored yet.
export type LabelRole = "resolved" | "ccOnly" | "sent";

export interface RoleLabel {
  name: string;
  id?: string;
  // Only meaningful for "sent": the feature is turned off.
  off?: boolean;
}

export type LabelConfig = Record<LabelRole, RoleLabel>;

export const LABEL_CONFIG_KEY = "correo_label_config";

// Same values the code used to have hard-coded, so nothing changes until the
// user picks something else.
export const DEFAULT_LABEL_CONFIG: LabelConfig = {
  resolved: { name: "Correo/처리됨" },
  ccOnly: { name: "Correo/참조 메일" },
  sent: { name: "" },
};

export const ROLE_INFO: Record<LabelRole, { title: string; desc: string }> = {
  resolved: {
    title: "종결 처리",
    desc: "Gmail 목록의 '종결 처리'와 Correo의 '종결' 버튼이 붙이는 라벨입니다. 이 라벨이 붙은 대화는 '답장 차례' 목록에서 빠집니다.",
  },
  ccOnly: {
    title: "참조 메일 자동 분류",
    desc: "'참조 메일 자동 분류'를 켤 때 만드는 필터가 붙이는 라벨입니다. 이미 만들어진 필터는 그때의 라벨을 계속 붙입니다.",
  },
  sent: {
    title: "내가 보낸 메일",
    desc: "내가 직접 보낸 대화(그룹으로 온 메일 제외)에 자동으로 붙이는 라벨입니다. 지정한 라벨이 Gmail에 없으면 아무것도 하지 않고, 자동으로 만들지 않습니다.",
  },
};

export async function loadLabelConfig(): Promise<LabelConfig> {
  const stored = (await chrome.storage.local.get(LABEL_CONFIG_KEY))[LABEL_CONFIG_KEY] as Partial<LabelConfig> | undefined;
  const cfg: LabelConfig = {
    resolved: { ...DEFAULT_LABEL_CONFIG.resolved, ...stored?.resolved },
    ccOnly: { ...DEFAULT_LABEL_CONFIG.ccOnly, ...stored?.ccOnly },
    sent: { ...DEFAULT_LABEL_CONFIG.sent, ...stored?.sent },
  };
  if (!stored?.sent) {
    // First run after this setting was introduced: carry over the label the old
    // build had remembered (its ID), so the feature keeps working until the user
    // changes it. A profile that never had one starts with the feature off.
    const legacyId = (await chrome.storage.local.get("correo_sent_label_id"))["correo_sent_label_id"] as string | undefined;
    if (legacyId) {
      cfg.sent = { name: "", id: legacyId };
      await chrome.storage.local.set({ [LABEL_CONFIG_KEY]: cfg });
    }
  }
  return cfg;
}

// Re-reads before writing so two callers updating different roles at the same
// time can't overwrite each other.
export async function updateRoleLabel(role: LabelRole, entry: RoleLabel): Promise<LabelConfig> {
  const cfg = await loadLabelConfig();
  const next = { ...cfg, [role]: entry };
  await chrome.storage.local.set({ [LABEL_CONFIG_KEY]: next });
  return next;
}
