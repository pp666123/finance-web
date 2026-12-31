import type { ChipMetric, ChipVersion, Light } from "@/lib/data/chipVerdict";
import { Lamp, NAME } from "@/components/stock/Lamp";
import { TextDiff } from "@/components/stock/NoteVersions";
import { fmtNum } from "@/lib/format";

const RANK: Record<Light, number> = { red: 0, yellow: 1, green: 2 };

function LightChange({ a, b }: { a?: Light; b?: Light }) {
  if (!a || !b) return <>{b ? "新增" : "移除"}</>;
  if (a === b) return <span className="muted">不變</span>;
  return <b>{RANK[b] > RANK[a] ? "轉好" : "轉差"}</b>;
}

const LightCell = ({ l }: { l?: Light }) =>
  l ? <span className="cvd-result"><Lamp light={l} />{NAME[l]}</span> : <>—</>;

const metricText = (m?: ChipMetric) =>
  m ? (
    <>
      {m.value}
      {m.date && <span className="cvd-date">{m.date}</span>}
      {m.detail && <small className="pe-src">{m.detail}</small>}
    </>
  ) : (
    <>—</>
  );

const overall = ({ note: n }: ChipVersion) => `${n.title}${n.tagline ? `（${n.tagline}）` : ""}：${n.summary}`;

/** a 是較舊的版本，b 是較新的 */
export default function ChipCompare({ a, b }: { a: ChipVersion; b: ChipVersion }) {
  const titles = [...new Set([...b.note.dimensions, ...a.note.dimensions].map((d) => d.title))];
  const dims = titles.map((t) => ({ t, x: a.note.dimensions.find((d) => d.title === t), y: b.note.dimensions.find((d) => d.title === t) }));
  const changed = dims.filter((d) => d.x?.light !== d.y?.light).length;
  return (
    <section className="panel section" aria-labelledby="cc-h">
      <div className="panel-head">
        <h2 id="cc-h">
          版本比對：第 {a.no} 版 → 第 {b.no} 版
        </h2>
        <span className="sub">
          {changed ? `${changed} 個維度的燈號改變` : "四個維度的燈號都沒有改變"}；收盤價 {fmtNum(a.price)}（{a.price_date ?? "—"}）→ {fmtNum(b.price)}（{b.price_date ?? "—"}）
        </span>
      </div>
      {a.note.criteria !== b.note.criteria && (
        <p className="notice pe-notice">兩版用的判定標準不同，燈號改變可能是因為標準換了，不一定是籌碼有變化。</p>
      )}
      <div className="table-scroll">
        <table className="data pe-table cvd-cmp">
          <thead>
            <tr>
              <th>維度</th>
              <th className="left">第 {a.no} 版</th>
              <th className="left">第 {b.no} 版</th>
              <th className="left">變化</th>
              <th className="left">判定理由與解讀</th>
            </tr>
          </thead>
          <tbody>
            <tr className="pe-base">
              <td><b>整體判定</b></td>
              <td className="left"><LightCell l={a.note.light} /></td>
              <td className="left"><LightCell l={b.note.light} /></td>
              <td className="left"><LightChange a={a.note.light} b={b.note.light} /></td>
              <td className="left pe-text"><TextDiff a={overall(a)} b={overall(b)} /></td>
            </tr>
            {dims.map(({ t, x, y }) => (
              <tr key={t}>
                <td>{t}</td>
                <td className="left"><LightCell l={x?.light} /></td>
                <td className="left"><LightCell l={y?.light} /></td>
                <td className="left"><LightChange a={x?.light} b={y?.light} /></td>
                <td className="left pe-text"><TextDiff a={x && (x.reason ?? x.reading)} b={y && (y.reason ?? y.reading)} /></td>
              </tr>
            ))}
            {(a.note.monitor || b.note.monitor) && (
              <tr>
                <td>動態預警</td>
                <td className="left"><LightCell l={a.note.monitor?.light} /></td>
                <td className="left"><LightCell l={b.note.monitor?.light} /></td>
                <td className="left"><LightChange a={a.note.monitor?.light} b={b.note.monitor?.light} /></td>
                <td className="left pe-text"><TextDiff a={a.note.monitor?.reason} b={b.note.monitor?.reason} /></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <details className="table-toggle">
        <summary>看每個數字的變化</summary>
        <div className="table-scroll">
          <table className="data pe-table">
            <thead>
              <tr>
                <th>項目</th>
                <th className="left">第 {a.no} 版</th>
                <th className="left">第 {b.no} 版</th>
              </tr>
            </thead>
            {dims.map(({ t, x, y }) => (
              <tbody key={t}>
                <tr className="cvd-sep"><td colSpan={3}>{t}</td></tr>
                {[...new Set([...(y?.metrics ?? []), ...(x?.metrics ?? [])].map((m) => m.label))].map((l) => {
                  const ma = x?.metrics.find((m) => m.label === l);
                  const mb = y?.metrics.find((m) => m.label === l);
                  const same = ma?.value === mb?.value && ma?.date === mb?.date;
                  return (
                    <tr key={l}>
                      <td>{l}</td>
                      <td className="left num muted">{metricText(ma)}</td>
                      <td className={`left num${same ? " muted" : ""}`}>{metricText(mb)}</td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      </details>
    </section>
  );
}
