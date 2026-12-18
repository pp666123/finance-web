/** 個股籌碼分析：籌碼特性、急跌後的反應（只用這檔自己的資料） */
import type { Group, StockChipAnalysis } from "@/lib/signals/chipProfile";
import Info from "@/components/ui/Info";
import { md, pct, rate, tone, zhang } from "./strategy/format";

function Tile({ label, value, note, info }: { label: string; value: string; note: string; info: string }) {
  return (
    <div className="cs-tile">
      <span className="cs-tile-l">
        {label}
        <Info label={label} text={info} />
      </span>
      <b>{value}</b>
      <small>{note}</small>
    </div>
  );
}

export function ChipProfileView({ a }: { a: StockChipAnalysis }) {
  return (
    <>
      <ul className="cs-verdict">
        {a.verdict.map((v) => (
          <li key={v}>{v}</li>
        ))}
      </ul>
      <div className="cs-tiles">
        <Tile
          label="法人參與度"
          value={a.profile.participation == null ? "—" : `${a.profile.participation.toFixed(1)}%`}
          note="每天法人買賣超佔成交量"
          info="每天 |三大法人買賣超| ÷ 成交量 的平均。越高代表法人在這檔的交易份量越重。"
        />
        <Tile
          label="與股價同步"
          value={a.profile.syncCorr == null ? "—" : a.profile.syncCorr.toFixed(2)}
          note={`法人買就漲、賣就跌的日子 ${rate(a.profile.sameDir)}`}
          info="當天法人買賣超比例與當天漲跌的相關係數（-1～1）。0.3 以上代表法人是主要推手；0.15 以下代表股價不太跟著法人走。"
        />
        <Tile
          label="法人大買後 5 日"
          value={pct(a.profile.buyNext5)}
          note={`大賣後 5 日 ${pct(a.profile.sellNext5)}`}
          info="5 日法人買賣超比例落在這檔自己前 20%（大買）或後 20%（大賣）時，之後 5 個交易日的平均漲跌。"
        />
      </div>
    </>
  );
}

/** 一格比較卡：情況、20 天後平均（大字）、上漲機率、次數，下面一條長度代表平均漲跌 */
function Outcome({ title, hint, g, max, tone: t }: { title: string; hint: string; g: Group; max: number; tone: "main" | "bad" | "base" }) {
  const v = g.avg20;
  const w = v == null || max <= 0 ? 0 : Math.min(100, (Math.abs(v) / max) * 100);
  return (
    <div className={`dr-card dr-${t}`}>
      <div className="dr-title">{title}</div>
      <div className="dr-hint">{hint}</div>
      <b className={`dr-big num ${tone(v)}`}>{v == null ? "—" : pct(v)}</b>
      <div className="dr-sub">之後 20 天平均漲跌</div>
      <div className={`dr-bar ${v != null && v < 0 ? "neg" : "pos"}`} aria-hidden>
        <span style={{ width: `${w}%` }} />
      </div>
      <div className="dr-meta">
        <span>
          上漲機率 <b className="num">{rate(g.win20)}</b>
        </span>
        <span className="muted">{g.n ? `${g.n} 次` : "沒有發生過"}</span>
      </div>
    </div>
  );
}

export function ChipDropsView({ a }: { a: StockChipAnalysis }) {
  const g = a.groups;
  const max = Math.max(...[g.notSold.avg20, g.sold.avg20, g.baseline.avg20].map((x) => Math.abs(x ?? 0)), 1);
  const rc = a.now.recent;
  const th = Math.abs(a.threshold).toFixed(1);
  return (
    <>
      <p className={`dr-verdict dr-v-${a.dropVerdict.tone}`}>{a.dropVerdict.text}</p>

      <div className="dr-cards">
        <Outcome title="急跌，法人沒賣" hint="賣壓多半來自散戶" g={g.notSold} max={max} tone="main" />
        <Outcome title="急跌，法人也在賣" hint="法人跟著出貨" g={g.sold} max={max} tone="bad" />
        <Outcome title="平常隨便一天買" hint="拿來比較的基準" g={g.baseline} max={max} tone="base" />
      </div>

      <div className={`dr-now${rc ? " hit" : ""}`}>
        <b>現在：</b>
        {rc ? (
          <>
            {md(rc.date)} 三天跌了 {Math.abs(rc.drop).toFixed(1)}%，算急跌；法人<b className={rc.sold ? "down" : "up"}>{rc.sold ? "有賣" : "沒賣"}</b>
            ，對照上面「{rc.sold ? "急跌，法人也在賣" : "急跌，法人沒賣"}」那一格。
            {!rc.sold && (rc.confirmDate ? `${md(rc.confirmDate)} 法人已經連續買超。` : "還在等法人開始買超。")}
          </>
        ) : (
          <>
            最近三天 {a.now.ret3 > 0 ? "+" : ""}
            {a.now.ret3.toFixed(1)}%，沒有急跌（這檔要三天跌超過 {th}% 才算）。
          </>
        )}
      </div>

      <details className="dr-more">
        <summary>怎麼算的？</summary>
        <ul>
          <li>
            「急跌」用這檔自己的波動定義：三天跌幅落在這檔過去最差的 5%，這檔是 <b>跌超過 {th}%</b>。同一波 10 天內只算一次。
          </li>
          <li>急跌那三天，三大法人合計買賣超 ≥ 成交量的 {a.soldLine}% 算「沒賣」，否則算「有賣」。</li>
          <li>
            報酬都用「急跌隔天收盤買進」計算（法人資料收盤後才公布），沒扣交易成本。資料期間 {a.from} ～ {a.to}。
          </li>
          <li>
            另外兩個數字：急跌後 10 天平均 — 法人沒賣 {pct(g.notSold.avg10)}、有賣 {pct(g.sold.avg10)}、平常 {pct(g.baseline.avg10)}；
            法人沒賣、再等法人連續買超才進場，20 天平均 {pct(g.confirmed.avg20)}（{g.confirmed.n} 次）。
          </li>
        </ul>
      </details>

      {a.drops.length > 0 && (
        <details className="table-toggle">
          <summary>過去每一次急跌（{a.drops.length} 次）</summary>
          <div className="table-scroll">
            <table className="data cs-trades">
              <thead>
                <tr>
                  <th>急跌日</th>
                  <th className="num" title="三天前收盤 → 急跌日收盤">三天跌幅</th>
                  <th>法人</th>
                  <th className="num" title="急跌隔天收盤">隔天買進價</th>
                  <th className="num">10 天後</th>
                  <th className="num">20 天後</th>
                </tr>
              </thead>
              <tbody>
                {[...a.drops].reverse().map((e) => (
                  <tr key={e.date}>
                    <td>{e.date}</td>
                    <td className="num">
                      {e.prevClose} → <b>{e.close}</b> <span className="down">{pct(e.drop)}</span>
                    </td>
                    <td>
                      {e.sold ? <span className="cs-sold">有賣</span> : <span className="cs-notsold">沒賣</span>} <span className="muted num">{zhang(e.instNet)}</span>
                      {e.confirmDate && <span className="muted">，{md(e.confirmDate)} 開始買超</span>}
                    </td>
                    <td className="num">{e.entryPrice ?? <span className="muted">明天</span>}</td>
                    <td className="num">{e.p10 == null ? <span className="muted">還沒到</span> : <span className={tone(e.r10)}>{pct(e.r10)}</span>}</td>
                    <td className="num">{e.p20 == null ? <span className="muted">還沒到</span> : <span className={tone(e.r20)}>{pct(e.r20)}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
