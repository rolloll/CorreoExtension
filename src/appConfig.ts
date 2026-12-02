// Numeric tuning values that used to be constants in the code. They live in one
// place so 설정 → 고급 설정 can show and change all of them; every value has a
// default (the number the code used before) and a safe range.
export interface AppConfig {
  // 기간 탭: most messages one date-range query reads.
  rangeMessageCap: number;
  // 동기화: most conversations one sync reads.
  syncThreadCap: number;
  // 답장 목록: the first age bucket is 1..N days, the last is N+1 days and older.
  replyEarlyDays: number;
  // Background worker: minutes between checks (unread badge, Telegram alerts, sent-mail label).
  checkIntervalMin: number;
}

export const APP_CONFIG_KEY = "correo_app_config";

export const DEFAULT_APP_CONFIG: AppConfig = {
  rangeMessageCap: 1000,
  syncThreadCap: 2000,
  replyEarlyDays: 3,
  checkIntervalMin: 1,
};

export interface AppConfigField {
  key: keyof AppConfig;
  label: string;
  hint: string;
  unit: string;
  min: number;
  max: number;
  // A fixed list instead of free typing (alarm periods have a sensible grid).
  options?: number[];
}

export const APP_CONFIG_FIELDS: AppConfigField[] = [
  {
    key: "rangeMessageCap",
    label: "기간 조회 최대 메일 수",
    hint: "기간 탭이 한 번에 읽는 메일의 상한입니다. 클수록 오래 걸리고 Gmail 사용량이 늘어납니다.",
    unit: "통",
    min: 100,
    max: 5000,
  },
  {
    key: "syncThreadCap",
    label: "동기화 최대 대화 수",
    hint: "동기화 한 번에 읽는 대화의 상한입니다. 기간 안의 대화가 이보다 많으면 오래된 것부터 빠집니다. 바꾼 뒤에는 다시 동기화하세요.",
    unit: "개",
    min: 200,
    max: 5000,
  },
  {
    key: "replyEarlyDays",
    label: "답장 목록 구간: 1일~N일",
    hint: "답장 목록은 '오늘', '1~N일', 'N+1일 이상'으로 나뉩니다. 여기서 N을 정합니다.",
    unit: "일",
    min: 1,
    max: 30,
  },
  {
    key: "checkIntervalMin",
    label: "백그라운드 확인 주기",
    hint: "안 읽은 메일 수 배지, 텔레그램 알림, 보낸 메일 라벨을 확인하는 간격입니다. 짧을수록 알림이 빠르고 Gmail 호출이 늘어납니다.",
    unit: "분",
    min: 1,
    max: 30,
    options: [1, 2, 5, 10, 15, 30],
  },
];

function clamp(field: AppConfigField, v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return DEFAULT_APP_CONFIG[field.key];
  return Math.min(field.max, Math.max(field.min, n));
}

export async function loadAppConfig(): Promise<AppConfig> {
  const stored = ((await chrome.storage.local.get(APP_CONFIG_KEY))[APP_CONFIG_KEY] ?? {}) as Partial<AppConfig>;
  const cfg = { ...DEFAULT_APP_CONFIG };
  for (const f of APP_CONFIG_FIELDS) if (stored[f.key] !== undefined) cfg[f.key] = clamp(f, stored[f.key]);
  return cfg;
}

export async function saveAppConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
  const cfg = { ...(await loadAppConfig()), ...patch };
  for (const f of APP_CONFIG_FIELDS) cfg[f.key] = clamp(f, cfg[f.key]);
  await chrome.storage.local.set({ [APP_CONFIG_KEY]: cfg });
  return cfg;
}

export async function resetAppConfig(): Promise<AppConfig> {
  await chrome.storage.local.remove(APP_CONFIG_KEY);
  return { ...DEFAULT_APP_CONFIG };
}
