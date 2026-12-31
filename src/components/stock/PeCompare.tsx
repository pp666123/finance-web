import { fmtNum, fmtPct, trendClass } from "@/lib/format";
import type { PeLadder, PeScenario, PeVersion } from "@/lib/data/peNotes";
import { scenarioValues } from "@/components/stock/peFormat";

type Pair<T> = { a?: T; b?: T };

/** 先用 same 配對，剩下的再用 fallback 配對；沒配到的是新增或移除 */
function pair<T>(as: T[], bs: T[], same: (a: T, b: T) => boolean, fallback: (a: T, b: T) => boolean): Pair<T>[] {
  const used = new Set<T>();
  const match = new Map<T, T>();
  for (const test of [same, fallback])
    for (const b of bs) {
      if (match.has(b)) continue;
      const a = as.find((x) => !used.has(x) && test(x, b));
      if (a) {
        used.add(a);
        match.set(b, a);
      }
    }
  return [...bs.map((b) => ({ a: match.get(b), b })), ...as.filter((a) => !used.has(a)).map((a) => ({ a }))];
}

/** 新版文字；有改過的話，上面用刪除線列出舊版 */
function TextDiff({ a, b }: { a?: string; b?: string }) {
  if ((a ?? "") === (b ?? "")) return <>{b || "—"}</>;
  return (
    <>
      {a && <del className="pe-old">{a}</del>}
      {b && <ins className="pe-new">{b}</ins>}
    </>
  );
}

function Tag({ p }: { p: Pair<unknown> }) {
  return p.a && p.b ? null : <span className="pe-tag">{p.b ? "新增" : "移除"}</span>;
}

const mid = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;

function Change({ a, b }: { a: number[] | null; b: number[] | null }) {
  if (!a?.length || !b?.length) return <>—</>;
  const d = Math.round((mid(b) - mid(a)) * 100) / 100;
  if (d === 0) return <span className="muted">不變</span>;
  const pct = mid(a) > 0 ? `（${fmtPct((d / mid(a)) * 100, 1)}）` : "";
  return <span className={trendClass(d)}>{`${d > 0 ? "+" : ""}${fmtNum(d)}${pct}`}</span>;
}

const head = (v: PeVersion) => `第 ${v.no} 版`;

function Scenarios({ a, b }: { a: PeVersion; b: PeVersion }) {
  const rows = pair<PeScenario>(
    a.note.scenarios,
    b.note.scenarios,
    (x, y) => x.label === y.label,
    (x, y) => (x.eps === "ttm" && y.eps === "ttm") || (x.status === "base" && y.status === "base"),
  );
  return (
    <div className="table-scroll">
      <table className="data pe-table">
        <thead>
          <tr>
            <th>評估基準</th>
            <th>{head(a)} EPS／本益比</th>
            <th>{head(b)} EPS／本益比</th>
            <th>EPS 變化</th>
            <th className="left">估值解讀</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const va = p.a && scenarioValues(p.a, a.price, a.ttm_eps);
            const vb = p.b && scenarioValues(p.b, b.price, b.ttm_eps);
            return (
              <tr key={`${p.a?.label}|${p.b?.label}`}>
                <td>
                  <TextDiff a={p.a?.label ?? p.b?.label} b={p.b?.label ?? p.a?.label} />
                  <Tag p={p} />
                </td>
                <td className="num muted">{va ? <>{va.epsText}<small className="pe-src">{va.peText}</small></> : "—"}</td>
                <td className="num">{vb ? <>{vb.epsText}<small className="pe-src">{vb.peText}</small></> : "—"}</td>
                <td className="num"><Change a={va?.eps ?? null} b={vb?.eps ?? null} /></td>
                <td className="left pe-text"><TextDiff a={p.a?.note} b={p.b?.note} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Levels({ a, b }: { a: PeVersion; b: PeVersion }) {
  const la = a.note.ladder;
  const lb = b.note.ladder;
  if (!la && !lb) return null;
  type L = PeLadder["levels"][number];
  const rows = pair<L>(la?.levels ?? [], lb?.levels ?? [], (x, y) => x.pe === y.pe, (x, y) => x.zone === y.zone).sort(
    (x, y) => (x.b ?? x.a)!.pe - (y.b ?? y.a)!.pe,
  );
  const cell = (l: L | undefined, eps: number | undefined) => (l && eps ? `${fmtNum(l.pe, 1)} 倍／${fmtNum(l.pe * eps, 1)} 元` : "—");
  return (
    <>
      <p className="pe-intro">
        位階對照的基準 EPS：{la ? `${fmtNum(la.eps)} 元` : "無"} → {lb ? `${fmtNum(lb.eps)} 元` : "無"}
      </p>
      <div className="table-scroll">
        <table className="data pe-table">
          <thead>
            <tr>
              <th>{head(a)} 位階</th>
              <th>{head(b)} 位階</th>
              <th>股價變化</th>
              <th className="left">位階定義</th>
              <th className="left">對應操作錨點</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={`${p.a?.pe}|${p.b?.pe}`}>
                <td className="num muted">{cell(p.a, la?.eps)}</td>
                <td className="num">
                  {cell(p.b, lb?.eps)}
                  <Tag p={p} />
                </td>
                <td className="num">
                  <Change a={p.a && la ? [p.a.pe * la.eps] : null} b={p.b && lb ? [p.b.pe * lb.eps] : null} />
                </td>
                <td className="left"><TextDiff a={p.a?.zone} b={p.b?.zone} /></td>
                <td className="left pe-text"><TextDiff a={p.a?.anchor} b={p.b?.anchor} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** a 是較舊的版本，b 是較新的 */
export default function PeCompare({ a, b }: { a: PeVersion; b: PeVersion }) {
  const same = JSON.stringify([a.note.scenarios, a.note.ladder]) === JSON.stringify([b.note.scenarios, b.note.ladder]);
  return (
    <section className="panel section" aria-labelledby="pc-h">
      <div className="panel-head">
        <h2 id="pc-h">
          版本比對：{head(a)} → {head(b)}
        </h2>
        <span className="sub">
          各用存檔時的收盤價計算：{fmtNum(a.price)} 元（{a.price_date ?? "—"}）→ {fmtNum(b.price)} 元（{b.price_date ?? "—"}）
        </span>
      </div>
      {same && <p className="pe-intro">兩個版本的筆記內容相同。</p>}
      <Scenarios a={a} b={b} />
      <Levels a={a} b={b} />
    </section>
  );
}
