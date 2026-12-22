import { openThreadInGmail } from "./openMode";
import { useEffect, useRef, useState } from "react";
import { loadAliasConfig, normalizeAddress } from "./aliases";
import { loadAddressInfo, listMessagesInRange, type DayMessage, type RangeStats } from "./gmail/api";
import { loadTrackerConfig, loadTracked, fetchHits, findTracked, realHits } from "./tracking";
import { downloadExport, type ExportFormat, type ExportOptions } from "./exportMessages";
import { SORTA_FOLDER, sendToSorta } from "./sortaExport";
import { checkSortaInstalled } from "./sortaBridge";
import { activeProvider, loadAiConfig, providerLabel } from "./aiProviders";
import { estimateRun, formatCostUsd, formatTokens, loadKrwRate, newUsageStats, summarizeMessages, type RunEstimate } from "./aiSummary";
import KeywordChips from "./KeywordChips";
import { DEFAULT_GROUPS, DEFAULT_OTHER_GROUP, groupOf as groupOfRaw, GROUP_SEP, groupPath, inGroup, isGroupsConfigured, loadGroups, loadOtherGroup, loadThreadGroups, saveGroups, saveOtherGroup, saveThreadGroups, type MailGroup } from "./groups";
import "./DayView.css";

type DirFilter = "all" | "received" | "sent";

function toDateStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function openThread(threadId: string) {
  void openThreadInGmail(threadId);
}

function dayHeading(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" });
}

// "예상 토큰: 입력 ~12,000 · 출력 ~1,100 (합계 ~13,100) · 예상 US$0.01 · 대화 N건"
function estimateText(est: RunEstimate): string {
  const n = (x: number) => x.toLocaleString("ko-KR");
  const cost = est.costUsd === null ? " · 금액은 AI 설정 탭에 단가를 넣으면 계산됩니다" : ` · 예상 ${formatCostUsd(est.costUsd)}`;
  return `예상 토큰: 입력 약 ${n(est.inputTokens)} · 출력 약 ${n(est.outputTokens)} (합계 약 ${n(est.inputTokens + est.outputTokens)})${cost} · 새로 요약할 대화 ${n(est.threads)}건 (대략적인 추정치)`;
}

export default function DayView() {
  const todayStr = toDateStr(new Date());
  const [from, setFrom] = useState(todayStr);
  const [to, setTo] = useState(todayStr);
  const [filter, setFilter] = useState<DirFilter>("all");
  const [senderInput, setSenderInput] = useState("");
  const [sender, setSender] = useState("");
  const [messages, setMessages] = useState<DayMessage[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which of my addresses to look at (primary, aliases, extras); empty = all of them.
  const [accounts, setAccounts] = useState<string[]>([]);
  const accountsKey = accounts.join(",");
  const [myAccounts, setMyAccounts] = useState<string[]>([]);
  const [exportFormat, setExportFormat] = useState<ExportFormat>("csv");
  const [withSummary, setWithSummary] = useState(false);
  const [summarizing, setSummarizing] = useState<{ done: number; total: number } | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  // Hand-over to Sorta (saves each mail as .eml into Downloads/Sorta-inbox).
  const [sortaMsg, setSortaMsg] = useState<string | null>(null);
  const [sortaBusy, setSortaBusy] = useState(false);
  // The Send-to-Sorta buttons exist only while Sorta is installed on this PC (answers the native-host ping).
  const [sortaReady, setSortaReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void checkSortaInstalled().then((s) => {
      if (alive) setSortaReady(s.installed);
    });
    return () => {
      alive = false;
    };
  }, []);
  // Tokens / estimated cost of the last AI summary run.
  const [usageMsg, setUsageMsg] = useState<string | null>(null);
  // Estimated tokens for the conversations that would be sent (nothing is sent to compute it).
  const [estimating, setEstimating] = useState(false);
  const [estimateMsg, setEstimateMsg] = useState<string | null>(null);
  const cancelRef = useRef(false);
  const [groups, setGroups] = useState<MailGroup[]>(DEFAULT_GROUPS);
  const [otherName, setOtherName] = useState(DEFAULT_OTHER_GROUP);
  // threadId -> group picked by hand; applies to every mail of that conversation.
  const [manualGroups, setManualGroups] = useState<Record<string, string>>({});
  const groupOf = (m: DayMessage, g: MailGroup[]) => groupOfRaw(m, g, otherName, manualGroups);
  function setThreadGroup(threadId: string, name: string) {
    const next = { ...manualGroups };
    if (name) next[threadId] = name;
    else delete next[threadId];
    setManualGroups(next);
    void saveThreadGroups(next);
  }
  const [groupFilter, setGroupFilter] = useState("all");
  const [editingGroups, setEditingGroups] = useState(false);
  // false until the user has chosen categories (or chosen to have none): then the view offers to set them up.
  const [groupsConfigured, setGroupsConfigured] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [stats, setStats] = useState<RangeStats | null>(null);
  // messageId -> null (tracked, no read yet) | first-read time; absent = not tracked
  const [reads, setReads] = useState<Record<string, number | null>>({});

  const valid = !!from && !!to && from <= to;

  useEffect(() => {
    loadGroups().then(setGroups).catch(() => {});
    isGroupsConfigured().then(setGroupsConfigured).catch(() => {});
    void loadKrwRate();
    loadOtherGroup().then(setOtherName).catch(() => {});
    loadThreadGroups().then(setManualGroups).catch(() => {});
    // The connected Gmail account plus its send-as aliases and the extras added in 설정.
    Promise.all([loadAddressInfo(), loadAliasConfig()])
      .then(([info, cfg]) => {
        // Every address I can send from, even one excluded from "me" in 설정 (e.g. a shared
        // group address): mail I sent from it must stay findable here.
        const list = [info.primary, ...info.sendAs, ...cfg.extra.map(normalizeAddress)];
        setMyAccounts([...new Set(list)]);
      })
      .catch(() => {});
  }, []);

  // Debounce typing so each keystroke doesn't trigger a Gmail search.
  useEffect(() => {
    const t = setTimeout(() => setSender(senderInput.trim()), 500);
    return () => clearTimeout(t);
  }, [senderInput]);

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    setMessages(null);
    setError(null);
    setProgress(null);
    setStats(null);
    listMessagesInRange(from, to, sender, {
      accounts: accountsKey ? accountsKey.split(",") : [],
      isCancelled: () => cancelled,
      onProgress: (done, total) => !cancelled && setProgress({ done, total }),
    })
      .then((r) => {
        if (cancelled) return;
        setMessages(r.messages);
        setTruncated(r.truncated);
        setStats(r.stats);
        void loadReads(r.messages, () => cancelled);
      })
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [from, to, valid, sender, accountsKey]);

  async function loadReads(msgs: DayMessage[], isCancelled: () => boolean) {
    try {
      const cfg = await loadTrackerConfig();
      if (!cfg.url || !cfg.token) return;
      const tracked = await loadTracked();
      const matched: { msgId: string; id: string; sentMs: number }[] = [];
      for (const m of msgs) {
        if (m.direction !== "sent") continue;
        const t = findTracked(tracked, m.subject, m.peers.map((p) => p.addr), m.timeMs);
        if (t) matched.push({ msgId: m.messageId, id: t.id, sentMs: t.sentMs });
      }
      if (matched.length === 0) return;
      const hits = await fetchHits(cfg, matched.map((x) => x.id));
      if (isCancelled()) return;
      const next: Record<string, number | null> = {};
      for (const x of matched) {
        const real = realHits(hits[x.id] ?? [], x.sentMs);
        next[x.msgId] = real.length ? real[0].t : null;
      }
      setReads(next);
    } catch {
      // Tracking is best-effort; the list still works without it.
    }
  }

  function changeFrom(v: string) {
    if (!v) return;
    setFrom(v);
    if (to < v) setTo(v);
  }

  function changeTo(v: string) {
    if (!v) return;
    setTo(v);
    if (from > v) setFrom(v);
  }

  const received = messages?.filter((m) => m.direction === "received").length ?? 0;
  const sent = messages?.filter((m) => m.direction === "sent").length ?? 0;
  const byDir = messages?.filter((m) => filter === "all" || m.direction === filter) ?? [];
  // With no categories there is nothing to group by: no chips, no tags, no fallback group.
  const groupNames = groups.length > 0 ? [...groups.map((g) => g.name), otherName] : [];
  const groupCount = (name: string) => byDir.filter((m) => inGroup(groupOf(m, groups), name)).length;
  // A removed group can leave a stale selection behind; fall back to showing all.
  const activeGroup = groupNames.some((n) => inGroup(n, groupFilter)) ? groupFilter : "all";
  const shown = activeGroup === "all" ? byDir : byDir.filter((m) => inGroup(groupOf(m, groups), activeGroup));
  // Chip rows: 대분류 first, then one more row per level of the selected path
  // (only where that selection has sub-groups).
  const chipRows: string[][] = [];
  if (groupNames.length > 0) {
    const sel = activeGroup === "all" ? [] : groupPath(activeGroup);
    for (let depth = 0; depth <= sel.length; depth++) {
      const prefix = sel.slice(0, depth);
      const kids: string[] = [];
      for (const n of groupNames) {
        const p = groupPath(n);
        if (p.length <= depth || prefix.some((s, i) => p[i] !== s)) continue;
        const path = p.slice(0, depth + 1).join(GROUP_SEP);
        if (!kids.includes(path)) kids.push(path);
      }
      if (kids.length > 0) chipRows.push(kids);
    }
  }
  const isRange = from !== to;

  async function runEstimate() {
    setEstimateMsg(null);
    setEstimating(true);
    try {
      const cfg = await loadAiConfig();
      await loadKrwRate();
      const est = await estimateRun(shown, cfg);
      setEstimateMsg(est.threads === 0 ? "예상 토큰: 0 (모두 저장된 요약이 있어 새로 요청할 대화가 없습니다)" : `${providerLabel(cfg.active)} · ${activeProvider(cfg).model} — ` + estimateText(est));
    } catch (e) {
      setEstimateMsg(`예상 토큰을 계산하지 못했습니다: ${e instanceof Error ? e.message : e}`);
    } finally {
      setEstimating(false);
    }
  }

  async function runExport() {
    setExportMsg(null);
    setUsageMsg(null);
    const opts: ExportOptions = groups.length > 0 ? { groupOf: (m) => groupOf(m, groups) } : {};
    if (withSummary) {
      const cfg = await loadAiConfig();
      const provider = activeProvider(cfg);
      if (!provider.apiKey.trim()) {
        setExportMsg("AI 설정 탭에서 API 키를 먼저 저장해 주세요.");
        return;
      }
      setExportMsg("예상 토큰 계산 중…");
      let est: RunEstimate;
      try {
        await loadKrwRate();
        est = await estimateRun(shown, cfg);
      } finally {
        setExportMsg(null);
      }
      const fresh = est.threads;
      if (
        fresh > 0 &&
        !window.confirm(
          `대화 ${fresh}건을 ${providerLabel(cfg.active)}(${provider.model})로 요약합니다.\n` +
            `${estimateText(est)}\n\n` +
            "· 각 메일이 속한 대화 전체(제목·보낸 사람·본문)가 해당 서비스로 전송됩니다.\n" +
            "· 서비스 이용료가 발생할 수 있습니다 (이미 요약한 메일은 저장본을 씁니다).\n\n계속할까요?",
        )
      ) {
        return;
      }
      cancelRef.current = false;
      setSummarizing({ done: 0, total: shown.length });
      const usage = newUsageStats();
      // Tokens are spent even when a run is cancelled or stopped by a bad key.
      const showUsage = () => {
        if (usage.requests === 0 && usage.reused === 0) return;
        const detail = `요청 ${usage.requests}건, 저장본 사용 ${usage.reused}건`;
        setUsageMsg(
          usage.requests === 0
            ? `AI 사용량: 없음 (${detail})`
            : `AI 사용량 [${providerLabel(cfg.active)} · ${provider.model}]: ${formatTokens(usage.inputTokens, usage.outputTokens, usage.costUsd)} (${detail})`,
        );
      };
      try {
        opts.summaries = await summarizeMessages(shown, cfg, {
          isCancelled: () => cancelRef.current,
          onProgress: (done, total) => setSummarizing({ done, total }),
          usage,
        });
      } catch (e) {
        setSummarizing(null);
        setExportMsg(e instanceof Error ? e.message : String(e));
        showUsage();
        return;
      }
      setSummarizing(null);
      showUsage();
      if (cancelRef.current) {
        setExportMsg("요약을 취소했습니다. 파일은 만들지 않았습니다.");
        return;
      }
    }
    downloadExport(shown, exportFormat, from, to, opts);
  }

  async function runSorta(list: DayMessage[]) {
    if (list.length === 0 || sortaBusy) return;
    if (
      list.length > 1 &&
      !window.confirm(
        `메일 ${list.length}통의 원본(.eml, 첨부파일 포함)을 다운로드 폴더의 ${SORTA_FOLDER}에 저장합니다.\n` +
          "Sorta가 실행 중이면 첨부파일을 자동으로 꺼내 정리합니다.\n\n계속할까요?",
      )
    ) {
      return;
    }
    setSortaBusy(true);
    setSortaMsg(`Sorta로 보내는 중… 0/${list.length}`);
    try {
      const r = await sendToSorta(list, { onProgress: (done, total) => setSortaMsg(`Sorta로 보내는 중… ${done}/${total}`) });
      const failed = r.failed.length ? ` · 실패 ${r.failed.length}통 (${r.failed[0]})` : "";
      setSortaMsg(`${r.saved}통을 다운로드\\${SORTA_FOLDER}에 저장했습니다. Sorta가 켜져 있으면 곧 첨부파일이 정리됩니다.${failed}`);
    } catch (e) {
      setSortaMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSortaBusy(false);
    }
  }

  // Move group `i` (together with its sub-groups) above/below its neighbour at the same level.
  function moveGroup(i: number, dir: -1 | 1) {
    const parentOf = (name: string) => groupPath(name).slice(0, -1).join(GROUP_SEP);
    const depthOf = (name: string) => groupPath(name).length;
    const endOf = (start: number) => {
      let e = start + 1;
      while (e < groups.length && groups[e].name.startsWith(groups[start].name + GROUP_SEP)) e++;
      return e;
    };
    const me = groups[i];
    const sameLevel = (j: number) => depthOf(groups[j].name) === depthOf(me.name) && parentOf(groups[j].name) === parentOf(me.name);
    const end = endOf(i);
    if (dir < 0) {
      // Nearest earlier group at the same level (skipping sub-groups of other groups).
      let j = i - 1;
      while (j >= 0 && depthOf(groups[j].name) > depthOf(me.name)) j--;
      if (j < 0 || !sameLevel(j)) return;
      updateGroups([...groups.slice(0, j), ...groups.slice(i, end), ...groups.slice(j, i), ...groups.slice(end)]);
      return;
    }
    if (end >= groups.length || !sameLevel(end)) return;
    const end2 = endOf(end);
    updateGroups([...groups.slice(0, i), ...groups.slice(end, end2), ...groups.slice(i, end), ...groups.slice(end2)]);
  }

  function updateGroups(next: MailGroup[]) {
    setGroups(next);
    setGroupsConfigured(true);
    void saveGroups(next);
  }

  const tabs: { key: DirFilter; label: string; n: number }[] = [
    { key: "all", label: "전체", n: received + sent },
    { key: "received", label: "받은 메일", n: received },
    { key: "sent", label: "보낸 메일", n: sent },
  ];

  let lastDay = "";

  return (
    <div className="dv-root">
      <div className="dv-head">
        <span className="dv-title">기간별</span>
      </div>
      <div className="dv-picker">
        <label className="dv-date-label">
          탐색 시작일
          <input type="date" className="dv-date" value={from} max={todayStr} onChange={(e) => changeFrom(e.target.value)} />
        </label>
        <span className="dv-sep">~</span>
        <label className="dv-date-label">
          탐색 종료일
          <input type="date" className="dv-date" value={to} max={todayStr} onChange={(e) => changeTo(e.target.value)} />
        </label>
      </div>
      <div className="dv-accounts" role="group" aria-label="내 계정">
        <button
          type="button"
          className={`dv-preset${accounts.length === 0 ? " active" : ""}`}
          onClick={() => setAccounts([])}
          title="내 모든 주소의 받은 메일과 보낸 메일"
        >
          내 계정 전체
        </button>
        {myAccounts.map((a) => (
          <label
            key={a}
            className={`dv-account${accounts.includes(a) ? " on" : ""}`}
            title="체크한 주소로 받았거나 그 주소에서 보낸 메일만 봅니다 (여러 개 선택 가능)"
          >
            <input
              type="checkbox"
              checked={accounts.includes(a)}
              onChange={(e) => setAccounts(e.target.checked ? [...accounts, a] : accounts.filter((x) => x !== a))}
            />
            {a}
          </label>
        ))}
      </div>
      <div className="dv-picker">
        <input
          type="text"
          className="dv-date"
          placeholder="상대방 (보낸·받는 사람 이름 또는 주소) — 비우면 전체"
          value={senderInput}
          onChange={(e) => setSenderInput(e.target.value)}
        />
        {senderInput && (
          <button type="button" className="dv-preset" onClick={() => setSenderInput("")}>
            지우기
          </button>
        )}
      </div>
      <div className="dv-tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`dv-tab ${filter === t.key ? "active" : ""}`}
            onClick={() => setFilter(t.key)}
          >
            {t.label} <span className="dv-tab-n">{messages ? t.n : "–"}</span>
          </button>
        ))}
      </div>

      {!groupsConfigured && (
        <div className="dv-onboard">
          <div className="dv-onboard-title">메일을 어떤 카테고리로 나눠 볼까요?</div>
          <div className="text-muted dv-group-help">
            카테고리 이름과, 제목이나 보낸·받는 사람에 들어 있는 키워드를 직접 정합니다. 처음에 정해 둔 카테고리는 없고, 나중에 '그룹 설정'에서 언제든
            바꿀 수 있습니다. 나누지 않아도 됩니다.
          </div>
          <div className="dv-group-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                updateGroups([{ name: "카테고리 1", keywords: [] }]);
                setEditingGroups(true);
              }}
            >
              카테고리 만들기
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => updateGroups([])}>
              나누지 않고 사용
            </button>
          </div>
        </div>
      )}
      <div className="dv-groups">
        {groups.length > 0 && (
          <button
            type="button"
            className={`dv-group ${activeGroup === "all" ? "active" : ""}`}
            onClick={() => setGroupFilter("all")}
          >
            모두
            {messages && <span className="dv-tab-n">{byDir.length}</span>}
          </button>
        )}
        {(chipRows[0] ?? []).map((path) => (
          <button
            key={path}
            type="button"
            className={`dv-group ${activeGroup !== "all" && inGroup(activeGroup, path) ? "active" : ""}`}
            onClick={() => setGroupFilter(path)}
          >
            {path}
            {messages && <span className="dv-tab-n">{groupCount(path)}</span>}
          </button>
        ))}
        <button type="button" className="dv-preset dv-group-edit" onClick={() => setEditingGroups((v) => !v)}>
          {editingGroups ? "닫기" : groups.length > 0 ? "그룹 설정" : "카테고리 설정"}
        </button>
      </div>
      {chipRows.slice(1).map((row, i) => (
        <div key={i} className="dv-groups dv-groups-sub">
          {row.map((path) => (
            <button
              key={path}
              type="button"
              className={`dv-group ${activeGroup !== "all" && inGroup(activeGroup, path) ? "active" : ""}`}
              onClick={() => setGroupFilter(path)}
            >
              {groupPath(path)[i + 1]}
              {messages && <span className="dv-tab-n">{groupCount(path)}</span>}
            </button>
          ))}
        </div>
      ))}
      {editingGroups && (
        <div className="dv-group-editor">
          <div className="text-muted dv-group-help">
            제목 또는 보낸/받는 사람의 이름·주소에 키워드가 들어 있으면 해당 그룹으로 분류합니다 (위에서부터 먼저 맞는 그룹, 단 하위 그룹은 위치와 상관없이 부모보다 우선).
            Gmail 라벨은 바뀌지 않습니다. 이름에 "/"를 쓰면 대분류/중분류/소분류로 나뉩니다 (예: 웹툰/태국/레진TH).
          </div>
          <div className="dv-group-row">
            <button
              type="button"
              className="dv-preset"
              onClick={() => updateGroups([...groups, { name: `그룹 ${groups.length + 1}`, keywords: [] }])}
            >
              + 그룹 추가
            </button>
            {groups.length > 0 && (
              <button
                type="button"
                className="dv-preset"
                onClick={() => window.confirm("카테고리를 모두 지울까요?") && updateGroups([])}
              >
                모두 지우기
              </button>
            )}
          </div>
          {groups.map((g, i) => (
            <div
              key={`${i}-${g.name}`}
              className="dv-group-card"
              style={{ marginLeft: Math.max(0, groupPath(g.name).length - 1) * 16 }}
            >
              <div className="dv-group-row">
                <input
                  className="dv-date dv-group-name"
                  defaultValue={g.name}
                  aria-label="그룹 이름"
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (!name || name === g.name) return;
                    // Renaming a parent carries its sub-groups along.
                    updateGroups(
                      groups.map((x, j) =>
                        j === i
                          ? { ...x, name }
                          : x.name.startsWith(g.name + GROUP_SEP)
                            ? { ...x, name: name + x.name.slice(g.name.length) }
                            : x,
                      ),
                    );
                  }}
                />
                <button type="button" className="dv-preset" title="위로 (하위 그룹 포함)" aria-label="위로 이동" onClick={() => moveGroup(i, -1)}>
                  ▲
                </button>
                <button type="button" className="dv-preset" title="아래로 (하위 그룹 포함)" aria-label="아래로 이동" onClick={() => moveGroup(i, 1)}>
                  ▼
                </button>
                <button
                  type="button"
                  className="dv-preset"
                  title="이 그룹 아래에 중·소분류를 추가합니다"
                  onClick={() => {
                    // Below the parent and its existing sub-groups.
                    let at = i + 1;
                    while (at < groups.length && groups[at].name.startsWith(g.name + GROUP_SEP)) at++;
                    const next = [...groups];
                    next.splice(at, 0, { name: `${g.name}${GROUP_SEP}하위 그룹`, keywords: [] });
                    updateGroups(next);
                  }}
                >
                  + 하위 그룹
                </button>
                <button type="button" className="dv-preset" onClick={() => updateGroups(groups.filter((_, j) => j !== i))}>
                  그룹 삭제
                </button>
              </div>
              <KeywordChips
                keywords={g.keywords}
                onChange={(keywords) => updateGroups(groups.map((x, j) => (j === i ? { ...x, keywords } : x)))}
              />
            </div>
          ))}
          <div className="dv-group-card">
            <div className="dv-group-row">
              <input
                className="dv-date dv-group-name"
                defaultValue={otherName}
                aria-label="어느 그룹에도 안 맞는 메일의 그룹 이름"
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== otherName) {
                    setOtherName(name);
                    void saveOtherGroup(name);
                  }
                }}
              />
              <span className="text-muted">키워드가 맞지 않는 메일이 들어가는 그룹 (이름만 변경 가능)</span>
            </div>
          </div>
        </div>
      )}
      <div className="dv-export">
        <select
          className="dv-date dv-export-fmt"
          value={exportFormat}
          onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
          aria-label="파일 형식"
        >
          <option value="csv">CSV (엑셀)</option>
          <option value="txt">텍스트 (.txt)</option>
        </select>
        <button
          type="button"
          className="dv-preset"
          disabled={!messages || shown.length === 0 || !!summarizing}
          onClick={runExport}
        >
          추출 (대화 {new Set(shown.map((m) => m.threadId)).size}건)
        </button>
        <button
          type="button"
          className="dv-preset"
          disabled={!messages || shown.length === 0 || !!summarizing || estimating}
          onClick={runEstimate}
          title="요약을 보내지 않고, 새로 요약할 대화의 토큰과 금액을 미리 계산합니다 (일부 대화를 읽어 평균으로 추정)"
        >
          {estimating ? "계산 중…" : "예상 토큰"}
        </button>
        <label className="dv-export-ai" title="AI 설정 탭에서 저장한 API 키로 각 메일이 속한 대화 전체를 읽고 요약해 파일에 넣습니다">
          <input type="checkbox" checked={withSummary} onChange={(e) => setWithSummary(e.target.checked)} />
          AI 요약 포함
        </label>
        {sortaReady && (
          <button
            type="button"
            className="dv-preset"
            disabled={!messages || shown.length === 0 || !!summarizing || sortaBusy}
            onClick={() => void runSorta(shown)}
            title={`표시된 메일의 원본(.eml, 첨부 포함)을 다운로드\\${SORTA_FOLDER} 폴더에 저장합니다. Sorta가 이 폴더를 지켜보다가 첨부파일을 꺼내 정해 둔 이름으로 정리합니다.`}
          >
            {sortaBusy ? "보내는 중…" : `Sorta로 보내기 (${shown.length}건)`}
          </button>
        )}
      </div>
      {sortaReady && sortaMsg && (
        <div className="dv-export-status">
          <span className="text-muted">{sortaMsg}</span>
        </div>
      )}
      {estimateMsg && !summarizing && (
        <div className="dv-export-status">
          <span className="text-muted">{estimateMsg}</span>
        </div>
      )}
      {(summarizing || exportMsg || usageMsg) && (
        <div className="dv-export-status">
          {summarizing && (
            <>
              <span>
                요약 중… {summarizing.done}/{summarizing.total}
              </span>
              <button type="button" className="dv-preset" onClick={() => (cancelRef.current = true)}>
                취소
              </button>
            </>
          )}
          {!summarizing && exportMsg && <span className="dv-error-inline">{exportMsg}</span>}
          {!summarizing && usageMsg && <span className="text-muted">{usageMsg}</span>}
        </div>
      )}

      <div className="dv-list">
        {error && <p className="dv-error">{error}</p>}
        {!valid && <div className="dv-empty text-muted">날짜를 선택하세요.</div>}
        {valid && !error && !messages && (
          <div className="dv-empty text-muted">
            불러오는 중…{progress ? ` ${progress.done}/${progress.total}` : ""}
          </div>
        )}
        {stats && (
          <div className="dv-note">
            {stats.total}통 · {(stats.elapsedMs / 1000).toFixed(1)}초
            {stats.total > stats.fetched ? ` · ${stats.total - stats.fetched}통은 저장본 사용` : ""}
            {stats.rateLimitWaitMs > 0 ? ` · Gmail 호출 제한 대기 ${(stats.rateLimitWaitMs / 1000).toFixed(0)}초` : ""}
          </div>
        )}
        {messages && shown.length === 0 && <div className="dv-empty text-muted">해당 기간의 메일이 없습니다.</div>}
        {truncated && (
          <div className="dv-note">
            메일이 많아 최근 {stats ? stats.total.toLocaleString("ko-KR") : "일부"}통까지만 표시합니다. 기간을 좁히거나, 설정 → 고급 설정에서 상한을 늘려 보세요.
          </div>
        )}
        {shown.map((m) => {
          const names = m.peers.map((p) => p.name || p.addr);
          const peerText = names.length
            ? names.slice(0, 2).join(", ") + (names.length > 2 ? ` 외 ${names.length - 2}` : "")
            : "(알 수 없음)";
          const day = toDateStr(new Date(m.timeMs));
          const showDay = isRange && day !== lastDay;
          lastDay = day;
          return (
            <div key={m.messageId}>
              {showDay && <div className="dv-day">{dayHeading(day)}</div>}
              <div
                className={`dv-item ${m.toMe ? "to-me" : ""} ${m.direction === "sent" && m.mine ? "mine-row" : ""}`}
                onClick={() => openThread(m.threadId)}
                title="Gmail에서 열기"
              >
                {/* Mail in Gmail's Sent folder is "mine" only if I sent it myself; a group-delivered copy
                    (List-Id) that Gmail filed under Sent was written by someone else. */}
                <span
                  className={`dv-dir ${m.direction}${m.direction === "sent" ? (m.mine ? " mine" : " other") : ""}`}
                  title={
                    m.direction === "sent"
                      ? m.mine
                        ? "내가 직접 보낸 메일"
                        : "내 주소로 표시됐지만 다른 사람이 보낸 메일"
                      : undefined
                  }
                >
                  {m.direction === "sent" ? (m.mine ? "내가 보냄" : "타인 발송") : "받음"}
                </span>
                <div className="dv-item-body">
                  <div className="dv-item-row">
                    <span className="dv-item-name">{peerText}</span>
                    {m.cc && <span className="text-muted">참조</span>}
                    <span className="dv-item-time">
                      {new Date(m.timeMs).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })}
                    </span>
                    {sortaReady && (
                      <button
                        type="button"
                        className="dv-preset"
                        style={{ marginLeft: 6, padding: "0 8px" }}
                        disabled={sortaBusy}
                        title="이 메일의 원본(.eml, 첨부 포함)을 Sorta로 보냅니다"
                        onClick={(e) => {
                          e.stopPropagation();
                          void runSorta([m]);
                        }}
                      >
                        Sorta
                      </button>
                    )}
                  </div>
                  <div className="dv-item-subject">
                    {groups.length > 0 && (
                      <select
                        className={`dv-group-tag dv-group-pick ${m.threadId in manualGroups ? "manual" : ""}`}
                        value={groupOf(m, groups)}
                        title={
                          m.threadId in manualGroups
                            ? "직접 지정한 그룹 (이 대화 전체에 적용)"
                            : "그룹 변경 (이 대화 전체에 적용)"
                        }
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setThreadGroup(m.threadId, e.target.value)}
                      >
                        {groupNames.map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    )}
                    {groups.length > 0 && m.threadId in manualGroups && (
                      <button
                        type="button"
                        className="dv-group-reset"
                        title="자동 분류로 되돌리기"
                        onClick={(e) => {
                          e.stopPropagation();
                          setThreadGroup(m.threadId, "");
                        }}
                      >
                        ×
                      </button>
                    )}
                    {m.subject}
                    {m.messageId in reads && (
                      <span className={`dv-read ${reads[m.messageId] ? "on" : ""}`}>
                        {reads[m.messageId]
                          ? `열람 추정 ${new Date(reads[m.messageId] as number).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}`
                          : "미열람"}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
