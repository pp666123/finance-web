"use client";

import Link from "@/components/ui/Link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { fmtPct, fmtYi, MARKET_NAME, trendClass } from "@/lib/format";
import { isBackNavigation } from "@/lib/ui/navProgress";
import type { FactorRow } from "@/lib/strategy/factors";
import type { EpsLevelRow, EpsRankRow, RankRow } from "@/lib/data/queries";

type Dir = "asc" | "desc";
const PAGE = 100;

function sortRows<T>(rows: T[], key: keyof T, dir: Dir): T[] {
  const m = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[key] as unknown;
    const y = b[key] as unknown;
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === "number" && typeof y === "number") return (x - y) * m;
    return String(x).localeCompare(String(y), "zh-Hant") * m;
  });
}

/** 點標題切換排序：第一次降冪、再點升冪；空值永遠排最後 */
function useSort<T>(rows: T[], initialKey: keyof T, initialDir: Dir = "desc") {
  const [key, setKey] = useState<keyof T>(initialKey);
  const [dir, setDir] = useState<Dir>(initialDir);
  const [shown, setShown] = useState(PAGE);

  const sorted = useMemo(() => sortRows(rows, key, dir), [rows, key, dir]);

  const toggle = (k: keyof T) => {
    if (k === key) setDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setKey(k);
      setDir(typeof rows[0]?.[k] === "string" ? "asc" : "desc");
    }
    setShown(PAGE);
  };

  return { sorted, key, dir, toggle, shown, setShown };
}

function SortTh<T>({
  k,
  label,
  s,
  left,
}: {
  k: keyof T;
  label: string;
  s: { key: keyof T; dir: Dir; toggle: (k: keyof T) => void };
  left?: boolean;
}) {
  const active = s.key === k;
  return (
    <th
      className={`sortable${left ? " left" : ""}`}
      aria-sort={active ? (s.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button type="button" onClick={() => s.toggle(k)}>
        {label}
        <span className="arrow" aria-hidden>
          {active ? (s.dir === "asc" ? "▲" : "▼") : ""}
        </span>
      </button>
    </th>
  );
}

function More({ total, shown, onMore, onAll }: { total: number; shown: number; onMore: () => void; onAll?: () => void }) {
  if (shown >= total) return null;
  if (onAll) {
    return (
      <div className="more-row">
        <button type="button" className="more" onClick={onMore}>
          顯示更多（還有 {total - shown} 家）
        </button>
        <button type="button" className="more" onClick={onAll}>
          全部顯示（{total} 家）
        </button>
      </div>
    );
  }
  return (
    <button type="button" className="more" onClick={onMore}>
      顯示更多（還有 {total - shown} 家）
    </button>
  );
}

function CompanyCell({ code, name, tag, tagTitle }: { code: string; name: string; tag?: string; tagTitle?: string }) {
  return (
    <td className="left">
      <Link href={`/stock/${code}`}>
        <span className="muted num">{code}</span>&nbsp; {name}
      </Link>
      {tag && <span className="fall-tag" title={tagTitle}>{tag}</span>}
    </td>
  );
}

export function RevenueRankTable({ rows }: { rows: RankRow[] }) {
  const s = useSort(rows, "yoy");
  return (
    <>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th className="rank">#</th>
              <SortTh<RankRow> k="code" label="公司" s={s} left />
              <SortTh<RankRow> k="industry" label="產業" s={s} left />
              <SortTh<RankRow> k="revenue" label="營收（億）" s={s} />
              <SortTh<RankRow> k="mom" label="月增" s={s} />
              <SortTh<RankRow> k="yoy" label="年增" s={s} />
              <SortTh<RankRow> k="cum_yoy" label="累計年增" s={s} />
            </tr>
          </thead>
          <tbody>
            {s.sorted.slice(0, s.shown).map((r, i) => (
              <tr key={r.code}>
                <td className="rank num">{i + 1}</td>
                <CompanyCell code={r.code} name={r.name} />
                <td className="left muted">{r.industry ?? (r.market ? MARKET_NAME[r.market] : "")}</td>
                <td className="num">{fmtYi(r.revenue)}</td>
                <td className={`num ${trendClass(r.mom)}`}>{fmtPct(r.mom, 1)}</td>
                <td className={`num ${trendClass(r.yoy)}`}>{fmtPct(r.yoy, 1)}</td>
                <td className={`num ${trendClass(r.cum_yoy)}`}>{fmtPct(r.cum_yoy, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More total={s.sorted.length} shown={s.shown} onMore={() => s.setShown((n) => n + PAGE)} />
    </>
  );
}

type ScoreRow = Pick<
  FactorRow,
  | "code"
  | "name"
  | "industry"
  | "peer_count"
  | "score_total"
  | "score_value"
  | "score_growth"
  | "score_quality"
  | "score_momentum"
  | "score_chips"
  | "rank_in_industry"
  | "rank_in_market"
  | "profit_falling"
  | "falling_note"
>;

function ScoreCell({ v }: { v: number | null }) {
  return (
    <td className="num">
      {v == null ? (
        <span className="muted">—</span>
      ) : (
        <span className="score-cell">
          <span className="score-bar" aria-hidden>
            <span style={{ width: `${Math.max(2, v)}%` }} />
          </span>
          {Math.round(v)}
        </span>
      )}
    </td>
  );
}

const SCORE_KEYS: (keyof ScoreRow)[] = [
  "code", "industry", "score_total", "score_value", "score_growth", "score_quality", "score_momentum", "score_chips", "rank_in_industry", "rank_in_market",
];

/**
 * 篩選的產業、排序、展開的筆數都記在網址：看完個股回上一頁，或重新整理、加書籤，都會是同一份清單。
 * code：從個股頁點名次進來時，標出並捲到那一檔。
 */
export function ScoreRankTable({ rows }: { rows: ScoreRow[] }) {
  const params = useSearchParams();
  const focus = params.get("code") ?? undefined;
  const industries = useMemo(
    () =>
      [...new Set(rows.map((r) => r.industry).filter((x): x is string => !!x))].sort((a, b) =>
        a.localeCompare(b, "zh-Hant"),
      ),
    [rows],
  );
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v);
      else p.delete(k);
    // 只改網址、不重新載入，也不新增一筆上一頁紀錄
    window.history.replaceState(null, "", `${window.location.pathname}?${p.toString()}`);
  };
  const wanted = params.get("ind") ?? "";
  const ind = industries.includes(wanted) ? wanted : "";
  const wantedKey = params.get("sort") as keyof ScoreRow | null;
  const key = wantedKey && SCORE_KEYS.includes(wantedKey) ? wantedKey : "score_total";
  const dir: Dir = params.get("dir") === "asc" ? "asc" : "desc";
  const filtered = useMemo(() => (ind ? rows.filter((r) => r.industry === ind) : rows), [rows, ind]);
  const sorted = useMemo(() => sortRows(filtered, key, dir), [filtered, key, dir]);
  const s = {
    key,
    dir,
    toggle: (k: keyof ScoreRow) => {
      const d: Dir = k === key ? (dir === "desc" ? "asc" : "desc") : k === "code" || k === "industry" ? "asc" : "desc";
      set({ sort: k === "score_total" ? null : k, dir: d === "asc" ? "asc" : null, n: null });
    },
  };
  const me = focus ? rows.find((r) => r.code === focus) : undefined;
  // 選了產業就整個產業列出來；全市場先列 100 家，要標出的那檔在後面時多列到它為止
  const [initialShown] = useState(() => (me ? rows.indexOf(me) + 20 : 0));
  const shown = ind ? sorted.length : Math.max(Number(params.get("n")) || PAGE, initialShown);
  useEffect(() => {
    if (!focus) return;
    // 等換頁的「捲到最上面」做完再捲過去；按上一頁回來時，瀏覽器會回到離開前的位置，不要再捲
    const t = setTimeout(() => {
      if (!isBackNavigation()) document.getElementById(`rank-${focus}`)?.scrollIntoView({ block: "center" });
    }, 150);
    return () => clearTimeout(t);
  }, [focus]);
  return (
    <>
      <div className="table-filter">
        <label>
          產業
          <select value={ind} onChange={(e) => set({ ind: e.target.value, n: null })}>
            <option value="">全部（{rows.length} 家）</option>
            {industries.map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </label>
        <span>{ind ? `${ind}有評分的 ${filtered.length} 家` : `全市場有評分的 ${rows.length} 家`}</span>
        {me && (
          <span className="rank-me">
            <Link href={`/stock/${me.code}?tab=value`}>← 回到 {me.name}</Link>（同業第 {me.rank_in_industry} 名，全市場第 {me.rank_in_market} 名）
          </span>
        )}
      </div>
      <div className="table-scroll">
        <table className="data score-rank">
          <thead>
            <tr>
              <th className="rank">#</th>
              <SortTh<ScoreRow> k="code" label="公司" s={s} left />
              <SortTh<ScoreRow> k="industry" label="產業" s={s} left />
              <SortTh<ScoreRow> k="score_total" label="綜合" s={s} />
              <SortTh<ScoreRow> k="score_value" label="價值" s={s} />
              <SortTh<ScoreRow> k="score_growth" label="成長" s={s} />
              <SortTh<ScoreRow> k="score_quality" label="品質" s={s} />
              <SortTh<ScoreRow> k="score_momentum" label="動能" s={s} />
              <SortTh<ScoreRow> k="score_chips" label="籌碼" s={s} />
              <SortTh<ScoreRow> k="rank_in_industry" label="同業名次" s={s} />
              <SortTh<ScoreRow> k="rank_in_market" label="全市場名次" s={s} />
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((r, i) => (
              <tr key={r.code} id={`rank-${r.code}`} className={r.code === focus ? "rank-focus" : undefined}>
                <td className="rank num">{i + 1}</td>
                <CompanyCell code={r.code} name={r.name} tag={r.profit_falling === 1 ? "獲利回落" : undefined} tagTitle={r.falling_note ?? undefined} />
                <td className="left muted">{r.industry ?? ""}</td>
                <ScoreCell v={r.score_total} />
                <ScoreCell v={r.score_value} />
                <ScoreCell v={r.score_growth} />
                <ScoreCell v={r.score_quality} />
                <ScoreCell v={r.score_momentum} />
                <ScoreCell v={r.score_chips} />
                <td className="num muted">
                  {r.rank_in_industry == null ? "—" : `${r.rank_in_industry} / ${r.peer_count ?? "?"}`}
                </td>
                <td className="num muted">{r.rank_in_market ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More total={sorted.length} shown={shown} onMore={() => set({ n: String(shown + PAGE) })} onAll={() => set({ n: String(sorted.length) })} />
    </>
  );
}

type EpsRow = EpsRankRow & { growth: number | null };

export function EpsRankTable({ rows }: { rows: EpsRankRow[] }) {
  const data = useMemo<EpsRow[]>(
    () => rows.map((r) => ({ ...r, growth: r.prev ? (r.diff / Math.abs(r.prev)) * 100 : null })),
    [rows],
  );
  const s = useSort(data, "diff");
  const sign = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
  return (
    <>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th className="rank">#</th>
              <SortTh<EpsRow> k="code" label="公司" s={s} left />
              <SortTh<EpsRow> k="industry" label="產業" s={s} left />
              <SortTh<EpsRow> k="prev" label="去年同期" s={s} />
              <SortTh<EpsRow> k="cur" label="今年累計" s={s} />
              <SortTh<EpsRow> k="diff" label="差異（元）" s={s} />
              <SortTh<EpsRow> k="growth" label="成長率" s={s} />
            </tr>
          </thead>
          <tbody>
            {s.sorted.slice(0, s.shown).map((r, i) => (
              <tr key={r.code}>
                <td className="rank num">{i + 1}</td>
                <CompanyCell code={r.code} name={r.name} />
                <td className="left muted">{r.industry ?? ""}</td>
                <td className="num muted">{r.prev.toFixed(2)}</td>
                <td className="num">{r.cur.toFixed(2)}</td>
                <td className={`num ${trendClass(r.diff)}`}>{sign(r.diff)}</td>
                <td className={`num ${trendClass(r.growth)}`}>{fmtPct(r.growth, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More total={s.sorted.length} shown={s.shown} onMore={() => s.setShown((n) => n + PAGE)} />
    </>
  );
}

type EpsLevel = EpsLevelRow & { q_growth: number | null };

/** EPS 排行：預設依近四季 EPS 由高到低 */
export function EpsLevelTable({ rows, period }: { rows: EpsLevelRow[]; period: { year: number; quarter: number } }) {
  const data = useMemo<EpsLevel[]>(
    () =>
      rows.map((r) => ({
        ...r,
        q_growth: r.q_eps_ly != null && r.q_eps_ly !== 0 ? ((r.q_eps - r.q_eps_ly) / Math.abs(r.q_eps_ly)) * 100 : null,
      })),
    [rows],
  );
  const s = useSort(data, "ttm_eps");
  const f2 = (v: number | null) => (v == null ? "—" : v.toFixed(2));
  const q = `${period.year % 100}Q${period.quarter}`;
  return (
    <>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th className="rank">#</th>
              <SortTh<EpsLevel> k="code" label="公司" s={s} left />
              <SortTh<EpsLevel> k="industry" label="產業" s={s} left />
              <SortTh<EpsLevel> k="ttm_eps" label="近四季 EPS" s={s} />
              <SortTh<EpsLevel> k="q_eps" label={`${q} 單季`} s={s} />
              <SortTh<EpsLevel> k="q_growth" label="單季年增" s={s} />
              <SortTh<EpsLevel> k="ytd_eps" label={`${period.year} 累計`} s={s} />
              <SortTh<EpsLevel> k="pe" label="本益比" s={s} />
            </tr>
          </thead>
          <tbody>
            {s.sorted.slice(0, s.shown).map((r, i) => (
              <tr key={r.code}>
                <td className="rank num">{i + 1}</td>
                <CompanyCell code={r.code} name={r.name} />
                <td className="left muted">{r.industry ?? ""}</td>
                <td className={`num ${r.ttm_eps != null && r.ttm_eps < 0 ? "down" : ""}`}>{f2(r.ttm_eps)}</td>
                <td className={`num ${r.q_eps < 0 ? "down" : ""}`}>{f2(r.q_eps)}</td>
                <td className={`num ${trendClass(r.q_growth)}`}>{fmtPct(r.q_growth, 1)}</td>
                <td className="num muted">{f2(r.ytd_eps)}</td>
                <td className="num">{r.pe == null ? "—" : r.pe.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More total={s.sorted.length} shown={s.shown} onMore={() => s.setShown((n) => n + PAGE)} />
    </>
  );
}
