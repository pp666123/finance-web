"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useReportNav } from "@/lib/ui/navProgress";

interface Hit {
  code: string;
  name: string;
  market: string | null;
  industry: string | null;
}

export function TopSearch() {
  const pathname = usePathname();
  if (pathname === "/") return null;
  return <SearchBox />;
}

export default function SearchBox({ large = false, autoFocus = false }: { large?: boolean; autoFocus?: boolean }) {
  const router = useRouter();
  const [navigating, startNavigate] = useTransition();
  useReportNav(navigating);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState("");
  const listId = useId();
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const s = q.trim();
    if (!s) {
      setHits([]);
      setSearching(false);
      setSearched("");
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(s)}`, { signal: ctrl.signal })
        .then((r) => r.json())
        .then((d: Hit[]) => {
          setHits(d);
          setActive(0);
          setOpen(true);
          setSearched(s);
          setSearching(false);
        })
        .catch((e) => {
          if (e?.name !== "AbortError") setSearching(false);
        });
    }, 150);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const go = (code: string) => {
    setOpen(false);
    setQ("");
    startNavigate(() => router.push(`/stock/${code}`));
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, hits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      const hit = hits[active];
      if (hit) go(hit.code);
      else if (/^\d{4,6}[A-Z]?$/i.test(q.trim())) go(q.trim().toUpperCase());
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className={`search${large ? " large" : ""}`} ref={boxRef}>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => hits.length && setOpen(true)}
        onKeyDown={onKey}
        placeholder={large ? "輸入股票代號或公司名稱，例如 2330 或 台積電" : "搜尋代號或名稱"}
        aria-label="搜尋股票"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls={listId}
        autoFocus={autoFocus}
        autoComplete="off"
        aria-busy={searching}
      />
      {searching && <span className="spinner search-spin" aria-label="搜尋中" />}
      {open && !searching && hits.length === 0 && searched && searched === q.trim() && (
        <ul id={listId} role="listbox">
          <li className="search-empty">找不到「{searched}」，請輸入股票代號或公司名稱</li>
        </ul>
      )}
      {open && hits.length > 0 && (
        <ul id={listId} role="listbox">
          {hits.map((h, i) => (
            <li key={h.code} role="option" aria-selected={i === active}>
              <a
                href={`/stock/${h.code}`}
                onClick={(e) => {
                  e.preventDefault();
                  go(h.code);
                }}
                onMouseEnter={() => setActive(i)}
              >
                <span className="code">{h.code}</span>
                <span>{h.name}</span>
                <span className="muted" style={{ marginLeft: "auto", fontSize: 13 }}>
                  {h.industry ?? ""}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
