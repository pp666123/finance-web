"use client";

/** 站內連結：和 next/link 用法一樣，另外把「這個連結正在換頁」的真實狀態回報給上方進度條 */
import NextLink, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";
import { useReportNav } from "@/lib/ui/navProgress";

function Report() {
  useReportNav(useLinkStatus().pending);
  return null;
}

export default function Link({ children, ...props }: ComponentProps<typeof NextLink>) {
  return (
    <NextLink {...props}>
      {children}
      <Report />
    </NextLink>
  );
}
