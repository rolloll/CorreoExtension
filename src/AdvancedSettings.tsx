import { useEffect, useState } from "react";
import {
  APP_CONFIG_FIELDS,
  DEFAULT_APP_CONFIG,
  loadAppConfig,
  resetAppConfig,
  saveAppConfig,
  type AppConfig,
  type AppConfigField,
} from "./appConfig";

// Settings block: the tuning numbers that used to be fixed in the code.
export default function AdvancedSettings() {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  // What the user is typing (kept as text so an empty box doesn't snap back).
  const [draft, setDraft] = useState<Partial<Record<keyof AppConfig, string>>>({});

  useEffect(() => {
    loadAppConfig().then(setCfg).catch(() => setCfg(DEFAULT_APP_CONFIG));
  }, []);

  if (!cfg) return null;

  async function commit(f: AppConfigField, raw: string) {
    setDraft((d) => ({ ...d, [f.key]: undefined }));
    if (raw.trim() === "") return;
    setCfg(await saveAppConfig({ [f.key]: Number(raw) }));
  }

  async function reset() {
    setCfg(await resetAppConfig());
    setDraft({});
  }

  return (
    <div className="st-block">
      <div className="st-block-title">고급 설정</div>
      <div className="st-toggle-hint">
        코드에 고정돼 있던 숫자들입니다. 기본값이 대부분의 경우에 맞고, 범위를 벗어난 값은 자동으로 조정됩니다.
      </div>
      {APP_CONFIG_FIELDS.map((f) => {
        const value = draft[f.key] ?? String(cfg[f.key]);
        const isDefault = cfg[f.key] === DEFAULT_APP_CONFIG[f.key];
        return (
          <div key={f.key} style={{ margin: "12px 0 0", paddingTop: 10, borderTop: "1px solid var(--color-neutral-300, #c8ced6)" }}>
            <div className="st-toggle-label">
              {f.label} {!isDefault && <span className="text-muted" style={{ fontWeight: 400, fontSize: 12 }}>(기본 {DEFAULT_APP_CONFIG[f.key]}{f.unit})</span>}
            </div>
            <div className="st-toggle-hint" style={{ margin: "2px 0 6px" }}>{f.hint}</div>
            {f.options ? (
              <select className="input" value={cfg[f.key]} onChange={(e) => void commit(f, e.target.value)} aria-label={f.label}>
                {f.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                    {f.unit}
                  </option>
                ))}
              </select>
            ) : (
              <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input
                  className="input"
                  style={{ width: 110 }}
                  type="number"
                  min={f.min}
                  max={f.max}
                  value={value}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  onBlur={(e) => void commit(f, e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void commit(f, (e.target as HTMLInputElement).value)}
                  aria-label={f.label}
                />
                <span className="text-muted" style={{ fontSize: 12 }}>
                  {f.unit} ({f.min}~{f.max})
                </span>
              </span>
            )}
          </div>
        );
      })}
      <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => void reset()}>
        모두 기본값으로
      </button>
    </div>
  );
}
