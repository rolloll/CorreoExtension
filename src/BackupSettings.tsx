import { useEffect, useRef, useState } from "react";
import { exportSettings, importSettings } from "./settingsBackup";
import {
  getFolderInfo,
  loadFolderState,
  openFolder,
  restoreFromFolder,
  saveFolderState,
  saveToFolder,
  type FolderInfo,
  type FolderState,
} from "./settingsFolder";
import { installCommand, loadUpdateInfo } from "./updateCheck";

function when(iso?: string): string {
  if (!iso) return "아직 없음";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ko-KR", { hour12: false });
}

// Settings block: where Correo keeps your personal settings and how to back them up.
//  1) the settings FOLDER (my-settings, inside the program folder): kept up to date
//     automatically and used to restore settings the browser has lost;
//  2) a single file you can export / import by hand.
export default function BackupSettings() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [info, setInfo] = useState<FolderInfo | null>(null);
  const [state, setState] = useState<FolderState | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  async function refresh() {
    setInfo(await getFolderInfo());
    setState(await loadFolderState());
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function run(label: string, fn: () => Promise<string>) {
    setBusy(true);
    setMsg(`${label} 중…`);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg(`${label} 실패: ${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  const saveNow = () =>
    run("저장", async () => {
      const r = await saveToFolder({ force: true });
      return r.ok ? `설정 ${r.count}종을 폴더에 저장했습니다 (보관본도 함께 만들었습니다).` : `저장 실패: ${r.error}`;
    });

  const restore = () => {
    if (!window.confirm("설정 폴더의 파일 내용으로 현재 설정을 덮어씁니다. 계속할까요?")) return;
    void run("불러오기", async () => {
      const r = await restoreFromFolder();
      if (!r.ok) return `불러오기 실패: ${r.error}`;
      if (!r.exists) return "설정 폴더에 저장된 파일이 아직 없습니다.";
      return `설정 ${r.restored}종을 불러왔습니다. 화면을 새로고침하면 모두 반영됩니다.`;
    });
  };

  async function doExport() {
    const n = await exportSettings();
    setMsg(`설정 ${n}종을 파일로 저장합니다.`);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      const n = await importSettings(await file.text());
      setMsg(`설정 ${n}종을 복원했습니다. 화면을 새로고침하면 모두 반영됩니다.`);
    } catch (e) {
      setMsg(`복원 실패: ${e instanceof Error ? e.message : e}`);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function copyInstall() {
    const latest = (await loadUpdateInfo().catch(() => null))?.latestVersion;
    await navigator.clipboard.writeText(installCommand(latest));
    setCopied(true);
  }

  return (
    <div className="st-block">
      <div className="st-block-title">설정 폴더 · 백업 / 복원</div>
      <div className="st-toggle-hint">
        열람 추적 서버, 텔레그램, AI 키·프롬프트, 그룹·라벨 지정 같은 <b>개인 설정</b>은 프로그램 폴더 안의 <b>my-settings</b> 폴더에도 파일로 저장됩니다. 확장
        프로그램을 제거했다가 다시 등록하거나 다른 프로필에서 열어도, 비어 있는 설정은 이 폴더의 값으로 자동으로 채워집니다. 업데이트해도 이 폴더는
        그대로 유지됩니다. 파일에는 토큰과 API 키가 들어 있으니 다른 사람에게 보내지 마세요.
      </div>

      {info === null && <div className="text-muted" style={{ fontSize: 12, marginTop: 8 }}>설정 폴더를 확인하는 중…</div>}

      {info && !info.available && (
        <div style={{ marginTop: 8 }}>
          <div className="st-toggle-hint">
            {info.outdated
              ? "설정 폴더 기능을 쓰려면 업데이트 도우미를 한 번 새로 설치해야 합니다."
              : "설정 폴더 기능은 업데이트 도우미가 필요합니다. 아래 명령을 한 번 실행해 설치하세요."}{" "}
            (이 폴더 기능이 없어도 아래의 파일 내보내기·가져오기는 그대로 쓸 수 있습니다.)
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
            <button className="btn btn-primary" onClick={() => void copyInstall()}>
              {copied ? "복사됨" : "설치 명령 복사"}
            </button>
            {copied && (
              <span className="text-muted" style={{ fontSize: 12 }}>
                PowerShell에 붙여넣어 실행한 뒤 chrome://extensions에서 Correo를 새로고침하고, 이 화면을 다시 여세요.
              </span>
            )}
          </div>
        </div>
      )}

      {info?.available && state && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 12, lineHeight: 1.7 }}>
            <div>
              <span className="text-muted">폴더 </span>
              <span style={{ wordBreak: "break-all" }}>{info.dir}</span>
            </div>
            <div>
              <span className="text-muted">마지막 저장 </span>
              {info.exists ? when(info.modified) : "아직 저장된 파일이 없습니다"}
              <span className="text-muted"> · 보관본 </span>
              {info.backups ?? 0}개
            </div>
          </div>
          <label className="checkline" style={{ margin: "8px 0" }}>
            <input
              type="checkbox"
              checked={state.auto}
              onChange={(e) => void saveFolderState({ auto: e.target.checked }).then(setState)}
            />
            자동 저장 · 자동 복구 (설정이 바뀌면 폴더에 저장하고, 브라우저 시작 때 비어 있는 설정을 폴더 값으로 채움)
          </label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn btn-secondary" disabled={busy} onClick={() => void openFolder().then((r) => !r.ok && setMsg(`폴더를 열지 못했습니다: ${r.error}`))}>
              폴더 열기
            </button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => void saveNow()}>
              지금 저장
            </button>
            <button className="btn btn-secondary" disabled={busy || !info.exists} onClick={restore}>
              폴더에서 불러오기
            </button>
          </div>
        </div>
      )}

      <div className="st-toggle-hint" style={{ marginTop: 12 }}>
        파일로 직접 내보내거나 불러올 수도 있습니다. 폴더의 <b>correo-settings.json</b>과 같은 형식이라, 서로 바꿔 쓸 수 있습니다.
      </div>
      <div style={{ display: "flex", gap: 6, margin: "6px 0 0" }}>
        <button className="btn btn-secondary" onClick={doExport}>
          설정 내보내기
        </button>
        <button className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
          설정 가져오기
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
      </div>
      {msg && (
        <div className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>
          {msg}
        </div>
      )}
    </div>
  );
}
