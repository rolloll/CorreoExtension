import { useEffect, useState } from "react";
import {
  DEFAULT_AI_CONFIG,
  PROVIDERS,
  callLlm,
  ensureCustomHostAccess,
  listModels,
  loadAiConfig,
  saveAiConfig,
  suggestModel,
  type AiConfig,
  type ProviderConfig,
  type ProviderId,
} from "./aiProviders";
import { findAutoPrice, type AutoPrice } from "./aiPricing";
import {
  DEFAULT_SUMMARY_PROMPT,
  aggregateUsage,
  DEFAULT_KRW_RATE,
  formatCostUsd,
  loadKrwRate,
  saveKrwRate,
  loadDailyUsage,
  loadSummaryPrompt,
  loadUsageTotals,
  resetDailyUsage,
  resetUsageTotals,
  saveSummaryPrompt,
  type DailyUsage,
  type UsagePeriod,
  type UsageTotals,
} from "./aiSummary";

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Settings block: one saved key per AI service, the selected one summarizes
// mail in the date-range export.
export default function AiSettings() {
  const [cfg, setCfg] = useState<AiConfig>(DEFAULT_AI_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  // Models the service itself reports for this key, per service (never stale).
  const [liveModels, setLiveModels] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [modelsMsg, setModelsMsg] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);

  const [totals, setTotals] = useState<UsageTotals | null>(null);
  // Unit price found automatically for the selected model (null = none found).
  const [autoPrice, setAutoPrice] = useState<AutoPrice | null | "loading">("loading");
  const [priceMsg, setPriceMsg] = useState<string | null>(null);
  const [krw, setKrw] = useState(String(DEFAULT_KRW_RATE));
  const [daily, setDaily] = useState<DailyUsage>({});
  const [period, setPeriod] = useState<UsagePeriod>("day");
  // Reference range of the usage table (local dates); blank = no limit on that side.
  const [usageFrom, setUsageFrom] = useState(() => ymd(new Date(Date.now() - 29 * 86400000)));
  const [usageTo, setUsageTo] = useState(() => ymd(new Date()));
  const [prompt, setPrompt] = useState(DEFAULT_SUMMARY_PROMPT);
  const [promptSaved, setPromptSaved] = useState(DEFAULT_SUMMARY_PROMPT);
  const [promptMsg, setPromptMsg] = useState<string | null>(null);

  useEffect(() => {
    loadAiConfig().then((c) => {
      setCfg(c);
      setLoaded(true);
    });
    void loadUsageTotals().then(setTotals);
    void loadDailyUsage().then(setDaily);
    void loadKrwRate().then((r) => setKrw(String(r)));
    void loadSummaryPrompt().then((p) => {
      setPrompt(p);
      setPromptSaved(p);
    });
  }, []);

  async function savePrompt() {
    await saveSummaryPrompt(prompt);
    const now = await loadSummaryPrompt();
    setPrompt(now);
    setPromptSaved(now);
    setPromptMsg("저장했습니다. 프롬프트가 바뀌었으므로 다음 추출부터 모든 대화를 새로 요약합니다(토큰 사용).");
  }

  async function restorePrompt() {
    if (!window.confirm("프롬프트를 기본값으로 되돌립니다. 지금 입력한 내용은 사라집니다. 계속할까요?")) return;
    await saveSummaryPrompt("");
    setPrompt(DEFAULT_SUMMARY_PROMPT);
    setPromptSaved(DEFAULT_SUMMARY_PROMPT);
    setPromptMsg("기본 프롬프트로 되돌렸습니다.");
  }

  // "" clears the price; anything that isn't a non-negative number is ignored.
  function setPrice(field: "priceIn" | "priceOut", text: string) {
    if (text.trim() === "") return updateCurrent({ [field]: undefined });
    const n = Number(text);
    if (Number.isFinite(n) && n >= 0) updateCurrent({ [field]: n });
  }

  async function resetTotals() {
    if (!window.confirm("누적 사용량을 0으로 되돌립니다. 계속할까요?")) return;
    await resetUsageTotals();
    await resetDailyUsage();
    setTotals(await loadUsageTotals());
    setDaily({});
  }

  async function searchPrice(force: boolean) {
    const model = cfg.providers[cfg.active].model;
    setAutoPrice("loading");
    setPriceMsg(null);
    try {
      setAutoPrice(await findAutoPrice(cfg.active, model, force));
    } catch (e) {
      setAutoPrice(null);
      setPriceMsg(e instanceof Error ? e.message : String(e));
    }
  }

  // Look the price up again whenever the service or model changes.
  const priceModel = cfg.providers[cfg.active].model;
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => void searchPrice(false), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, cfg.active, priceModel]);

  const info = PROVIDERS.find((p) => p.id === cfg.active) ?? PROVIDERS[0];
  const current = cfg.providers[cfg.active];

  function update(next: AiConfig) {
    setCfg(next);
    setTestMsg(null);
    if (loaded) void saveAiConfig(next);
  }

  function updateCurrent(patch: Partial<ProviderConfig>) {
    update({ ...cfg, providers: { ...cfg.providers, [cfg.active]: { ...current, ...patch } } });
  }

  async function loadModels(): Promise<void> {
    setLoadingModels(true);
    setModelsMsg("불러오는 중…");
    try {
      if (cfg.active === "custom" && !(await ensureCustomHostAccess(current.baseUrl ?? ""))) {
        setModelsMsg("이 서비스 주소에 접근할 권한이 필요합니다. 허용해 주세요.");
        return;
      }
      const models = await listModels(cfg.active, current);
      setLiveModels((m) => ({ ...m, [cfg.active]: models }));
      if (models.length === 0) {
        setModelsMsg("사용할 수 있는 모델이 없다고 나옵니다. 키의 권한을 확인하세요.");
      } else if (current.model && !models.includes(current.model)) {
        const pick = suggestModel(cfg.active, models);
        if (pick) {
          updateCurrent({ model: pick });
          setModelsMsg(`'${current.model}'은 지금 쓸 수 없어 '${pick}'로 바꿨습니다. (모델 ${models.length}개 중 선택 가능)`);
        } else {
          setModelsMsg(`'${current.model}'은 지금 쓸 수 없습니다. 모델 ${models.length}개 중에서 입력칸을 눌러 고르세요.`);
        }
      } else {
        setModelsMsg(`모델 ${models.length}개를 불러왔습니다. 입력칸을 눌러 고를 수 있습니다.`);
      }
    } catch (e) {
      setModelsMsg(`실패: ${e instanceof Error ? e.message : e}`);
    } finally {
      setLoadingModels(false);
    }
  }

  async function test() {
    setTesting(true);
    setTestMsg("확인 중…");
    const started = Date.now();
    const took = () => `${((Date.now() - started) / 1000).toFixed(1)}초`;
    try {
      if (cfg.active === "custom" && !(await ensureCustomHostAccess(current.baseUrl ?? ""))) {
        setTestMsg("이 서비스 주소에 접근할 권한이 필요합니다. 허용해 주세요.");
        return;
      }
      // No retries: a test should answer at once, not wait out a rate limit.
      const reply = await callLlm(cfg.active, current, "한 단어로만 답하세요.", "OK 라고 답하세요.", { retries: 0, timeoutMs: 30_000 });
      setTestMsg(
        reply.trim() ? `연결됐습니다. (${took()})` : `연결은 됐지만 응답이 비어 있습니다. 모델 이름을 확인하세요. (${took()})`,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/\(404\)|not found|no longer available|not supported/i.test(message)) {
        setTestMsg("이 모델 이름은 지금 쓸 수 없습니다. 쓸 수 있는 모델을 서비스에서 불러옵니다…");
        await loadModels();
        setTestMsg("모델을 바꿨다면 '연결 테스트'를 다시 눌러 확인하세요.");
      } else {
        setTestMsg(`실패 (${took()}): ${message}`);
      }
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="st-block">
      <div className="st-block-title">AI 요약 (기간 탭 추출)</div>
      <div className="st-toggle-hint">
        기간 탭에서 메일 목록을 추출할 때 각 메일이 속한 대화 전체를 읽고 최대 5줄로 요약합니다. 서비스별 키를 저장해 두고 아래에서 사용할 서비스를 고르세요.
        요약할 때 메일 제목·보낸 사람·본문이 선택한 서비스로 전송되며 이용료가 발생할 수 있습니다. 키는 이 브라우저에만 저장됩니다(암호화되지 않음).
      </div>
      <div className="seg" style={{ margin: "8px 0" }}>
        {PROVIDERS.map((p) => (
          <label key={p.id} className="seg-opt">
            <input
              type="radio"
              name="st-ai-provider"
              checked={cfg.active === p.id}
              onChange={() => update({ ...cfg, active: p.id as ProviderId })}
            />
            {p.label}
            {cfg.providers[p.id].apiKey && " ✓"}
          </label>
        ))}
      </div>
      <input
        className="input"
        style={{ width: "100%", marginBottom: 6 }}
        type="password"
        placeholder={`${info.label} API 키 — ${info.keyHint}`}
        value={current.apiKey}
        onChange={(e) => updateCurrent({ apiKey: e.target.value })}
      />
      {cfg.active === "custom" && (
        <input
          className="input"
          style={{ width: "100%", marginBottom: 6 }}
          placeholder="서비스 주소 (예: https://api.groq.com/openai/v1)"
          value={current.baseUrl ?? ""}
          onChange={(e) => updateCurrent({ baseUrl: e.target.value })}
        />
      )}
      <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
        <input
          className="input"
          style={{ flex: 1, minWidth: 0 }}
          list="st-ai-models"
          placeholder="모델 이름"
          value={current.model}
          onChange={(e) => updateCurrent({ model: e.target.value })}
        />
        <button className="btn btn-secondary" disabled={!current.apiKey.trim() || loadingModels} onClick={loadModels}>
          {loadingModels ? "불러오는 중…" : "모델 목록 불러오기"}
        </button>
      </div>
      <datalist id="st-ai-models">
        {(liveModels[cfg.active] ?? info.models).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {modelsMsg && (
        <div className="text-muted" style={{ fontSize: 12, marginBottom: 6 }}>
          {modelsMsg}
        </div>
      )}
      <div className="st-toggle-hint" style={{ marginBottom: 6 }}>
        모델 이름은 서비스에서 자주 바뀌고 종료되기도 합니다. <b>모델 목록 불러오기</b>를 누르면 이 키로 지금 쓸 수 있는 모델을 서비스에서 직접
        받아 오고, 입력칸을 눌러 고를 수 있습니다. 메일이 많으면 가볍고 빠른 모델(이름에 flash, mini, haiku가 들어간 것)이 저렴합니다.
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
        <span className="text-muted" style={{ fontSize: 12 }}>
          직접 입력 단가 (US$ / 100만 토큰, 선택)
        </span>
        <input
          className="input"
          style={{ width: 90 }}
          inputMode="decimal"
          placeholder={typeof autoPrice === "object" && autoPrice ? `자동 ${autoPrice.priceIn}` : "입력"}
          title="입력(프롬프트) 토큰 100만 개당 가격, 달러"
          value={current.priceIn ?? ""}
          onChange={(e) => setPrice("priceIn", e.target.value)}
        />
        <input
          className="input"
          style={{ width: 90 }}
          inputMode="decimal"
          placeholder={typeof autoPrice === "object" && autoPrice ? `자동 ${autoPrice.priceOut}` : "출력"}
          title="출력(응답) 토큰 100만 개당 가격, 달러"
          value={current.priceOut ?? ""}
          onChange={(e) => setPrice("priceOut", e.target.value)}
        />
      </div>
      <div className="st-toggle-hint" style={{ marginBottom: 6 }}>
        토큰 수는 서비스가 알려 주는 값을 그대로 보여 줍니다. 단가는 모델 이름으로 공개 가격표(LiteLLM, GitHub)에서 <b>자동으로 찾아</b> 반영하며,
        위 칸에 직접 입력하면 그 값이 우선합니다(비우면 자동값). 금액은 <b>예상치</b>이고 실제 청구액은 서비스 사이트에서 확인하세요.
      </div>
      <div className="text-muted" style={{ fontSize: 12, marginBottom: 6, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <span>
          {autoPrice === "loading"
            ? "자동 단가 검색 중…"
            : autoPrice
              ? `자동 단가 (${autoPrice.source}): 입력 US$${autoPrice.priceIn} · 출력 US$${autoPrice.priceOut} / 100만 토큰${
                  current.priceIn !== undefined || current.priceOut !== undefined ? " — 직접 입력한 값이 있으면 그 값 우선" : ""
                }`
              : priceMsg ?? "이 모델의 단가를 가격표에서 찾지 못했습니다. 새 모델이면 아직 없을 수 있으니 위 칸에 직접 입력하세요."}
        </span>
        <button className="btn btn-secondary" disabled={!current.model || autoPrice === "loading"} onClick={() => void searchPrice(true)}>
          다시 검색
        </button>
      </div>
      <button className="btn btn-secondary" disabled={!current.apiKey || !current.model || testing} onClick={test}>
        연결 테스트
      </button>
      {testMsg && (
        <span className="text-muted" style={{ marginLeft: 8, fontSize: 12 }}>
          {testMsg}
        </span>
      )}
      <div className="st-block-title" style={{ marginTop: 14 }}>
        요약 프롬프트
      </div>
      <div className="st-toggle-hint" style={{ marginBottom: 6 }}>
        AI에게 보내는 지시문입니다. 요약의 형식·문체·반드시 넣을 항목을 여기서 고칠 수 있습니다. 바꾸면 이전 요약은 다시 쓰이지 않고 새로 요약합니다.
        <b> &lt;thread&gt;</b> 안의 메일 내용은 이 지시문 뒤에 자동으로 붙으므로 따로 쓰지 않아도 됩니다.
      </div>
      <textarea
        className="input"
        style={{ width: "100%", minHeight: 260, fontSize: 12, lineHeight: 1.5, fontFamily: "inherit", resize: "vertical" }}
        value={prompt}
        onChange={(e) => {
          setPrompt(e.target.value);
          setPromptMsg(null);
        }}
        spellCheck={false}
      />
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
        <button className="btn btn-secondary" disabled={prompt === promptSaved} onClick={savePrompt}>
          프롬프트 저장
        </button>
        <button className="btn btn-secondary" onClick={restorePrompt} disabled={promptSaved === DEFAULT_SUMMARY_PROMPT && prompt === promptSaved}>
          기본값으로
        </button>
        <span className="text-muted" style={{ fontSize: 12 }}>
          {promptMsg ?? (prompt !== promptSaved ? "저장하지 않은 변경이 있습니다." : promptSaved === DEFAULT_SUMMARY_PROMPT ? "기본 프롬프트 사용 중" : "내가 수정한 프롬프트 사용 중")}
        </span>
      </div>

      <div className="st-block-title" style={{ marginTop: 14 }}>
        AI 사용량
      </div>
      <div className="seg" style={{ margin: "6px 0" }}>
        {(
          [
            ["day", "일간"],
            ["week", "주간"],
            ["month", "월간"],
            ["quarter", "분기별"],
          ] as Array<[UsagePeriod, string]>
        ).map(([id, label]) => (
          <label key={id} className="seg-opt">
            <input type="radio" name="st-ai-period" checked={period === id} onChange={() => setPeriod(id)} />
            {label}
          </label>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
        <span className="text-muted" style={{ fontSize: 12 }}>
          기준일
        </span>
        <input className="input" type="date" value={usageFrom} max={usageTo || undefined} onChange={(e) => setUsageFrom(e.target.value)} aria-label="시작일" />
        <span>-</span>
        <input className="input" type="date" value={usageTo} min={usageFrom || undefined} onChange={(e) => setUsageTo(e.target.value)} aria-label="종료일" />
        <button
          className="btn btn-secondary"
          onClick={() => {
            setUsageFrom("");
            setUsageTo("");
          }}
        >
          전체 기간
        </button>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6, flexWrap: "wrap" }}>
        <span className="text-muted" style={{ fontSize: 12 }}>
          환율 (US$ 1 = ₩)
        </span>
        <input
          className="input"
          style={{ width: 90 }}
          inputMode="decimal"
          value={krw}
          onChange={(e) => {
            setKrw(e.target.value);
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v > 0) void saveKrwRate(v);
          }}
          aria-label="원/달러 환율"
        />
        <span className="text-muted" style={{ fontSize: 12 }}>
          직접 입력한 환율로 원화를 계산합니다 (실시간 환율이 아닙니다)
        </span>
      </div>
      {(() => {
        const inRange: DailyUsage = Object.fromEntries(
          Object.entries(daily).filter(([day]) => (!usageFrom || day >= usageFrom) && (!usageTo || day <= usageTo)),
        );
        const rows = aggregateUsage(inRange, period);
        if (rows.length === 0) return <div className="text-muted" style={{ fontSize: 12 }}>이 기간에 기록된 사용량이 없습니다. 일별 기록은 이 버전부터 쌓입니다.</div>;
        const n = (x: number) => x.toLocaleString("ko-KR");
        const perModel = new Map<string, number>();
        for (const r of rows) perModel.set(r.model, (perModel.get(r.model) ?? 0) + r.costUsd);
        const sum = rows.reduce(
          (a, r) => ({ requests: a.requests + r.requests, inputTokens: a.inputTokens + r.inputTokens, outputTokens: a.outputTokens + r.outputTokens, costUsd: a.costUsd + r.costUsd }),
          { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
        );
        return (
          <>
          <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "right" }}>
                <th style={{ textAlign: "left", fontWeight: 600 }}>기간</th>
                <th style={{ textAlign: "left", fontWeight: 600 }}>모델</th>
                <th style={{ fontWeight: 600 }}>요청</th>
                <th style={{ fontWeight: 600 }}>입력 토큰</th>
                <th style={{ fontWeight: 600 }}>출력 토큰</th>
                <th style={{ fontWeight: 600 }}>예상 금액 (USD / KRW)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.label}|${r.model}`} style={{ textAlign: "right" }}>
                  <td style={{ textAlign: "left" }}>{r.label}</td>
                  <td style={{ textAlign: "left" }}>{r.model}</td>
                  <td>{n(r.requests)}</td>
                  <td>{n(r.inputTokens)}</td>
                  <td>{n(r.outputTokens)}</td>
                  <td>{r.costUsd > 0 ? formatCostUsd(r.costUsd) : "-"}</td>
                </tr>
              ))}
              <tr style={{ textAlign: "right", fontWeight: 600, borderTop: "1px solid var(--border, #ccc)" }}>
                <td style={{ textAlign: "left" }}>기준일 합계</td>
                <td />
                <td>{n(sum.requests)}</td>
                <td>{n(sum.inputTokens)}</td>
                <td>{n(sum.outputTokens)}</td>
                <td>{sum.costUsd > 0 ? formatCostUsd(sum.costUsd) : "-"}</td>
              </tr>
            </tbody>
          </table>
          <div className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>
            모델별 기준일 합계:{" "}
            {[...perModel.entries()].map(([m, usd]) => `${m} ${usd > 0 ? formatCostUsd(usd) : "금액 미계산(단가 없음)"}`).join(" · ")}
            <br />
            금액은 그때 입력해 둔 단가로 계산한 예상치이고, 단가를 넣지 않은 모델은 계산되지 않습니다. 원화는 위 환율로 환산합니다.
          </div>
          </>
        );
      })()}
      {totals && (
        <div className="text-muted" style={{ fontSize: 12, marginTop: 10 }}>
          누적 사용량 ({new Date(totals.since).toLocaleDateString("ko-KR")}부터): 요청 {totals.requests.toLocaleString("ko-KR")}건 · 입력{" "}
          {totals.inputTokens.toLocaleString("ko-KR")} · 출력 {totals.outputTokens.toLocaleString("ko-KR")} 토큰
          {totals.costUsd > 0 && ` · 예상 ${formatCostUsd(totals.costUsd)} (단가를 입력해 둔 요청만 합산)`}{" "}
          <button className="btn btn-secondary" style={{ marginLeft: 6 }} onClick={resetTotals}>
            초기화
          </button>
        </div>
      )}
    </div>
  );
}
