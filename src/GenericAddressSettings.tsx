import { useEffect, useState } from "react";
import KeywordChips from "./KeywordChips";
import { DEFAULT_GENERIC_PREFIXES, isGenericLocalPart, loadGenericPrefixes, saveGenericPrefixes } from "./genericConfig";

// Settings block: which words make an address a "공용 주소" (info@, noreply@ ...).
// The 공용 주소 제외 switch above uses this list.
export default function GenericAddressSettings() {
  const [prefixes, setPrefixes] = useState<string[] | null>(null);
  const [test, setTest] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    loadGenericPrefixes().then(setPrefixes).catch(() => setPrefixes(DEFAULT_GENERIC_PREFIXES));
  }, []);

  if (!prefixes) return null;

  function update(next: string[]) {
    setPrefixes(next);
    setSaved(true);
    void saveGenericPrefixes(next);
  }

  const probe = test.trim();
  return (
    <div className="st-block">
      <div className="st-block-title">공용 주소 목록</div>
      <div className="st-toggle-hint">
        주소의 앞부분(@ 앞)이 아래 단어와 같거나 <b>단어.</b> · <b>단어-</b> · <b>단어_</b> 로 시작하면 공용 주소(대표 메일)로 보고, '공용 주소 제외'를 켰을 때
        답장 목록에서 뺍니다. 예: <b>info@</b>, <b>noreply@</b>, <b>info.kr@</b>
      </div>
      <div style={{ margin: "8px 0" }}>
        <KeywordChips keywords={prefixes} onChange={update} placeholder="단어 추가 후 Enter (예: news)" normalize={(s) => s.toLowerCase()} />
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <input
          className="input"
          style={{ flex: 1, minWidth: 160 }}
          placeholder="주소를 넣어 공용 주소로 보이는지 확인"
          value={test}
          onChange={(e) => setTest(e.target.value)}
        />
        {probe && (
          <span className="text-muted" style={{ fontSize: 12 }}>
            {isGenericLocalPart(probe, prefixes) ? "→ 공용 주소로 봅니다" : "→ 일반 주소로 봅니다"}
          </span>
        )}
        <button className="btn btn-ghost" onClick={() => update(DEFAULT_GENERIC_PREFIXES)}>
          기본 목록으로
        </button>
      </div>
      {saved && (
        <div className="st-toggle-hint" style={{ marginTop: 6 }}>
          저장했습니다. 이미 동기화된 메일에는 <b>다시 동기화</b>해야 반영됩니다.
        </div>
      )}
    </div>
  );
}
