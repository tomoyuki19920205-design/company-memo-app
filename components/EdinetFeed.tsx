"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalize, points, pdfUrl, type FeedItem, type Investor } from "@/lib/edinet/model";
import { conditions } from "@/lib/edinet/signals";
import { official } from "@/lib/edinet/tob";
import { filterInvestors, type Criteria } from "@/lib/edinet/feed";
import { audioManager } from "@/lib/tdnet-alerts/audio";

const stamp = (date?: string) =>
  date
    ? new Date(date).toLocaleString("ja-JP", {
        timeZone: "Asia/Tokyo",
        dateStyle: "short",
        timeStyle: "short",
      })
    : "未取得";
async function post(body: unknown) {
  const res = await fetch("/api/edinet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "氏名・別名またはコードが登録済みです"
        : res.status === 400
          ? "入力内容と重複を確認してください"
          : "保存できませんでした",
    );
}
export function useInvestors(
  enabled: boolean,
  search: string,
  filter: string,
  since?: string,
  until?: string,
  sound = false,
) {
  const [criteria, setCriteria] = useState<Criteria>({});
  const [data, setData] = useState<{ key: string; items: FeedItem[] }>({ key: "", items: [] });
  const [error, setError] = useState("");
  const [available, setAvailable] = useState(false);
  const [refresh, reload] = useState(0);
  const started = useRef(Date.now());
  const generation = useRef(0);
  const params = new URLSearchParams();
  if (since) params.set("since", since);
  if (until) params.set("until", until);
  const key = params.toString();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let busy = false;
    async function load() {
      if (busy || document.hidden) return;
      busy = true;
      const revision = generation.current;
      try {
        const res = await fetch("/api/edinet?" + key, { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw Error();
        const { disabled, items } = await res.json();
        if (controller.signal.aborted || revision !== generation.current) return;
        setAvailable(!disabled);
        setError("");
        setData({ key, items });
        if (sound)
          for (const event of items) {
            const stamp = Date.parse(event.detected);
            if (stamp > started.current && !event.is_read) void audioManager.playNotification(event.id);
          }
        started.current = Date.now();
      } catch {
        if (!controller.signal.aborted) setError("投資家通知を更新できませんでした");
      } finally {
        busy = false;
      }
    }
    void load();
    const timer = setInterval(load, 60000);
    window.addEventListener("online", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("online", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [key, enabled, refresh, sound]);
  const flag = useCallback(async (item: FeedItem, field: "is_read" | "is_starred", value: boolean) => {
    generation.current++;
    try {
      await post({ action: "flag", id: item.id.slice(7), field, value });
      generation.current++;
      setData((d) => ({
        ...d,
        items: d.items.map((r) => (r.id === item.id ? { ...r, [field]: value } : r)),
      }));
      setError("");
    } catch {
      setError("既読・スターを保存できませんでした");
    }
  }, []);
  const items = useMemo(
    () =>
      enabled && data.key === key
        ? filterInvestors(data.items, search, filter, filter === "investor" ? criteria : {})
        : [],
    [enabled, data, key, search, filter, criteria],
  );
  return {
    items,
    filters: <InvestorFilters value={criteria} change={setCriteria} />,
    available,
    error: enabled ? error : "",
    flag,
    retry: () => reload((n) => n + 1),
  };
}

const categories = { individual: "個人", activist: "アクティビスト", other: "その他" };
function InvestorFilters({ value, change }: { value: Criteria; change: (v: Criteria) => void }) {
  return (
    <div className="investor-line investor-filters">
      {(
        [
          ["category", "区分", categories],
          ["priority", "優先度", { S: "S", A: "A", B: "B" }],
          ["signal", "条件", conditions],
        ] as const
      ).map(([key, label, options]) => (
        <select
          aria-label={"投資家の" + label}
          key={key}
          value={value[key] ?? ""}
          onChange={(e) => change({ ...value, [key]: e.target.value })}
        >
          <option value="">{label}すべて</option>
          {Object.entries(options).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      ))}
    </div>
  );
}

type Flag = ReturnType<typeof useInvestors>["flag"];
export function InvestorCard({
  item,
  onOpen,
  flag,
  isNew,
  selected,
  detail,
}: {
  item: FeedItem;
  onOpen?: () => void;
  flag: Flag;
  isNew?: boolean;
  selected?: boolean;
  detail?: boolean;
}) {
  const p = item.payload;
  const delta = p.previous != null && p.pct != null ? points(p.pct, p.previous) : null;
  const read = () => {
    if (!item.is_read) void flag(item, "is_read", true);
  };
  const title = item.ticker + " " + item.company;
  return (
    <article
      className={"investor-card" + (selected ? " chosen" : "") + (item.is_read ? " seen" : "")}
      data-investor-id={item.id}
    >
      <div className="investor-line">
        <strong>
          EDINET・{p.parent ? "訂正／" : ""}
          {p.label}
        </strong>
        <time dateTime={item.submitted}>{stamp(item.submitted)} 提出</time>
        {isNew && <b className="new-badge">NEW</b>}
        <button
          type="button"
          aria-label="スター"
          aria-pressed={item.is_starred}
          onClick={() => void flag(item, "is_starred", !item.is_starred)}
        >
          {item.is_starred ? "★" : "☆"}
        </button>
        <button type="button" onClick={() => void flag(item, "is_read", !item.is_read)}>
          {item.is_read ? "未読にする" : "既読にする"}
        </button>
      </div>
      <div className="investor-line">
        {onOpen ? (
          <button
            className="investor-company"
            onClick={() => {
              read();
              onOpen();
            }}
          >
            {title}
          </button>
        ) : (
          <a className="investor-company" onClick={read} href={"/?ticker=" + encodeURIComponent(item.ticker)}>
            {title}
          </a>
        )}
        <span>
          {p.priority && <b className="investor-priority">{p.priority}</b>} {p.name}
        </span>
        {(!p.members?.length || (p.members.length === 1 && p.members[0].name === p.name)) &&
          p.label !== "大株主欄から外れる" && (
            <b>
              {p.pct == null ? (
                "比率未確認"
              ) : (
                <>
                  {p.previous != null ? p.previous + "% → " : ""}
                  {p.pct}% {delta && "（" + delta + "）"}
                </>
              )}
            </b>
          )}
      </div>
      <div className="investor-line">
        {(p.members ?? [])
          .filter((m) => m.name !== p.name)
          .map((m) => (
            <span key={m.id}>
              {m.name}{" "}
              {m.off
                ? "圏外"
                : m.pct == null
                  ? "比率未確認"
                  : (m.previous != null ? m.previous + "% → " : "") +
                    m.pct +
                    "%" +
                    (m.previous ? "（" + points(m.pct, m.previous) + "）" : "")}
              {p.members!.length > 1 && m.shares && " ・ " + BigInt(m.shares).toLocaleString("ja-JP") + "株"}
            </span>
          ))}
        {(p.members?.length ?? 0) < 2 && p.rank != null && <span>第{p.rank}位</span>}
        {(p.members?.length ?? 0) < 2 && p.shares != null && (
          <span>{BigInt(p.shares).toLocaleString("ja-JP")}株</span>
        )}
        {p.date && (
          <span>
            {p.kind === "major" ? "基準日" : "報告義務発生日"} {p.date}
          </span>
        )}
        {p.total != null && (
          <span>
            共同保有合計 {p.previousTotal && p.previousTotal + "% → "}
            {p.total}% {p.previousTotal && points(p.total, p.previousTotal)}
          </span>
        )}
        <a target="_blank" rel="noopener noreferrer" href={pdfUrl(p.doc)}>
          原文 ↗
        </a>
      </div>
      <div className="investor-line">
        {p.labels?.map((label) => (
          <strong className="investor-reason" key={label}>
            {label}
          </strong>
        ))}
        {!!p.signals?.some((s) => ["mixed", "multi", "individuals"].includes(s)) &&
          p.peers?.map((v) => (
            <span key={v.id}>
              {v.name} {v.pct == null ? "比率未確認" : v.pct + "%"} ・ {v.date}（
              {v.date === p.date ? "同一基準日" : "異なる時点の開示"}）
            </span>
          ))}
        {p.kind !== "major" &&
          (!p.tob?.length ? (
            <span>TOB公表確認なし</span>
          ) : (
            p.tob.map((o) => (
              <span key={o.url}>
                {o.buyer} ・ {o.label}
                {o.later ? "（後日判明）" : ""}
              </span>
            ))
          ))}
      </div>
      <details open={detail || undefined}>
        <summary>書類と照合根拠</summary>
        <p>
          {p.title}（{p.doc}）／{p.class}／{p.method}
          {p.method === "氏名一致" ? "・同姓同名の可能性あり" : ""}
        </p>
        {p.parent && (
          <p>
            訂正元{" "}
            <a target="_blank" rel="noopener noreferrer" href={pdfUrl(p.parent)}>
              {p.parent}
            </a>
            　 訂正前 {p.before != null ? p.before + "%" : "未確認"} → 訂正後{" "}
            {p.pct != null ? p.pct + "%" : "未確認"}
          </p>
        )}
        {p.members?.map((m) => (
          <section key={m.id}>
            <b>
              {m.name} {m.code} ・ {m.method}
            </b>{" "}
            {m.source && m.source !== m.name && "原文 " + m.source}
            {m.method === "氏名一致" && "（同姓同名の可能性あり）"}
            <div>
              {m.off
                ? "大株主欄から外れる"
                : m.pct == null
                  ? "比率未確認"
                  : (m.previous ? m.previous + "% → " : "") +
                    m.pct +
                    "% " +
                    (m.previous ? points(m.pct, m.previous) : "")}
              {m.shares && " ・ " + BigInt(m.shares).toLocaleString("ja-JP") + "株"}{" "}
              {m.rank && "第" + m.rank + "位"}
            </div>
            {m.previousPurpose && (
              <p>
                前回 {m.previousDoc}　{m.previousPurpose}
              </p>
            )}
            {(m.purpose || m.proposal) && (
              <p>
                今回 {p.doc}　{m.purpose} {m.proposal}
              </p>
            )}
          </section>
        ))}
        {p.total && (
          <p>
            共同保有合計は書類記載値で、監視対象外の保有者を含む場合があります。
            {p.totalBasis && "比較元 " + p.totalBasis}
            {p.scopeChanged && "構成の変更または比較根拠不足"}
          </p>
        )}
        {p.peers?.map((o) => (
          <p key={o.id}>
            {o.name} ・ {o.date === p.date ? "同一基準日" : "異なる時点の開示"} {o.date}{" "}
            {o.pct == null ? "比率未確認" : o.pct + "%"}（{o.doc}）
          </p>
        ))}
        {p.tob?.map((o) => (
          <p key={o.url}>
            {o.buyer} ・ {o.state}　{stamp(o.at)} JST　
            {official(o.url) && (
              <a target="_blank" rel="noopener noreferrer" href={official(o.url)}>
                公表原文
              </a>
            )}
            <br />
            初回5%超の報告義務発生日 {p.entry ?? "不明"} {p.entryDoc} ・ {o.label}
            {o.later &&
              "　後日判明 " +
                stamp(o.later) +
                " JST（通知時 " +
                (p.initialTob?.map((v) => v.label).join("、") || "TOB公表確認なし") +
                "）"}
          </p>
        ))}
        {p.basis && <p>前回比較　{p.basis}</p>}
        {p.reason && <p>提出事由　{p.reason}</p>}
        <p>検出 {stamp(item.detected)} JST</p>
        EDINETの開示資料をCompany Viewerが抽出・加工　
        <a
          href="https://disclosure2dl.edinet-fsa.go.jp/guide/static/disclosure/WZEK0030.html"
          target="_blank"
          rel="noopener noreferrer"
        >
          利用規約
        </a>
        　
        <a
          href="https://www.digital.go.jp/resources/open_data/public_data_license_v1.0"
          target="_blank"
          rel="noopener noreferrer"
        >
          PDL 1.0
        </a>
      </details>
    </article>
  );
}

type Health = {
  tob_checked?: string;
  tob_issue?: string;
  last_list?: string;
  last_processed?: string;
  issue?: string;
  problem?: string;
  oldest?: string;
  pending: number;
  review: number;
  conflicts?: string[];
  running: boolean;
  retry_at?: string;
};
const reasons: Record<string, string> = {
  auth: "API認証エラー",
  rate: "取得制限",
  network: "通信障害",
  invalid: "不正な応答",
  review: "本文を確認",
  issuer: "銘柄の特定不可",
  parent: "訂正元の確認待ち",
  ratio: "比率未確認",
  purpose: "保有目的の原文を確認",
  database: "DB処理の失敗",
};
const blank = {
  category: "individual" as NonNullable<Investor["category"]>,
  priority: null as Investor["priority"],
  is_group: false,
  group_id: null as string | null,
  id: "",
  name: "",
  code: "",
  aliases: "",
  status: "active" as Investor["status"],
};
export function InvestorManager() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ people: Investor[]; admin: boolean; health: Health }>();
  const [query, setQuery] = useState("");
  const [record, setRecord] = useState(blank);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const res = await fetch("/api/edinet?manage=1", { cache: "no-store" });
      if (!res.ok) throw Error();
      setState(await res.json());
    } catch {
      setMessage("共有設定を読み込めませんでした");
    }
  }
  async function save(person: Partial<Investor>) {
    setBusy(true);
    setMessage("");
    try {
      await post({ action: "save", ...person });
      setRecord(blank);
      setMessage("保存しました");
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const groups = state?.people.filter((i) => i.is_group) ?? [];
  const targets = state?.people.filter((i) => !i.group_id) ?? [];
  const enabled = (p: Investor) =>
    p.status === "active" &&
    (!p.group_id || groups.some((g) => g.id === p.group_id && g.status === "active"));
  const identities = state?.people.filter((p) => !p.is_group && enabled(p)) ?? [];
  const h = state?.health;
  const problem = h?.issue || h?.problem;
  const age = h?.last_list ? Math.floor((Date.now() - Date.parse(h.last_list)) / 60000) : null;
  return (
    <>
      <button
        className="investor-manage"
        onClick={() => {
          dialog.current?.showModal();
          void load();
        }}
      >
        投資家管理
      </button>
      <dialog ref={dialog} className="investor-dialog" aria-label="投資家管理">
        <div className="investor-line">
          <h2>投資家管理</h2>
          <strong>共有設定</strong>
          <button onClick={() => dialog.current?.close()}>閉じる</button>
        </div>
        {h && (
          <section>
            <div>
              {h.running ? "監視設定オン" : "監視停止中"} ／ {state?.admin ? "管理者" : "閲覧のみ"}
            </div>
            <div>
              {
                targets.filter(
                  (p) => enabled(p) && (!p.is_group || identities.some((i) => i.group_id === p.id)),
                ).length
              }
              対象 ・ {identities.length}名義を監視中
            </div>
            <div>
              TOB照合 {stamp(h.tob_checked)} {h.tob_issue && "取得失敗・再試行待ち"}
            </div>
            一覧取得 {stamp(h.last_list)} ・ 本文成功 {stamp(h.last_processed)} JST
            <br />
            {h.running && (
              <div>{age === null ? "未稼働または初回取得待ち" : "一覧取得から " + age + "分経過"}</div>
            )}
            未処理 {h.pending}件 ・ 要確認 {h.review}件
            {h.oldest &&
              " ・ 最長 " + Math.max(0, Math.floor((Date.now() - Date.parse(h.oldest)) / 60000)) + "分待ち"}
            {!!h.conflicts?.length && (
              <div role="alert">
                初期登録を保留しています。氏名・コード・履歴を確認してください（{h.conflicts.join("、")}）
              </div>
            )}
            {problem && (
              <div role="alert">
                {reasons[problem] ?? "要確認"} {h.retry_at && "再試行 " + stamp(h.retry_at)}
              </div>
            )}
            <button onClick={() => void load()}>更新</button>
          </section>
        )}
        <p role="status">{message}</p>
        {state?.admin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save({
                ...record,
                id: record.id || undefined,
                code: record.code.trim().toUpperCase() || null,
                aliases: record.aliases
                  .split(/[,、\n]/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              });
            }}
          >
            {!record.id && (
              <label>
                登録単位
                <select
                  value={record.is_group ? "group" : "member"}
                  onChange={(e) =>
                    setRecord({
                      ...blank,
                      is_group: e.target.value === "group",
                      category: e.target.value === "group" ? "activist" : "individual",
                    })
                  }
                >
                  <option value="member">名義</option>
                  <option value="group">グループ</option>
                </select>
              </label>
            )}
            {!record.is_group && (
              <label>
                所属グループ
                <select
                  value={record.group_id ?? ""}
                  onChange={(e) => setRecord({ ...record, group_id: e.target.value || null })}
                >
                  <option value="">単独</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!record.group_id && (
              <div className="investor-line">
                <label>
                  区分
                  <select
                    value={record.category}
                    onChange={(e) =>
                      setRecord({ ...record, category: e.target.value as typeof record.category })
                    }
                  >
                    {Object.entries(categories).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  優先度
                  <select
                    value={record.priority ?? ""}
                    onChange={(e) =>
                      setRecord({ ...record, priority: (e.target.value as typeof record.priority) || null })
                    }
                  >
                    <option value="">なし</option>
                    {["S", "A", "B"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <label>
              {record.is_group ? "グループ名" : "氏名・法人名"}
              <input
                required
                value={record.name}
                maxLength={160}
                onChange={(e) => setRecord({ ...record, name: e.target.value })}
              />
            </label>
            {!record.is_group && (
              <>
                <label>
                  EDINETコード（任意）
                  <input
                    value={record.code}
                    placeholder="E00000"
                    onChange={(e) => setRecord({ ...record, code: e.target.value })}
                  />
                </label>
                <label>
                  別名（任意・読点区切り）
                  <input
                    value={record.aliases}
                    onChange={(e) => setRecord({ ...record, aliases: e.target.value })}
                  />
                </label>
              </>
            )}
            <div>
              <button disabled={busy} type="submit">
                {record.id ? "変更を保存" : "追加"}
              </button>
              {record.id && (
                <button type="button" onClick={() => setRecord(blank)}>
                  キャンセル
                </button>
              )}
            </div>
          </form>
        )}
        <label>
          登録済みの投資家を検索
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {state &&
          targets
            .flatMap((t) => [t, ...state.people.filter((p) => p.group_id === t.id)])
            .filter((p) =>
              [p.name, p.code ?? "", ...p.aliases, groups.find((g) => g.id === p.group_id)?.name ?? ""].some(
                (v) => normalize(v).toUpperCase().includes(normalize(query).toUpperCase()),
              ),
            )
            .map((p) => (
              <div className="investor-line" key={p.id}>
                <span>
                  {p.group_id ? "↳ " : p.priority ? p.priority + " ｜ " : ""}
                  {p.name} {p.is_group ? "グループ" : (p.code ?? "氏名一致")} ・{" "}
                  {enabled(p) ? "監視中" : p.status === "active" ? "グループ停止中" : "停止中"}{" "}
                  {!p.group_id && categories[p.category ?? "individual"]}
                </span>
                {state.admin && (
                  <>
                    <button
                      disabled={busy}
                      onClick={() =>
                        setRecord({
                          ...blank,
                          ...p,
                          category: p.category ?? "individual",
                          group_id: p.group_id ?? null,
                          is_group: !!p.is_group,
                          code: p.code ?? "",
                          aliases: p.aliases.join("、"),
                        })
                      }
                    >
                      編集
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => void save({ ...p, status: p.status === "active" ? "paused" : "active" })}
                    >
                      {p.status === "active" ? "停止" : "再開"}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            p.name +
                              " を全利用者の共有監視から削除しますか？ 過去の通知と既読履歴は残ります。",
                          )
                        )
                          void save({ ...p, status: "deleted" });
                      }}
                    >
                      削除
                    </button>
                  </>
                )}
              </div>
            ))}
      </dialog>
    </>
  );
}
