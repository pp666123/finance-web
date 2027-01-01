"use client";

import Link from "@/components/ui/Link";
import { useState } from "react";
import type { BottomListItem, MarketBottomStats } from "@/lib/signals/bottom";
import Info from "@/components/ui/Info";

type List = { date: string; items: BottomListItem[]; cached: boolean } | null;

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const pct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);

/** 警示頁：全市場最近 3 個交易日亮燈的落底訊號 */
export default function BottomMarketPanel({ initial, stats: initStats }: { initial: List; stats: MarketBottomStats | null }) {
  const [list, setList] = useState<List>(initial);
  const [stats, setStats] = useState(initStats);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [onlyInst, setOnlyInst] = useState(false);

  const scan = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/bottom", { method: "POST" });
      const d = (await res.json()) as { list?: List; stats?: MarketBottomStats; error?: string };
      if (d.error) setErr(d.error);
      else {
        setList(d.list ?? null);
        if (d.stats) setStats(d.stats);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const items = (list?.items ?? []).filter((x) => !onlyInst || x.event.instBuy);
  return (
    <section className="panel section bm" aria-labelledby="bm-h">
      <div className="panel-head">
        <h2 id="bm-h">
          全市場落底訊號
          <Info
            label="落底訊號"
            text="跌得比這檔自己平常深 1.5 倍以上（依每檔波動計算門檻），低點出現在 3～10 天前、之後沒再破底，收盤比低點反彈 ≥ 8%、站上 10 日線，但還沒回到 20 日線。常見的 RSI 回升、底背離、量縮後放量在回測裡反而沒有幫助（等到確認時已經反彈完一段），所以沒有放進條件。只列 20 日均量 300 張以上的股票。"
          />
        </h2>
        <span className="sub">{list ? `最近 3 個交易日（資料到 ${list.date}）` : "今天還沒掃描"}</span>
        <div className="bm-actions">
          <label className="bm-filter">
            <input type="checkbox" checked={onlyInst} onChange={(e) => setOnlyInst(e.target.checked)} />
            只看法人回補
          </label>
          <button type="button" className="btn btn-inline" onClick={scan} disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" aria-hidden />
                掃描中…
              </>
            ) : list ? (
              "重新掃描"
            ) : (
              "掃描全市場"
            )}
          </button>
        </div>
      </div>
      <div className="panel-body">
        {stats && stats.n > 0 && (
          <p className="bm-stats">
            回測：全市場 {stats.stocks.toLocaleString()} 檔共亮燈 {stats.n.toLocaleString()} 次，隔天買進 20 日後平均 <b className="up">{pct(stats.avg20)}</b>、
            上漲 <b>{stats.up20?.toFixed(0)}%</b>（任何一天買進平均 {pct(stats.base20)}）；但 20 日內平均最多先跌 <b className="down">{pct(stats.worst20)}</b>，
            仍要設停損。
          </p>
        )}
        {err && <p className="notice">{err}</p>}
        {!list ? (
          <p className="muted" style={{ margin: 0 }}>
            每天收盤後的排程會自動掃描；也可以現在按「掃描全市場」（約 5～10 秒）。
          </p>
        ) : items.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>最近 3 個交易日沒有股票亮燈{onlyInst ? "（法人回補）" : ""}。</p>
        ) : (
          <div className="table-scroll">
            <table className="data bm-table">
              <thead>
                <tr>
                  <th className="left">股票</th>
                  <th>亮燈</th>
                  <th className="num">收盤</th>
                  <th className="num" title="這波最低點距之前 60 日高點">之前跌幅</th>
                  <th className="num">低點 → 反彈</th>
                  <th className="num" title="20 日均線：常是第一個反彈目標">20 日線</th>
                  <th>法人 5 日</th>
                </tr>
              </thead>
              <tbody>
                {items.map(({ code, name, industry, event: e, held }) => (
                  <tr key={code}>
                    <td className="left">
                      <Link href={`/stock/${code}?tab=strategy`}>
                        <span className="muted num">{code}</span> {name}
                      </Link>
                      {held && <span className="chip-tag">自選股</span>}
                      <small className="bm-ind">{industry ?? ""}</small>
                    </td>
                    <td>{md(e.date)}</td>
                    <td className="num">{e.close}</td>
                    <td className="num down">{pct(e.drawdown)}</td>
                    <td className="num">
                      {md(e.lowDate)} {e.low} <span className="up">{pct(e.rebound)}</span>
                    </td>
                    <td className="num">{e.ma20}</td>
                    <td>{e.instBuy ? <span className="bm-inst">⭐ 買超 {Math.round(e.inst5 ?? 0).toLocaleString()} 張</span> : <span className="muted">{e.inst5 == null ? "—" : `${Math.round(e.inst5).toLocaleString()} 張`}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
