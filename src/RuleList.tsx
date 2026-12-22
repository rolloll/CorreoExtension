import { useEffect, useMemo, useState } from "react";
import type { LabelOut } from "./types";
import { deleteFilter, listAddressFilters, replaceFilterAddress, type AddressFilter } from "./gmail/api";
import { addPastRule, loadPastRules, removePastRule } from "./ruleHistory";
import { IconEdit, IconTrash } from "./icons";

interface Row {
  key: string;
  who: "from" | "to";
  address: string;
  labelId: string;
  labelName: string;
  notes: string[];
  // Gmail filters behind this row (none: a rule that only touched existing mail)
  filters: Pick<AddressFilter, "id" | "field">[];
  past: boolean;
  solo: boolean;
}

const NO_LABEL = "(라벨 없음)";

// Every sender / recipient address that has been given a label: Gmail's own
// filters (also ones made in Gmail), plus Correo's rules that made no filter.
async function loadRows(labels: LabelOut[]): Promise<Row[]> {
  const [filters, past] = await Promise.all([listAddressFilters(), loadPastRules()]);
  const names = new Map(labels.map((l) => [l.id, l.name]));
  const rows = new Map<string, Row>();
  const add = (who: Row["who"], address: string, labelId: string, notes: string[]): Row | undefined => {
    const labelName = labelId ? names.get(labelId) : NO_LABEL; // skips system labels and deleted ones
    if (!labelName) return;
    const key = `${who}|${address.toLowerCase()}|${labelId}`;
    let row = rows.get(key);
    if (!row) {
      row = { key, who, address, labelId, labelName, notes, filters: [], past: false, solo: false };
      rows.set(key, row);
    }
    return row;
  };
  for (const f of filters) {
    const notes = [...(f.archive ? ["받은편지함 건너뜀"] : []), ...(f.extra ? ["다른 조건 있음"] : [])];
    const own = f.labelIds.filter((id) => names.has(id));
    for (const id of own.length ? own : f.archive ? [""] : []) {
      add(f.who, f.address, id, notes)?.filters.push({ id: f.id, field: f.field });
    }
  }
  for (const p of past) {
    const row = add(p.who, p.address, p.labelId, ["기존 메일에만 적용", ...(p.solo ? ["단독 수신"] : [])]);
    if (row) Object.assign(row, { past: true, solo: p.solo });
  }
  return [...rows.values()].sort(
    (a, b) => a.labelName.localeCompare(b.labelName) || a.who.localeCompare(b.who) || a.address.localeCompare(b.address),
  );
}

export default function RuleList({ labels }: { labels: LabelOut[] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [who, setWho] = useState<"all" | "from" | "to">("all");
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0); // bumped to read the rules again
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null);
  const [deleting, setDeleting] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stale = false;
    loadRows(labels).then(
      (r) => {
        if (stale) return;
        setRows(r);
      },
      (e) => !stale && setError(String(e)),
    );
    return () => {
      stale = true;
    };
  }, [labels, version]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setEditing(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setDeleting(null);
      setBusy(false);
      setVersion((v) => v + 1);
    }
  }

  const remove = (r: Row) =>
    run(async () => {
      for (const f of r.filters) await deleteFilter(f.id);
      await removePastRule(r);
    });

  function save(r: Row, typed: string) {
    const address = typed.trim().toLowerCase();
    if (busy) return;
    if (!address || address === r.address.toLowerCase()) return setEditing(null);
    if (/\s/.test(address) && !/\s/.test(r.address)) return setError("주소에는 공백을 넣을 수 없습니다.");
    void run(async () => {
      for (const f of r.filters) await replaceFilterAddress(f.id, f.field, r.who, r.address, address);
      if (r.past) {
        await removePastRule(r);
        await addPastRule({ who: r.who, address, labelId: r.labelId, solo: r.solo });
      }
    });
  }

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) =>
        (who === "all" || r.who === who) &&
        (!q || r.address.toLowerCase().includes(q) || r.labelName.toLowerCase().includes(q)),
    );
  }, [rows, who, query]);

  const byLabel = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const r of shown) map.set(r.labelName, [...(map.get(r.labelName) ?? []), r]);
    return [...map];
  }, [shown]);

  return (
    <>
      <div className="lb-list-head">
        <div className="seg lb-seg">
          {(
            [
              ["all", "전체"],
              ["from", "보낸 사람"],
              ["to", "받는 사람"],
            ] as const
          ).map(([value, text]) => (
            <label key={value} className="seg-opt">
              <input type="radio" name="lb-list-who" checked={who === value} onChange={() => setWho(value)} />
              {text}
            </label>
          ))}
        </div>
        <input
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="주소, 도메인, 라벨 이름 검색"
          aria-label="규칙 검색"
        />
        {rows && <div className="lb-hint">{shown.length}건 · 라벨 {byLabel.filter(([n]) => n !== NO_LABEL).length}개</div>}
      </div>
      <div className="lb-tidy-scroll">
        {error && <div className="lb-order-msg err">{error}</div>}
        {!rows && !error && <p className="text-muted lb-list-empty">불러오는 중…</p>}
        {rows && shown.length === 0 && (
          <p className="text-muted lb-list-empty">
            {rows.length === 0 ? "라벨을 지정한 주소가 아직 없습니다." : "조건에 맞는 항목이 없습니다."}
          </p>
        )}
        {byLabel.map(([labelName, items]) => (
          <div key={labelName}>
            <div className="lb-list-label">
              {labelName} <span className="text-muted">({items.length})</span>
            </div>
            {items.map((r) => (
              <div key={r.key} className="lb-list-item">
                <span className="lb-list-who">{r.who === "from" ? "보낸 사람" : "받는 사람"}</span>
                {editing?.key === r.key ? (
                  <>
                    <input
                      className="input lb-rename-input"
                      autoFocus
                      value={editing.value}
                      disabled={busy}
                      onChange={(e) => setEditing({ key: r.key, value: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") save(r, editing.value);
                        else if (e.key === "Escape") setEditing(null);
                      }}
                      aria-label="주소"
                    />
                    <button className="btn btn-primary" disabled={busy} onClick={() => save(r, editing.value)}>
                      {busy ? "저장 중…" : "저장"}
                    </button>
                    <button className="btn btn-secondary" disabled={busy} onClick={() => setEditing(null)}>
                      취소
                    </button>
                  </>
                ) : (
                  <>
                    <span className="lb-list-address">{r.address}</span>
                    {r.notes.length > 0 && <span className="lb-list-notes">{r.notes.join(" · ")}</span>}
                    <span className="lb-list-actions">
                      <button
                        className="btn btn-ghost btn-icon"
                        title="주소 수정"
                        disabled={busy}
                        onClick={() => setEditing({ key: r.key, value: r.address })}
                      >
                        <IconEdit />
                      </button>
                      <button className="btn btn-ghost btn-icon" title="삭제" disabled={busy} onClick={() => setDeleting(r)}>
                        <IconTrash />
                      </button>
                    </span>
                  </>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
      {deleting && (
        <div className="dialog-backdrop">
          <div className="dialog">
            <div className="dialog-title">"{deleting.address}" 규칙 삭제</div>
            <div className="dialog-body">
              {!deleting.labelId
                ? "Gmail 필터를 삭제합니다. 앞으로 오는 메일은 받은편지함을 건너뛰지 않습니다."
                : deleting.filters.length > 0
                ? `Gmail 필터를 삭제합니다. 앞으로 오는 메일에는 "${deleting.labelName}" 라벨이 붙지 않습니다.`
                : "목록에서 이 기록을 지웁니다."}
              {deleting.notes.includes("다른 조건 있음") && " 이 필터에 함께 들어 있는 다른 조건과 동작도 같이 삭제됩니다."}
              {" 이미 처리된 메일은 그대로입니다."}
            </div>
            <div className="dialog-actions">
              <button className="btn btn-secondary" disabled={busy} onClick={() => setDeleting(null)}>
                취소
              </button>
              <button className="btn btn-primary" disabled={busy} onClick={() => void remove(deleting)}>
                {busy ? "삭제 중…" : "삭제"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
