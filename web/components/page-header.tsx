import type { ReactNode } from "react";

export function PageHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="mb-8 flex flex-wrap items-end justify-between gap-5"><div className="max-w-2xl"><p className="eyebrow mb-3">{eyebrow}</p><h1 className="page-title">{title}</h1><p className="page-description mt-3">{description}</p></div>{action}</div>;
}
