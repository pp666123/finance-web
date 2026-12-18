"use client";

import { useEffect, useState } from "react";
import type { RankedRule } from "@/lib/signals/sellRules";
import type { RankedBuy } from "@/lib/signals/buyRules";
import type { ExitOpts, StockPlan } from "@/lib/strategy/stockPlan";
import Verdict from "./Verdict";
import { pct, posTone, rate, tone, type Opts } from "./format";
import type { TabKey } from "./StockStrategy";

/** 最上方：這檔的專屬策略（買點、賣點、出場保護）＋回測結果＋目前狀態 */
export default function StrategyCard({
  name,
  plan,
  buy,
  sells,
  colors,
  opts,
  onOpts,
  busy,
  goTab,
  onSearch,
  searching,
}: {
  name: string;
  plan: StockPlan | null;
  buy: RankedBuy | null;
  sells: RankedRule[];
  colors: Map<string, string>;
  opts: Opts;
  onOpts: (o: ExitOpts) => void;
  busy: boolean;
  goTab: (t: TabKey) => void;
  onSearch: () => void;
  searching: boolean;
}) {
  const st = plan?.stats;
  const beat = st && st.total != null && st.hold != null ? st.total - st.hold : null;
  const h = plan?.halves;
  const overfit = h && h.first.ret != null && h.first.hold != null && h.second.ret != null && h.second.hold != null
    ? h.first.ret > h.first.hold && h.second.ret < h.second.hold
    : false;
  // 舊版存的設定沒有停利／移動停損：一律當 0，欄位永遠是字串（不會在受控／非受控之間切換）
  const toF = (o: Opts) => ({ stop: String(o.stop ?? 0), maxHold: String(o.maxHold ?? 0), takeProfit: String(o.takeProfit ?? 0), trail: String(o.trail ?? 0) });
  const [f, setF] = useState(() => toF(opts));
  useEffect(() => {
    setF(toF(opts));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.stop, opts.maxHold, opts.takeProfit, opts.trail]);
  const commit = () => {
    const n = (v: string, hi: number) => Math.max(0, Math.min(hi, Number(v) || 0));
    const next = { stop: n(f.stop, 50), maxHold: Math.round(n(f.maxHold, 250)), takeProfit: n(f.takeProfit, 200), trail: n(f.trail, 50) };
    if (next.stop !== opts.stop || next.maxHold !== opts.maxHold || next.takeProfit !== opts.takeProfit || next.trail !== opts.trail) onOpts(next);
  };
  const field = (k: keyof typeof f, label: string, unit: string, hint: string, step = 1) => (
    <label className="sp-field">
      <span className="sp-field-l">{label}</span>
      <input type="number" min={0} step={step} value={f[k] ?? ""} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()} aria-label={label} />
      {unit} <span className="muted">{hint}</span>
    </label>
  );
  const nowCls = plan?.now.holding ? "holding" : plan?.now.buySignal ? "signal" : "flat";

  return (
    <div className={`sp ${busy ? "is-busy" : ""}`} aria-busy={busy}>
      <div className="sp-grid">
        <div className="sp-box">
          <div className="sp-box-h">
            <span className="sp-tri buy" aria-hidden>▲</span>買點
            <button type="button" className="link-btn" onClick={() => goTab("buy")}>換規則</button>
          </div>
          {buy ? (
            <>
              <p className="sp-rule">
                <span className={`cs-fam bf-${buy.rule.family}`}>{buy.rule.short}</span>
                {buy.rule.label}
              </p>
              <p className="sp-fact">
                訊號後 {buy.rule.H} 日平均 <b className={tone(buy.all.avg)}>{pct(buy.all.avg)}</b>
                <span className="muted">（平常 {pct(buy.all.base)}）</span>，上漲 {rate(buy.all.up)}，共 {buy.all.n} 次 <Verdict r={buy} />
              </p>
            </>
          ) : (
            <p className="muted sp-fact">這檔找不到可用的買點規則（資料或訊號太少）。</p>
          )}
        </div>

        <div className="sp-box">
          <div className="sp-box-h">
            <span className="sp-tri sell" aria-hidden>▼</span>賣點
            <span className="muted sp-box-sub">{sells.length > 1 ? "任一個亮燈就賣" : ""}</span>
            <button type="button" className="link-btn" onClick={() => goTab("sell")}>換規則</button>
          </div>
          {sells.length ? (
            <ul className="sp-sells">
              {sells.map((s) => (
                <li key={s.rule.id}>
                  <span className="sp-dot" style={{ background: colors.get(s.rule.id) }} aria-hidden />
                  <span className={`cs-fam f-${s.rule.family}`}>{s.rule.short}</span>
                  {s.rule.label} <Verdict r={s} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted sp-fact">沒有選賣點規則，只靠停損與持有天數出場。</p>
          )}
        </div>

        <div className="sp-box">
          <div className="sp-box-h">
            <span aria-hidden>🛡</span>出場保護
            {opts.auto && <span className="sp-auto" title="沒有手動改過：用前半段資料，替這檔挑出表現最好的停損與持有天數">依這檔自動挑</span>}
          </div>
          {field("stop", "停損", "%", "跌破買價")}
          {field("trail", "移動停損", "%", "從最高點回落")}
          {field("takeProfit", "停利", "%", "比買價漲")}
          {field("maxHold", "最多持有", "日", "", 5)}
          <p className="muted sp-zero">填 0 = 不設</p>
        </div>
      </div>

      {plan && st && (
        <>
          <div className="sp-kpis">
            <div className="sp-kpi main">
              <span>策略累積報酬</span>
              <b className={tone(st.total)}>{pct(st.total)}</b>
              <small>
                一直持有 <span className={tone(st.hold)}>{pct(st.hold)}</span>・0050 <span className={tone(st.mkt)}>{pct(st.mkt)}</span>
              </small>
            </div>
            <div className="sp-kpi">
              <span>勝率</span>
              <b>{rate(st.winRate)}</b>
              <small>{st.n} 筆完成的交易</small>
            </div>
            <div className="sp-kpi">
              <span>每筆平均</span>
              <b className={tone(st.avg)}>{pct(st.avg)}</b>
              <small>平均持有 {st.avgDays == null ? "—" : Math.round(st.avgDays)} 日，已扣成本</small>
            </div>
            <div className="sp-kpi">
              <span>最大回檔</span>
              <b className="down">{pct(st.maxDD)}</b>
              <small>一直持有 {pct(st.holdDD)}</small>
            </div>
            <div className="sp-kpi">
              <span>持股時間</span>
              <b>{rate(st.exposure)}</b>
              <small>其他時間空手</small>
            </div>
            <div className="sp-kpi" title="買進日、賣出日的收盤，在前後 10 個交易日裡的位置：0 = 最低、100 = 最高。買點越低、賣點越高越好">
              <span>進出點位置</span>
              <b className="sp-pos">
                <span className={posTone(st.buyPos, true)}>{st.buyPos == null ? "—" : Math.round(st.buyPos)}</span>
                <small>／</small>
                <span className={posTone(st.sellPos, false)}>{st.sellPos == null ? "—" : Math.round(st.sellPos)}</span>
              </b>
              <small>買點／賣點在前後 10 天的位置（0 最低、100 最高）</small>
            </div>
          </div>
          <p className="sp-summary">
            {beat != null &&
              (beat >= 0 ? (
                <>這套策略比一直持有<b className="up">多賺 {beat.toFixed(1)} 個百分點</b>。</>
              ) : (
                <>
                  一直持有比較好（<b className="down">少賺 {(-beat).toFixed(1)} 個百分點</b>）；這套策略只有 {rate(st.exposure)} 的時間持股，
                  最大回檔 {pct(st.maxDD)}（持有是 {pct(st.holdDD)}），價值在於避開大跌，不是賺更多。
                </>
              ))}
            {h && (
              <span className="muted">
                {" "}前半段（挑規則用）策略 {pct(h.first.ret)}／持有 {pct(h.first.hold)}；後半段（驗證）策略 {pct(h.second.ret)}／持有 {pct(h.second.hold)}。
              </span>
            )}
            {overfit && <span className="sp-warn"> 後半段沒有贏過持有，規則可能只適合前半段的行情。</span>}
          </p>
          <p className={`sp-now ${nowCls}`}>
            <b>{plan.now.holding ? "持有中" : plan.now.buySignal ? "買點亮燈" : "空手"}</b>
            {plan.now.text}
          </p>
        </>
      )}
      <div className="sp-search">
        <button type="button" className="btn" onClick={onSearch} disabled={searching || busy}>
          {searching ? (
            <>
              <span className="spinner" aria-hidden />
              搜尋中…
            </>
          ) : (
            "🔍 找這檔的最佳組合"
          )}
        </button>
        <span className="muted">把買點 × 賣點 × 停損／停利／移動停損／持有天數一起試，挑前後兩段都表現好的</span>
      </div>
      {busy && (
        <p className="sp-busy" role="status">
          <span className="spinner" aria-hidden />
          重新回測 {name} 中…
        </p>
      )}
    </div>
  );
}
