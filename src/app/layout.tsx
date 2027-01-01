import type { Metadata } from "next";
import Link from "@/components/ui/Link";
import { Suspense } from "react";
import NavProgress from "@/components/ui/NavProgress";
import TopNav from "@/components/ui/TopNav";
import { TopSearch } from "@/components/ui/SearchBox";
import AiDock from "@/components/ai/AiDock";
import { alertBadgeCount } from "@/lib/signals/financeAlerts";
import "./globals.css";

export const metadata: Metadata = {
  title: "台股財報速查",
  description: "月營收、EPS、毛利率、籌碼與買賣策略；資料從公開資訊觀測站與證交所爬回，存在本機 SQLite",
};

export const dynamic = "force-dynamic";

/**
 * 網站架構（每個功能只在一個地方）：
 *   /            總覽：今天的重點、營收與 EPS 排行
 *   /stock/代號   個股：財報｜估值｜籌碼｜買賣策略｜新聞與筆記
 *   /watchlist   自選股：每檔的財報健康與最近訊號（通知對象就是這份清單）
 *   /screener    選股：因子選股回測、綜合評分排行、全市場落底清單
 *   /settings    設定：LINE 通知、資料更新
 *   右下角        AI 助理（每頁都有；在個股頁自動帶入那檔股票）
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  let alertCount = 0;
  try {
    alertCount = alertBadgeCount();
  } catch {
    /* 資料庫還沒建立時不顯示 */
  }
  return (
    // 瀏覽器擴充功能（例如沉浸式翻譯）會在 <html> 上加屬性，忽略這類不一致的警告
    <html lang="zh-Hant-TW" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@300;400;500;700&family=Noto+Serif+TC:wght@700&display=swap"
        />
      </head>
      <body>
        <Suspense fallback={null}>
          <NavProgress />
        </Suspense>
        <header className="topbar">
          <div className="wrap">
            <Link href="/" className="brand">
              台股財報速查
            </Link>
            <TopNav alertCount={alertCount} />
            <TopSearch />
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer className="wrap foot">
          資料來源：公開資訊觀測站、臺灣證券交易所與證券櫃檯買賣中心 OpenAPI。金額單位為新台幣；僅供研究參考。
        </footer>
        <AiDock />
      </body>
    </html>
  );
}
