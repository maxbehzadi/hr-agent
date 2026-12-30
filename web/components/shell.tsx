"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlignLeft,
  ChartNoAxesCombined,
  ChevronLeft,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Menu,
  MessageSquareText,
  Moon,
  Sun,
  Users,
  X,
} from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { ExecutionVisualizer } from "@/components/execution-visualizer";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";

const navigation = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/job-description", label: "Job description", icon: FileText },
  { href: "/candidates", label: "Resume assessment", icon: Users },
  { href: "/interview", label: "Interview", icon: MessageSquareText },
  { href: "/results", label: "Reports & compare", icon: ChartNoAxesCombined },
  { href: "/evaluations", label: "Evaluations", icon: ClipboardList },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { health } = useAppData();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const selected = localStorage.getItem("hr-theme") === "dark";
    setDark(selected);
    document.documentElement.classList.toggle("dark", selected);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("hr-theme", next ? "dark" : "light");
  };

  const apiBadge = !health
    ? { label: "API offline", tone: "rose" as const }
    : health.mode === "mock"
      ? { label: "Mock mode", tone: "amber" as const }
      : health.backend_available
        ? { label: "Live backend", tone: "teal" as const }
        : { label: "Backend unavailable", tone: "rose" as const };

  return (
    <div className="min-h-screen lg:flex">
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-65 flex-col bg-[#162b27] text-slate-100 transition-[width,transform] duration-200 lg:sticky lg:top-0 lg:h-screen",
          collapsed && "lg:w-19",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >
        <div className="flex h-20 items-center gap-3 border-b border-white/10 px-5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-teal-300/30 bg-teal-300/10 text-teal-200">
            <AlignLeft size={20} />
          </div>
          <div className={cn("min-w-0", collapsed && "lg:hidden")}>
            <div className="text-[15px] font-bold tracking-tight">Interview Studio</div>
            <div className="text-[11px] text-slate-400">EDUCATIONAL SIMULATION</div>
          </div>
          <button
            type="button"
            className="ml-auto rounded-md p-1 text-slate-300 hover:bg-white/10 lg:hidden"
            aria-label="Close menu"
            onClick={() => setMobileOpen(false)}
          >
            <X size={20} />
          </button>
        </div>
        <div
          className={cn(
            "px-5 pt-8 pb-3 text-[10px] font-bold tracking-[.18em] text-slate-500",
            collapsed && "lg:hidden",
          )}
        >
          WORKFLOW
        </div>
        <nav aria-label="Main navigation" className="flex-1 space-y-1 px-3">
          {navigation.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              title={collapsed ? label : undefined}
              aria-current={pathname === href ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm text-slate-300 transition-colors hover:bg-white/8 hover:text-white",
                pathname === href && "bg-teal-300/12 font-semibold text-teal-200",
                collapsed && "lg:justify-center",
              )}
            >
              <Icon size={18} className="shrink-0" />
              <span className={cn(collapsed && "lg:hidden")}>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="border-t border-white/10 p-3">
          <div
            className={cn(
              "mb-3 rounded-lg border border-teal-200/15 bg-teal-200/5 p-3",
              collapsed && "lg:hidden",
            )}
          >
            <div className="mb-1 text-xs font-bold text-teal-200">Educational simulation</div>
            <p className="text-xs leading-relaxed text-slate-400">
              Synthetic candidates only. Not for real hiring decisions.
            </p>
          </div>
          <button
            type="button"
            className="hidden min-h-10 w-full items-center gap-3 rounded-lg px-3 text-sm text-slate-400 hover:bg-white/8 hover:text-white lg:flex"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            <ChevronLeft size={18} className={cn("transition-transform", collapsed && "rotate-180")} />
            <span className={cn(collapsed && "lg:hidden")}>Collapse sidebar</span>
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="sticky top-0 z-20">
          <header className="flex h-17 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--background)]/95 px-5 backdrop-blur-md sm:px-8 lg:px-11">
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="rounded-lg p-2 hover:bg-[var(--surface-muted)] lg:hidden"
                onClick={() => setMobileOpen(true)}
                aria-label="Open menu"
              >
                <Menu size={21} />
              </button>
              <span className="text-xs font-bold uppercase tracking-[.14em] text-[var(--muted)]">
                Educational recruitment simulation
              </span>
            </div>
            <div className="flex items-center gap-3">
              <Badge tone={apiBadge.tone} className="hidden sm:inline-flex">
                {apiBadge.label}
              </Badge>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={toggleTheme}
                aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              >
                {dark ? <Sun size={18} /> : <Moon size={18} />}
              </Button>
            </div>
          </header>
          <ExecutionVisualizer />
        </div>
        <main className="mx-auto w-full max-w-[1500px] px-5 py-8 sm:px-8 lg:px-11 lg:py-11">
          {children}
        </main>
      </div>
    </div>
  );
}
