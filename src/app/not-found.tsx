import Link from "@/components/ui/Link";

export default function NotFound() {
  return (
    <div className="empty" style={{ padding: "80px 0" }}>
      <strong>資料庫裡沒有這家公司</strong>
      可能是代號打錯，或還沒爬到它的資料。<Link href="/">回首頁</Link>更新資料後再試一次。
    </div>
  );
}
