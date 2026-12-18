/** 換頁時伺服器還在準備資料的畫面（各頁 loading.tsx 共用） */
export default function PageLoading({ label = "載入中…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <p className="page-loading-label">
        <span className="spinner" aria-hidden />
        {label}
      </p>
      <div className="sk sk-title" />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="panel sk-panel">
          <div className="sk sk-line" style={{ width: "40%" }} />
          <div className="sk sk-block" />
        </div>
      ))}
    </div>
  );
}
