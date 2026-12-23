"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2, CircleDashed, FileText, MessageSquareText, Plus, Users } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { InterviewBadge } from "@/components/status";
import { Card } from "@/components/ui/card";

export default function OverviewPage() {
  const { data } = useAppData();
  const completed = data.candidates.filter((candidate) => candidate.interviewStatus === "completed").length;
  const pending = data.candidates.filter((candidate) => candidate.interviewStatus === "pending").length;
  const stats = [
    { label: "Total candidates", value: data.candidates.length, icon: Users },
    { label: "Completed interviews", value: completed, icon: CheckCircle2 },
    { label: "Pending interviews", value: pending, icon: CircleDashed },
  ];
  return <>
    <PageHeader eyebrow="Workspace / Overview" title="A clearer view of every interview." description="Explore a synthetic technical interview workflow, from job requirements to evidence and evaluation." action={<Link href="/candidates" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"><Plus size={16}/> Add candidate</Link>}/>
    <div className="grid gap-4 md:grid-cols-3">{stats.map(({ label, value, icon: Icon }) => <Card key={label} className="p-5 sm:p-6"><div className="mb-7 flex items-center justify-between"><span className="text-sm font-semibold subtle">{label}</span><Icon size={18} className="text-teal-700 dark:text-teal-400"/></div><div className="display text-4xl">{value.toString().padStart(2,"0")}</div></Card>)}</div>
    <div className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <Card className="overflow-hidden"><div className="flex items-center justify-between border-b border-[var(--border)] p-5 sm:p-6"><div><p className="eyebrow mb-2">Active position</p><h2 className="section-title">{data.job.title}</h2></div><div className="rounded-lg bg-teal-50 p-3 text-teal-700 dark:bg-teal-950 dark:text-teal-300"><FileText size={20}/></div></div><div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6"><div><div className="display text-3xl">{data.job.requirements.length}</div><p className="mt-1 text-sm subtle">Technical requirements</p></div><div><div className="display text-3xl">{data.job.requirements.filter((r) => r.priority === "mandatory").length}</div><p className="mt-1 text-sm subtle">Marked mandatory</p></div></div><Link href="/job-description" className="flex items-center justify-between border-t border-[var(--border)] px-6 py-4 text-sm font-bold text-teal-700 hover:bg-[var(--surface-muted)] dark:text-teal-300">Review job description <ArrowRight size={17}/></Link></Card>
      <Card className="p-5 sm:p-6"><p className="eyebrow mb-2">Quick actions</p><h2 className="section-title mb-5">Continue your workflow</h2><div className="space-y-2"><Link href="/job-description" className="flex items-center gap-3 rounded-lg border border-[var(--border)] p-3 text-sm font-semibold hover:bg-[var(--surface-muted)]"><FileText size={18} className="text-teal-700"/> Edit job requirements <ArrowRight size={16} className="ml-auto subtle"/></Link><Link href="/candidates" className="flex items-center gap-3 rounded-lg border border-[var(--border)] p-3 text-sm font-semibold hover:bg-[var(--surface-muted)]"><Users size={18} className="text-teal-700"/> Review candidates <ArrowRight size={16} className="ml-auto subtle"/></Link><Link href="/interview" className="flex items-center gap-3 rounded-lg border border-[var(--border)] p-3 text-sm font-semibold hover:bg-[var(--surface-muted)]"><MessageSquareText size={18} className="text-teal-700"/> Open interview <ArrowRight size={16} className="ml-auto subtle"/></Link></div></Card>
    </div>
    <Card className="mt-6"><div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-5 sm:px-6"><div><p className="eyebrow mb-1">Activity</p><h2 className="section-title">Recent candidates</h2></div><Link href="/candidates" className="text-sm font-bold text-teal-700 dark:text-teal-300">View all</Link></div><div className="divide-y divide-[var(--border)]">{data.candidates.length ? data.candidates.slice(0,4).map((candidate) => <div key={candidate.id} className="flex flex-wrap items-center gap-3 px-5 py-4 sm:px-6"><div className="flex size-9 items-center justify-center rounded-full bg-[var(--surface-muted)] text-xs font-bold">{candidate.name.split(" ").map((n)=>n[0]).join("")}</div><div className="min-w-0 flex-1"><p className="text-sm font-bold">{candidate.name}</p><p className="text-xs subtle">{candidate.headline}</p></div><InterviewBadge status={candidate.interviewStatus}/></div>) : <p className="p-6 text-sm subtle">No candidates yet. Add a synthetic candidate to begin.</p>}</div></Card>
    <p className="mt-6 text-xs subtle">All candidate data and numerical scores in this workspace are educational simulations.</p>
  </>;
}
