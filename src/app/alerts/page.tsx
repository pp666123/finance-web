import { redirect } from "next/navigation";

/** 舊網址：自選股警示搬到 /watchlist，通知設定搬到 /settings */
export default function OldAlerts() {
  redirect("/watchlist");
}
