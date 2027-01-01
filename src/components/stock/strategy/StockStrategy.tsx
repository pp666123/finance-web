"use client";

/**
 * 個股頁 › 買賣策略：這檔的專屬策略（買點規則＋賣點規則＋出場保護）
 *   資料：POST /api/stock-strategy（規則清單與回測）、/api/stock-plan（存設定並重算）、/api/plan-search（最佳組合搜尋）
 *   這檔在自選股裡時，每天收盤後會用這裡選的規則檢查買點與賣點並通知（設定頁可以關掉）。
 */
import Link from "@/components/ui/Link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RankedRule, SellOptimization } from "@/lib/signals/sellRules";
import type { BuyOptimization, RankedBuy } from "@/lib/signals/buyRules";
import type { ExitOpts, PlanCandidate, PlanSearch, StockPlan } from "@/lib/strategy/stockPlan";
import type { StockBottom } from "@/lib/signals/bottom";
import type { PricePoint } from "@/lib/strategy/prices";
import type { ChipMark } from "@/components/charts/Charts";
import { HoldingToggle } from "@/components/watchlist/Holdings";
import { BUY_COLOR, EXIT_COLOR, SELL_COLORS, exitText, exitsOf, type Opts } from "./format";
import { PlanEquity, PriceChartPanel } from "./StrategyCharts";
import StrategyCard from "./StrategyCard";
import PlanSearchPanel from "./PlanSearchPanel";
import BuyRulesTab from "./BuyRulesTab";
import SellRulesTab from "./SellRulesTab";
import TradesTab from "./TradesTab";
import BottomTab from "./BottomTab";

export type TabKey = "buy" | "sell" | "trades" | "bottom";
type Layer = "trades" | "buySig" | "sellSig" | "bottom";
const LAYERS: Layer[] = ["trades", "buySig", "sellSig", "bottom"];
const LAYER_LABEL: Record<Layer, string> = { trades: "策略進出", buySig: "所有買點訊號", sellSig: "所有賣點訊號", bottom: "落底訊號" };

interface ApiData {
  code: string;
  name: string | null;
  prices: PricePoint[];
  sell: (SellOptimization & { extra?: RankedRule[] }) | null;
  sellPick?: string[] | null;
  buy: (BuyOptimization & { extra?: RankedBuy[] }) | null;
  buyPick: string | null;
  plan: StockPlan | null;
  planOpts: Opts;
  bottom: StockBottom | null;
}

/** 圖上要顯示哪些標記，記在瀏覽器裡 */
function useLayers() {
  const [on, setOn] = useState<Set<Layer>>(new Set(LAYERS));
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("strategy-layers") ?? "null");
      if (Array.isArray(v)) setOn(new Set(v.filter((x: string) => (LAYERS as string[]).includes(x)) as Layer[]));
    } catch {
      /* 用預設 */
    }
  }, []);
  const toggle = (k: Layer) =>
    setOn((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      try {
        localStorage.setItem("strategy-layers", JSON.stringify([...n]));
      } catch {
        /* 忽略 */
      }
      return n;
    });
  return { on, toggle };
}

const post = async <T,>(url: string, body: object) => {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return (await res.json()) as T & { error?: string };
};

export default function StockStrategy({ code, name, inHoldings }: { code: string; name: string; inHoldings: boolean }) {
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ApiData | null>(null);
  const [sellIds, setSellIds] = useState<string[]>([]);
  const [buyId, setBuyId] = useState<string | null>(null);
  const [opts, setOpts] = useState<Opts>({ stop: 10, maxHold: 60, takeProfit: 0, trail: 0 });
  const [search, setSearch] = useState<PlanSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [applying, setApplying] = useState(false);
  const [plan, setPlan] = useState<StockPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("buy");
  const tabsRef = useRef<HTMLElement>(null);
  const layers = useLayers();

  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const d = await post<ApiData>("/api/stock-strategy", { code });
      if (d.error) return setError(d.error);
      setData(d);
      const sl = d.sell ? [d.sell.best, ...d.sell.others, ...(d.sell.thin ?? []), ...(d.sell.extra ?? [])].filter((x): x is RankedRule => !!x) : [];
      setSellIds(d.sellPick ?? (sl[0] ? [sl[0].rule.id] : []));
      setBuyId(d.buyPick);
      setOpts(d.planOpts);
      setPlan(d.plan);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // 任何一項設定改變：存起來並重新回測（只重算策略，不重抓整頁）
  const seq = useRef(0);
  const savePlan = async (next: { buyId: string | null; sellIds: string[] } & ExitOpts, note: string) => {
    const my = ++seq.current;
    setPlanBusy(true);
    setMsg(null);
    try {
      const d = await post<{ plan?: StockPlan; planOpts?: Opts; notifies?: boolean }>("/api/stock-plan", { code, ...next });
      if (my !== seq.current) return; // 已經有更新的設定
      if (d.error) setMsg(`沒有存到：${d.error}`);
      else {
        setPlan(d.plan ?? null);
        if (d.planOpts) setOpts({ ...d.planOpts, auto: false });
        setMsg(`${note}，已記住${d.notifies ? "；之後的通知也用這套規則" : ""}`);
      }
    } catch (e) {
      if (my === seq.current) setMsg(`沒有存到：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (my === seq.current) setPlanBusy(false);
    }
  };

  const sellRules = useMemo(
    () => (data?.sell ? [data.sell.best, ...data.sell.others, ...(data.sell.thin ?? []), ...(data.sell.extra ?? [])].filter((x): x is RankedRule => !!x) : []),
    [data?.sell],
  );
  const buyRules = useMemo(
    () => (data?.buy ? [data.buy.best, ...data.buy.others, ...data.buy.thin, ...(data.buy.extra ?? [])].filter((x): x is RankedBuy => !!x) : []),
    [data?.buy],
  );
  const shownSells = useMemo(
    () => sellIds.map((id) => sellRules.find((x) => x.rule.id === id)).filter((x): x is RankedRule => !!x),
    [sellIds, sellRules],
  );
  const colorOf = useMemo(() => new Map(shownSells.map((x, i) => [x.rule.id, SELL_COLORS[i % SELL_COLORS.length]])), [shownSells]);
  const buy = buyRules.find((x) => x.rule.id === buyId) ?? null;

  const toggleSell = (id: string) => {
    const next = sellIds.includes(id) ? sellIds.filter((x) => x !== id) : [...sellIds, id];
    setSellIds(next);
    const rr = sellRules.find((x) => x.rule.id === id);
    void savePlan({ buyId, sellIds: next, ...exitsOf(opts) }, `${sellIds.includes(id) ? "拿掉" : "加入"}賣點「${rr?.rule.short ?? id}」`);
  };
  const pickBuy = (id: string) => {
    if (id === buyId) return;
    setBuyId(id);
    const rr = buyRules.find((x) => x.rule.id === id);
    void savePlan({ buyId: id, sellIds, ...exitsOf(opts) }, `買點改成「${rr?.rule.short ?? id}」`);
  };
  const changeOpts = (o: ExitOpts) => {
    setOpts({ ...o, auto: false });
    void savePlan({ buyId, sellIds, ...o }, `出場保護改成${exitText(o)}`);
  };
  const runSearch = async () => {
    setSearching(true);
    setMsg(null);
    try {
      const d = await post<PlanSearch>("/api/plan-search", { code });
      if (d.error) setMsg(`搜尋失敗：${d.error}`);
      else setSearch(d);
    } catch (e) {
      setMsg(`搜尋失敗：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSearching(false);
    }
  };
  // 套用搜尋結果：存起來，再重新載入（新規則可能不在原本的清單裡）
  const applyCand = async (c: PlanCandidate) => {
    setApplying(true);
    try {
      const d = await post<{ notifies?: boolean }>("/api/stock-plan", { code, buyId: c.buyId, sellIds: c.sellIds, ...c.opts });
      if (d.error) return setMsg(`沒有套用：${d.error}`);
      await load();
      setMsg(`已套用「${c.buyShort}＋${c.sellShorts.join("＋") || "不用賣點"}、${exitText(c.opts)}」${d.notifies ? "；之後的通知也用這套規則" : ""}`);
      setSearch((s) => (s ? { ...s, current: c } : s));
    } catch (e) {
      setMsg(`沒有套用：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setApplying(false);
    }
  };
  const goTab = (t: TabKey) => {
    setTab(t);
    tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // 圖上的標記：實際進出（實心）、所有訊號（空心）、落底；可以各自開關
  const marks = useMemo(() => {
    const out: ChipMark[] = [];
    if (!data) return out;
    const closeOn = new Map(data.prices.map((p) => [p.date, p.close]));
    const tradeBuy = new Set<string>();
    const tradeSell = new Set<string>();
    if (layers.on.has("trades") && plan)
      for (const t of plan.trades) {
        const p = closeOn.get(t.signal);
        if (p != null) {
          out.push({ date: t.signal, price: p, kind: "buy", color: BUY_COLOR, rule: "trade" });
          tradeBuy.add(t.signal);
        }
        if (t.exitSignal) {
          const q = closeOn.get(t.exitSignal);
          const color =
            t.reason === "sell" ? (colorOf.get(shownSells.find((s) => s.rule.short === t.sellRule)?.rule.id ?? "") ?? EXIT_COLOR.sell) : EXIT_COLOR[t.reason];
          if (q != null) {
            out.push({ date: t.exitSignal, price: q, kind: "sell", color, rule: "trade" });
            tradeSell.add(t.exitSignal);
          }
        }
      }
    if (layers.on.has("bottom") && data.bottom) for (const e of data.bottom.events) out.push({ date: e.date, price: e.close, kind: "bottom" });
    if (layers.on.has("buySig") && buy)
      for (const p of buy.points) if (!tradeBuy.has(p.date)) out.push({ date: p.date, price: p.close, kind: "buy", color: BUY_COLOR, hollow: true, rule: "sig" });
    if (layers.on.has("sellSig")) {
      const cnt = new Map<string, number>();
      for (const s of shownSells)
        for (const p of s.points) {
          if (tradeSell.has(p.date)) continue;
          const k = cnt.get(p.date) ?? 0;
          cnt.set(p.date, k + 1);
          out.push({ date: p.date, price: p.close, kind: "sell", color: colorOf.get(s.rule.id), hollow: true, stack: k, rule: s.rule.id });
        }
    }
    return out;
  }, [data, plan, buy, shownSells, colorOf, layers.on]);

  if (!data)
    return (
      <section className="panel section">
        <div className="panel-body">
          {error ? (
            <p className="notice" style={{ margin: 0 }}>{error}</p>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              <span className="spinner" aria-hidden /> 正在替 {name} 試上百組買點與賣點規則（第一次約需幾秒）…
            </p>
          )}
        </div>
      </section>
    );

  const p0 = data.prices[0]?.date;
  const p1 = data.prices.at(-1)?.date;
  const tabs: { key: TabKey; label: string; count?: number }[] = [
    { key: "buy", label: "買點規則", count: buyRules.length },
    { key: "sell", label: "賣點規則", count: sellRules.length },
    { key: "trades", label: "交易明細", count: plan?.trades.length },
    { key: "bottom", label: "落底紀錄", count: data.bottom?.events.length },
  ];

  return (
    <div className={`st ${busy ? "is-loading" : ""}`}>
      <section className="panel section">
        <div className="panel-head">
          <h2>{name} 的買賣策略</h2>
          <span className="sub">
            {p0} ～ {p1}，{data.prices.length} 個交易日
          </span>
          <div className="cs-head-right">
            {inHoldings ? (
              <Link href="/settings" className="st-notify on" title="到設定頁調整要通知哪些訊號">
                🔔 在自選股中，亮燈會通知
              </Link>
            ) : (
              <span className="st-notify">
                <span className="muted">加入自選股後，亮燈會通知你</span>
                <HoldingToggle code={code} initial={false} />
              </span>
            )}
          </div>
        </div>
        <div className="panel-body">
          <details className="st-howto">
            <summary>這頁怎麼運作？</summary>
            <ol>
              <li>只用這檔自己的歷史資料，各自挑出最適合的<b>買點</b>規則（選一個）和<b>賣點</b>規則（可多選）。</li>
              <li>再加上停損、停利、移動停損、最多持有天數，組成這檔的<b>專屬策略</b>並回測，和一直持有、0050 比較。</li>
              <li>前半段資料挑規則、後半段驗證，避免硬湊出好看的結果。</li>
              <li>改了任何設定都會記住。這檔在自選股裡的話，每天收盤後就用這套規則檢查，亮燈時推播到 LINE。</li>
            </ol>
          </details>
          {data.bottom?.active && (
            <button type="button" className="bt-banner" onClick={() => goTab("bottom")}>
              <span className="lw-dia" aria-hidden />
              <b>落底訊號亮燈</b>
              {data.bottom.now.text}
              <span className="link-btn">看細節</span>
            </button>
          )}
          <StrategyCard
            name={name}
            plan={plan}
            buy={buy}
            sells={shownSells}
            colors={colorOf}
            opts={opts}
            onOpts={changeOpts}
            busy={planBusy || applying}
            goTab={goTab}
            onSearch={runSearch}
            searching={searching}
          />
          {search && <PlanSearchPanel r={search} onApply={applyCand} onClose={() => setSearch(null)} applying={applying} />}
          {msg && <p className="lw-msg">{msg}</p>}
        </div>
      </section>

      <section className="panel section">
        <div className="panel-head">
          <h2>買賣點與報酬</h2>
          <div className="cs-layers" role="group" aria-label="圖上要顯示的標記">
            {LAYERS.map((k) => (
              <label key={k} className={`cs-layer l-${k}`}>
                <input type="checkbox" checked={layers.on.has(k)} onChange={() => layers.toggle(k)} />
                {LAYER_LABEL[k]}
              </label>
            ))}
          </div>
        </div>
        <div className="panel-body">
          <PriceChartPanel prices={data.prices} marks={marks} />
          <p className="cs-legend muted">
            <span style={{ color: BUY_COLOR }}>▲</span> 實心 = 策略買進、<span style={{ color: EXIT_COLOR.sell }}>▼</span> 實心 = 策略賣出（灰色 = 停損、移動停損或到期，綠色 = 停利）；
            空心 = 符合規則但當時已持有或空手、沒有動作
            {layers.on.has("bottom") && "；綠色菱形 = 落底訊號"}
          </p>
          {plan && <PlanEquity plan={plan} />}
        </div>
      </section>

      <section className="panel section cs-tabs-panel" ref={tabsRef}>
        <div className="cs-tabs" role="tablist" aria-label="策略細節">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
              {t.label}
              {t.count != null && <span className="cs-tab-n">{t.count}</span>}
            </button>
          ))}
        </div>
        <div className="panel-body" role="tabpanel">
          {tab === "buy" && <BuyRulesTab o={data.buy} rules={buyRules} selected={buyId} onPick={pickBuy} />}
          {tab === "sell" && <SellRulesTab o={data.sell} rules={sellRules} colors={colorOf} onToggle={toggleSell} />}
          {tab === "trades" && <TradesTab plan={plan} />}
          {tab === "bottom" && <BottomTab b={data.bottom} />}
        </div>
      </section>
    </div>
  );
}
