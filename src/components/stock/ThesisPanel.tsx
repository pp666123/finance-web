"use client";

import type { Thesis } from "@/lib/ai/theses";
import Info from "@/components/ui/Info";

const STATUS: Record<string, { text: string; cls: string }> = {
  watching: { text: "追蹤中", cls: "th-watch" },
  pending: { text: "等股價反應", cls: "th-pending" },
  holds: { text: "成立", cls: "th-holds" },
  broken: { text: "有問題", cls: "th-broken" },
  weakened: { text: "影響減弱", cls: "th-weak" },
};

const num = (v: number | null, unit: string | null) =>
  v == null ? "—" : unit === "張" ? `${Math.round(v).toLocaleString()} 張` : `${Math.round(v * 100) / 100}${unit ?? ""}`;

export default function ThesisPanel({
  theses,
  busy,
  error,
  onRefresh,
  onClose,
}: {
  theses: Thesis[];
  busy: string | null;
  error: string | null;
  onRefresh: () => void;
  onClose: (id: number) => void;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          追蹤中的假說
          <Info
            label="假說追蹤"
            text="AI 用某個原因解釋股價（例如「因為 CPI 高於預期而大跌」）時，會記下該指標的數值與當時股價。指標公布新一期後，比較公布後 5 個交易日內股價相對 0050 的表現：指標改善但股價沒有跟著反彈，就標為「有問題」，代表原本的解釋可能不完整；指標惡化股價卻上漲，標為「影響減弱」。有問題的假說也會出現在自選股警示。"
          />
        </h2>
        {busy ? (
          <span className="sub">
            <span className="spinner" aria-hidden />
            {busy}
          </span>
        ) : (
          theses.length > 0 && (
            <button type="button" className="link-btn" onClick={onRefresh}>
              更新指標
            </button>
          )
        )}
      </div>
      <div className="panel-body">
        {error && <p className="notice" style={{ marginTop: 0 }}>{error}</p>}
        {theses.length === 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            問「為什麼漲／跌」這類問題時，AI 給出的原因會自動變成可追蹤的指標。
          </p>
        ) : (
          <ul className="th-list">
            {theses.map((t) => {
              const s = STATUS[t.status] ?? STATUS.watching;
              const changed = t.last_period && t.last_period !== t.baseline_period;
              return (
                <li key={t.id} className={`th-item ${s.cls}`}>
                  <div className="th-top">
                    <span className="th-pill">{s.text}</span>
                    <strong>{t.driver}</strong>
                    <button type="button" className="th-x" title="停止追蹤" aria-label="停止追蹤" onClick={() => onClose(t.id)}>
                      ×
                    </button>
                  </div>
                  <p className="th-why">{t.statement}</p>
                  <div className="th-vals">
                    <span>
                      {t.baseline_period ?? "基準"} <b>{num(t.baseline_value, t.unit)}</b>
                    </span>
                    {changed && (
                      <>
                        <span className="th-arrow">→</span>
                        <span>
                          {t.last_period} <b>{num(t.last_value, t.unit)}</b>
                        </span>
                      </>
                    )}
                    <span className="th-dir">{t.adverse_direction === "up" ? "往上不利" : "往下不利"}</span>
                  </div>
                  {t.verdict && <p className="th-verdict">{t.verdict}</p>}
                  <p className="th-meta">
                    {t.baseline_date} 建立{t.baseline_price != null && `，當時收盤 ${t.baseline_price}`}
                    {t.next_release && !changed && `｜下次公布 ${t.next_release}`}
                    {t.links && t.links.length > 0 && (
                      <>
                        ｜
                        <a href={t.links[0].uri} target="_blank" rel="noreferrer">
                          來源
                        </a>
                      </>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
