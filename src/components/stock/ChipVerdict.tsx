"use client";

import type { ChipDimension, ChipMetric, ChipMonitor, ChipVersion } from "@/lib/data/chipVerdict";
import ChipCompare from "@/components/stock/ChipCompare";
import { Lamp, LIGHT_ORDER as LIGHTS, NAME } from "@/components/stock/Lamp";
import { useNoteVersions, VersionPanel } from "@/components/stock/NoteVersions";
import Info from "@/components/ui/Info";

const LEVEL = { green: "正常續抱", yellow: "警戒盯盤", red: "轉向／減碼訊號" } as const;
const RESULT = { red: "未符合", yellow: "部分符合", green: "符合" } as const;

function Dimension({ d, no }: { d: ChipDimension; no: number }) {
  return (
    <section className="panel cvd-card" aria-labelledby={`cvd-${no}`}>
      <div className="cvd-head">
        <div>
          <h3 id={`cvd-${no}`}>
            {no}. {d.title}
          </h3>
          <span className="muted">{d.scope}</span>
        </div>
        <div className="cvd-result">
          <Lamp light={d.light} />
          <b>{RESULT[d.light]}</b>
        </div>
      </div>
      <dl className="cvd-metrics">
        {d.metrics.map((m) => (
          <div key={m.label}>
            <dt>
              {m.label}
              {m.date && <span className="cvd-date num">{m.date}</span>}
              {m.carried && <span className="pe-tag">沿用</span>}
            </dt>
            <dd>
              <b className="num">{m.value}</b>
              {m.detail && <small className="num">{m.detail}</small>}
            </dd>
          </div>
        ))}
      </dl>
      {d.reason && <p className="cvd-reading"><b>判定理由：</b>{d.reason}</p>}
      {d.reading && <p className="cvd-reading">{d.reading}</p>}
      {d.watch && <p className="cvd-note"><b>後續觀察</b>{d.watch}</p>}
      {d.pending && <p className="cvd-note"><b>待覆核</b>{d.pending}</p>}
    </section>
  );
}

function Monitor({ m, levels }: { m: ChipMonitor; levels: ChipMetric[] }) {
  return (
    <section className="panel section" aria-labelledby="cvd-m">
      <div className="panel-head">
        <h2 id="cvd-m">
          動態預警燈號
          <Info
            label="動態預警燈號"
            text="這裡看的是需不需要提高警戒，和上面的籌碼判定（籌碼乾不乾淨）是兩件事，兩邊燈號可以不同。門檻由 Gemini 依判定標準和這檔的成交量擬定，僅供參考。"
          />
        </h2>
        <span className="cvd-result"><Lamp light={m.light} /><b>目前：{LEVEL[m.light]}</b></span>
      </div>
      <div className="panel-body">
        <p className="cvd-reading" style={{ marginTop: 0 }}>{m.reason}</p>
        {levels.length > 0 && (
          <dl className="cvd-levels">
            {levels.map((x) => (
              <div key={x.label}>
                <dt>{x.label}{x.date && <span className="cvd-date num">{x.date}</span>}</dt>
                <dd className="num"><b>{x.value}</b>{x.detail && <small>{x.detail}</small>}</dd>
              </div>
            ))}
          </dl>
        )}
        <ul className="cvd-rules">
          {(["green", "yellow", "red"] as const).map((l) => (
            <li key={l} className={l === m.light ? "on" : undefined}>
              <span><i className={`cvd-dot ${l}`} aria-hidden />{NAME[l]}・{LEVEL[l]}</span>
              <p>{m[l]}</p>
            </li>
          ))}
        </ul>
        {m.upgrade && <p className="cvd-note"><b>升級條件</b>{m.upgrade}</p>}
      </div>
    </section>
  );
}

function Verdict({ version }: { version: ChipVersion }) {
  const v = version.note;
  const count = (l: (typeof LIGHTS)[number]) => v.dimensions.filter((d) => d.light === l).length;
  return (
    <>
      <section className="panel section" aria-labelledby="cvd-h">
        <div className="panel-head">
          <h2 id="cvd-h">
            籌碼判定
            <Info
              label="籌碼判定"
              text="綠燈＝符合、黃燈＝部分符合、紅燈＝未符合。由 Gemini 依 skills/chip-cleanliness.md 的標準判定（手寫的版本是你自己的判定），不是買賣建議。各項數字的公布時間不同，請看每個數字旁邊的基準日。"
            />
          </h2>
          <span className="sub">整理於 {v.updated.replaceAll("-", "/")}{v.basis && `，籌碼基準日 ${v.basis.replaceAll("-", "/")}`}{v.model && `，由 ${v.model} 判定`}</span>
          <div className="cvd-count">
            {LIGHTS.map((l) => (
              <span key={l}>
                <i className={`cvd-dot ${l}`} aria-hidden />
                {NAME[l]} {count(l)} 項
              </span>
            ))}
          </div>
        </div>
        <div className="cvd-main">
          <Lamp light={v.light} large />
          <div>
            <p className="cvd-title">
              整體判定：{v.title}
              {v.tagline && <span className="cvd-tagline">（{v.tagline}）</span>}
              <span className="pe-tag">{NAME[v.light]}</span>
            </p>
            <p className="cvd-summary">{v.summary}</p>
            <div className="cvd-pc">
              <div>
                <h3>優點</h3>
                <ul>{v.pros.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
              <div>
                <h3>疑慮</h3>
                <ul>{v.cons.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            </div>
          </div>
        </div>
      </section>
      <div className="cvd-grid section">
        {v.dimensions.map((d, i) => (
          <Dimension key={d.title} d={d} no={i + 1} />
        ))}
      </div>
      {v.monitor && <Monitor m={v.monitor} levels={v.levels ?? []} />}
    </>
  );
}

export default function ChipVerdict({
  code,
  initial,
  fileError,
  latestDate,
}: {
  code: string;
  initial: ChipVersion[];
  fileError?: string;
  /** 資料庫裡最新的收盤日，用來提醒判定是否過時 */
  latestDate: string | null;
}) {
  const s = useNoteVersions("/api/chip-verdict", code, initial);
  const { view, live, pair } = s;
  return (
    <>
      <VersionPanel
        s={s}
        title="判定版本"
        info="按下按鈕後，程式先抓官方資料（法人、借券賣出、融資融券、當沖、外資持股、集保），再由 Gemini 依 skills/chip-cleanliness.md 的標準判定燈號並說明理由；改那個檔案就能調整標準。數字都由程式填入，Gemini 不能改。每次判定都存成新版本，不會覆蓋舊的。"
        labels={{
          create: "用 Gemini 判定",
          update: "用 Gemini 重新判定",
          busy: "抓資料並判定中（約 1～2 分鐘）",
          empty: "這檔還沒有籌碼判定。按「用 Gemini 判定」產生第一版。",
        }}
        file="data/chip-verdict.json"
        fileError={fileError}
      >
        {view && live && latestDate && latestDate > view.note.updated && (
          <p className="notice pe-notice">
            這份判定整理於 {view.note.updated}，資料庫已經有 {latestDate} 的收盤資料，建議重新判定。
          </p>
        )}
      </VersionPanel>
      {pair && <ChipCompare a={pair.a} b={pair.b} />}
      {view && <Verdict version={view} />}
    </>
  );
}
