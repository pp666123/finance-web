import Link from "@/components/ui/Link";

export interface PageTab {
  key: string;
  label: string;
  href: string;
}

/** 每一頁最上方：標題、一句說明、右側動作、分頁 */
export default function PageHeader({
  title,
  lede,
  actions,
  tabs,
  current,
  children,
}: {
  title: React.ReactNode;
  lede?: React.ReactNode;
  actions?: React.ReactNode;
  tabs?: PageTab[];
  current?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className={`ph${tabs ? " has-tabs" : ""}`}>
      <div className="ph-row">
        <div className="ph-text">
          <h1>{title}</h1>
          {lede && <p className="ph-lede">{lede}</p>}
        </div>
        {actions && <div className="ph-actions">{actions}</div>}
      </div>
      {children}
      {tabs && (
        <nav className="ph-tabs" aria-label="分頁">
          {tabs.map((t) => (
            <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined} scroll={false}>
              {t.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
