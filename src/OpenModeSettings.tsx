import { useEffect, useState } from "react";
import { loadOpenMode, saveOpenMode, type OpenMode } from "./openMode";

// Settings block: where "Gmail에서 열기" opens a conversation.
export default function OpenModeSettings() {
  const [mode, setMode] = useState<OpenMode>("popup");

  useEffect(() => {
    void loadOpenMode().then(setMode);
  }, []);

  function choose(next: OpenMode) {
    setMode(next);
    void saveOpenMode(next);
  }

  return (
    <div className="st-block">
      <div className="st-block-title">Gmail에서 열기 방식</div>
      <div className="st-toggle-hint">답장 목록 등에서 [Gmail에서 열기]를 눌렀을 때 메일을 어디에 띄울지 고릅니다.</div>
      <div className="seg" style={{ margin: "8px 0" }}>
        <label className="seg-opt">
          <input type="radio" name="st-open-mode" checked={mode === "popup"} onChange={() => choose("popup")} />
          팝업창
        </label>
        <label className="seg-opt">
          <input type="radio" name="st-open-mode" checked={mode === "tab"} onChange={() => choose("tab")} />새 탭
        </label>
      </div>
    </div>
  );
}
