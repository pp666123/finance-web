/** 「i」圖示，滑過或點一下顯示說明 */
export default function Info({ text, label }: { text: React.ReactNode; label: string }) {
  return (
    <button type="button" className="info" aria-label={`${label}說明`}>
      i
      <span className="tip" role="tooltip">
        {text}
      </span>
    </button>
  );
}
