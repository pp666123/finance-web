"use client";

/**
 * 個股 › 股利：配股配息紀錄、填息天數、殖利率、配息頻率、下次除權息
 * 上市的權／權息要另外查詳細資料才知道現金和配股各多少：畫面出來後在背景補查（/api/dividends）。
 */
import Link from "@/components/ui/Link";
import { useEffect, useState } from "react";
import type { DividendEvent, DividendInfo } from "@/lib/data/dividends";
import Info from "@/components/ui/Info";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const money = (v: number | null | undefined, d = 2) => (v == null ? "—" : `${v.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: 4 })}`);
const pctTxt = (v: number | null | undefined, d = 2) => (v == null ? "—" : `${v.toFixed(d)}%`);

function Fill({ e }: { e: DividendEvent }) {
  const f = e.fill;
  if (f.state === "filled")
    return (
      <span className={f.days <= 5 ? "up" : ""}>
        ✓ {f.days} 天<span className="muted">（{md(f.date)}）</span>
      </span>
    );
  if (f.state === "open")
    return (
      <span className="dv-open">
        還沒填{e.kind === "權" ? "權" : "息"}・已 {f.days} 天<span className="muted">（還差 {Math.abs(f.gap).toFixed(1)}%）</span>
      </span>
    );
  return <span className="muted">—</span>;
}

function kindText(e: DividendEvent) {
  if (e.kind === "息") return "現金股利";
  if (e.kind === "權") return "股票股利";
  return "現金＋股票";
}

export default function StockDividends({ code, initial }: { code: string; initial: DividendInfo }) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(initial.needDetail);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!initial.needDetail) return;
    let alive = true;
    fetch(`/api/dividends?code=${code}`)
      .then((r) => r.json())
      .then((x: DividendInfo & { error?: string | null }) => {
        if (!alive) return;
        setD(x);
        setErr(x.error ?? null);
      })
      .catch((e) => alive && setErr(String(e)))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [code, initial.needDetail]);

  if (!d.events.length && !d.upcoming)
    return (
      <div className="empty">
        <strong>還沒有這檔的除權息資料</strong>
        到 <Link href="/settings">設定 › 資料</Link> 按「更新除權息」（今年與去年），或在終端機執行 <code>npm run crawl -- dividends</code>（近 3 年）。
      </div>
    );

  const l = d.last12;
  const fs = d.fillStats;
  const up = d.upcoming;
  return (
    <>
      <section className="panel section">
        <div className="panel-body">
          <div className="dv-tiles">
            <div className="dv-tile">
              <span className="dv-l">近一年現金股利</span>
              <b className="num">{l.cash > 0 ? `${money(l.cash)} 元` : "沒有配息"}</b>
              <small className="muted">{l.count ? `${l.count} 次・${l.frequency}` : "最近一年沒有除息"}</small>
            </div>
            <div className="dv-tile">
              <span className="dv-l">
                現金殖利率
                <Info label="現金殖利率" text="近一年（以除息日算）現金股利合計 ÷ 最新收盤價。只算現金股利，不含股票股利。" />
              </span>
              <b className="num">{pctTxt(l.yield)}</b>
              <small className="muted">用最新收盤 {money(l.close)} 元計算</small>
            </div>
            <div className="dv-tile">
              <span className="dv-l">
                填息紀錄
                <Info label="填息" text="除權息後，收盤價回到除權息前一天的收盤價就算填息。天數從除權息當天算起（當天就漲回去＝1 天）。" />
              </span>
              <b className="num">{fs.total ? `${fs.filled}／${fs.total} 次填息` : "—"}</b>
              <small className="muted">
                {fs.avgDays != null ? `平均 ${Math.round(fs.avgDays)} 天、一半在 ${Math.round(fs.medianDays ?? 0)} 天內` : "還沒有填息過"}
                {fs.filled ? `；30 天內填息 ${fs.within30} 次` : ""}
              </small>
            </div>
            <div className={`dv-tile${up ? " next" : ""}`}>
              <span className="dv-l">下次除權息</span>
              <b className="num">{up ? `${up.ex_date.slice(0, 4)}/${md(up.ex_date)}` : "還沒公告"}</b>
              <small className="muted">
                {up
                  ? [up.cash == null ? "現金股利待公告" : up.cash > 0 ? `現金 ${money(up.cash)} 元` : "", (up.stock_per_k ?? 0) > 0 ? `每千股配 ${money(up.stock_per_k, 0)} 股` : ""]
                      .filter(Boolean)
                      .join("、")
                  : "公告後會出現在這裡"}
              </small>
            </div>
          </div>
          {busy && (
            <p className="muted dv-note">
              <span className="spinner" aria-hidden /> 正在向證交所補查配股明細…
            </p>
          )}
          {err && <p className="notice">{err}</p>}
        </div>
      </section>

      <section className="panel section" aria-labelledby="dv-h">
        <div className="panel-head">
          <h2 id="dv-h">每一次配股配息</h2>
          <span className="sub">
            {d.priceFrom ? `填息天數用 ${d.priceFrom} 以後的收盤價計算，更早的不顯示` : ""}
          </span>
        </div>
        <div className="table-scroll">
          <table className="data dv-table">
            <thead>
              <tr>
                <th className="left">除權息日</th>
                <th className="left">類型</th>
                <th>現金股利（元）</th>
                <th>配股（每千股）</th>
                <th>除權息前收盤</th>
                <th>殖利率</th>
                <th className="left">填息</th>
              </tr>
            </thead>
            <tbody>
              {up && (
                <tr className="dv-up">
                  <td className="left num">{up.ex_date}</td>
                  <td className="left">
                    <span className="dv-tag">即將除權息</span>
                  </td>
                  <td className="num">{up.cash == null ? "待公告" : money(up.cash)}</td>
                  <td className="num">{(up.stock_per_k ?? 0) > 0 ? `${money(up.stock_per_k, 0)} 股` : "—"}</td>
                  <td className="num muted">—</td>
                  <td className="num muted">—</td>
                  <td className="left muted">—</td>
                </tr>
              )}
              {d.events.map((e) => (
                <tr key={e.ex_date}>
                  <td className="left num">{e.ex_date}</td>
                  <td className="left">{kindText(e)}</td>
                  <td className="num">{e.detail_ok ? money(e.cash) : e.kind === "息" ? money(e.cash) : <span className="muted">查詢中</span>}</td>
                  <td className="num">
                    {e.detail_ok ? ((e.stock_per_k ?? 0) > 0 ? `${money(e.stock_per_k, 0)} 股` : "—") : <span className="muted">查詢中</span>}
                  </td>
                  <td className="num">{money(e.pre_close)}</td>
                  <td className="num">{pctTxt(e.yield)}</td>
                  <td className="left">
                    <Fill e={e} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {d.years.length > 0 && (
        <section className="panel section" aria-labelledby="dvy-h">
          <div className="panel-head">
            <h2 id="dvy-h">每年合計</h2>
            <span className="sub">依除權息日所在的年份加總</span>
          </div>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th className="left">年份</th>
                  <th>現金股利（元）</th>
                  <th>配股（每千股）</th>
                  <th>次數</th>
                </tr>
              </thead>
              <tbody>
                {d.years.map((y) => (
                  <tr key={y.year}>
                    <td className="left num">{y.year}</td>
                    <td className="num">{money(y.cash)}</td>
                    <td className="num">{y.stockPerK > 0 ? `${money(y.stockPerK, 0)} 股` : "—"}</td>
                    <td className="num">{y.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
