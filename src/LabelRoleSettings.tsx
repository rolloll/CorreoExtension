import { useEffect, useState } from "react";
import { ensureLabel, listLabels } from "./gmail/api";
import { ROLE_INFO, loadLabelConfig, updateRoleLabel, type LabelConfig, type LabelRole } from "./labelConfig";
import { findLabelByLogicalName } from "./labelNames";
import type { LabelOut } from "./types";

const ROLES: LabelRole[] = ["resolved", "ccOnly", "sent"];
const NEW = "__new__";
const OFF = "__off__";

// Settings block: which Gmail label each built-in action puts on mail. Pick an
// existing label or create one here; nothing is fixed in the code.
export default function LabelRoleSettings() {
  const [cfg, setCfg] = useState<LabelConfig | null>(null);
  const [labels, setLabels] = useState<LabelOut[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadLabelConfig().then(setCfg).catch((e) => setError(String(e)));
    listLabels()
      .then((l) => setLabels([...l].sort((a, b) => a.name.localeCompare(b.name, "ko"))))
      .catch((e) => setError(String(e)));
  }, []);

  if (error) return <Block><div className="st-cc-msg">{error}</div></Block>;
  if (!cfg || !labels) return <Block><span className="text-muted">불러오는 중…</span></Block>;

  async function choose(role: LabelRole, label: LabelOut) {
    setCfg(await updateRoleLabel(role, { name: label.name, id: label.id }));
  }

  async function createAndChoose(role: LabelRole, path: string): Promise<string | null> {
    const name = path.trim().replace(/^\/+|\/+$/g, "");
    if (!name) return "라벨 이름을 입력하세요.";
    try {
      const label = await ensureLabel(name);
      setLabels((prev) => (prev && !prev.some((l) => l.id === label.id) ? [...prev, label].sort((a, b) => a.name.localeCompare(b.name, "ko")) : prev));
      await choose(role, label);
      return null;
    } catch (e) {
      return String(e);
    }
  }

  return (
    <Block>
      {ROLES.map((role) => (
        <RoleRow
          key={role}
          role={role}
          cfg={cfg}
          labels={labels}
          onChoose={(l) => choose(role, l)}
          onOff={async () => setCfg(await updateRoleLabel(role, { ...cfg[role], off: true }))}
          onCreate={(path) => createAndChoose(role, path)}
        />
      ))}
    </Block>
  );
}

function Block({ children }: { children: React.ReactNode }) {
  return (
    <div className="st-block">
      <div className="st-block-title">라벨 지정</div>
      <div className="st-toggle-hint">
        Correo의 기능이 메일에 붙이는 라벨을 직접 정합니다. 목록에서 고르거나 새 라벨을 만들 수 있고, 라벨 이름을 바꾸거나 '라벨 정리'로 순서를 바꿔도
        계속 연결됩니다.
      </div>
      {children}
    </div>
  );
}

function RoleRow({
  role,
  cfg,
  labels,
  onChoose,
  onOff,
  onCreate,
}: {
  role: LabelRole;
  cfg: LabelConfig;
  labels: LabelOut[];
  onChoose: (l: LabelOut) => Promise<void>;
  onOff: () => Promise<void>;
  onCreate: (path: string) => Promise<string | null>;
}) {
  const entry = cfg[role];
  const info = ROLE_INFO[role];
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The label currently in use: by remembered ID, else by exact name.
  const current = labels.find((l) => l.id === entry.id) ?? (entry.name ? findLabelByLogicalName(labels, entry.name) : undefined);
  const value = creating ? NEW : entry.off ? OFF : (current?.id ?? "");
  const missing = !entry.off && !current && !!entry.name;

  async function onSelect(v: string) {
    setMsg(null);
    if (v === NEW) {
      setCreating(true);
      return;
    }
    setCreating(false);
    if (v === OFF) return onOff();
    const label = labels.find((l) => l.id === v);
    if (label) await onChoose(label);
  }

  async function submitNew() {
    setBusy(true);
    const err = await onCreate(newName);
    setBusy(false);
    if (err) {
      setMsg(err);
    } else {
      setCreating(false);
      setNewName("");
      setMsg("적용했습니다.");
    }
  }

  return (
    <div style={{ margin: "12px 0 0", paddingTop: 10, borderTop: "1px solid var(--color-neutral-300, #c8ced6)" }}>
      <div className="st-toggle-label">{info.title}</div>
      <div className="st-toggle-hint" style={{ margin: "2px 0 6px" }}>{info.desc}</div>
      <select className="input" style={{ width: "100%" }} value={value} onChange={(e) => void onSelect(e.target.value)} aria-label={`${info.title} 라벨`}>
        <option value="" disabled>
          (라벨을 고르세요)
        </option>
        {role === "sent" && <option value={OFF}>사용 안 함</option>}
        {labels.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
        <option value={NEW}>＋ 새 라벨 만들기…</option>
      </select>
      {creating && (
        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
          <input
            className="input"
            style={{ flex: 1, minWidth: 0 }}
            placeholder="새 라벨 이름 (예: Correo/보류 — 슬래시로 하위 라벨)"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void submitNew()}
            autoFocus
          />
          <button className="btn btn-primary" disabled={!newName.trim() || busy} onClick={() => void submitNew()}>
            {busy ? "만드는 중…" : "만들고 적용"}
          </button>
        </div>
      )}
      {missing && (
        <div className="st-toggle-hint" style={{ marginTop: 4, color: "#b3261e" }}>
          Gmail에 '{entry.name}' 라벨이 없습니다.{" "}
          {role === "sent" ? "없는 동안은 아무것도 하지 않습니다." : "사용할 때 이 이름으로 새로 만들어집니다."}
        </div>
      )}
      {role === "resolved" && (
        <div className="st-toggle-hint" style={{ marginTop: 4 }}>
          라벨을 바꾸면, 이전 라벨로 종결해 둔 메일은 '답장 차례' 목록에 다시 나타날 수 있습니다.
        </div>
      )}
      {msg && <div className="text-muted" style={{ fontSize: 12, marginTop: 4 }}>{msg}</div>}
    </div>
  );
}
