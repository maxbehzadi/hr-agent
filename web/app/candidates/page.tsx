"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, FileUp, Plus, UserRound } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { EvidenceBadge, InterviewBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/field";
import type { Candidate } from "@/lib/types";
import { api } from "@/services/api";

export default function CandidatesPage() {
  const { data, addCandidate } = useAppData();
  const [name, setName] = useState("");
  const [headline, setHeadline] = useState("");
  const [resume, setResume] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const upload = async (file?: File) => { if (!file) return; try { setResume(await api.readTxt(file)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Could not read the file."); } };
  const add = async () => {
    setError(""); setSuccess("");
    if (!name.trim() || !resume.trim()) { setError("Add a candidate name and resume content."); return; }
    setAdding(true);
    try {
      const candidate: Candidate = { id: crypto.randomUUID(), name: name.trim(), headline: headline.trim() || "Synthetic candidate", resume: resume.trim(), resumeScore: null, interviewScore: null, interviewStatus: "pending", evidence: [], strengths: [], improvements: [], messages: [] };
      await addCandidate(candidate); setName(""); setHeadline(""); setResume(""); setSuccess(`${candidate.name} added. Assessment is pending; no score was generated.`);
    } catch { setError("Could not save this candidate in the browser."); } finally { setAdding(false); }
  };
  return <>
    <PageHeader eyebrow="Workspace / People" title="Synthetic candidates." description="Add multiple fictional profiles, inspect seeded resume evidence, and launch a mock technical interview." />
    <div className="grid items-start gap-6 xl:grid-cols-[.8fr_1.2fr]">
      <Card className="p-5 sm:p-7"><p className="eyebrow mb-2">01 / Add profile</p><h2 className="section-title mb-5">New candidate</h2><div className="space-y-4"><div><label className="field-label" htmlFor="candidate-name">Candidate name</label><Input id="candidate-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Jordan Lee"/></div><div><label className="field-label" htmlFor="candidate-headline">Short description <span className="font-normal subtle">(optional)</span></label><Input id="candidate-headline" value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="e.g. Backend developer"/></div><div><div className="mb-2 flex items-center justify-between"><label className="field-label mb-0" htmlFor="candidate-resume">Resume content</label><label className="cursor-pointer text-xs font-bold text-teal-700 hover:underline dark:text-teal-300"><FileUp size={14} className="mr-1 inline"/>Upload TXT<input className="sr-only" type="file" accept=".txt,text/plain" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }}/></label></div><Textarea id="candidate-resume" className="min-h-48" value={resume} onChange={(e) => setResume(e.target.value)} placeholder="Paste a synthetic resume here…"/></div><Button onClick={add} disabled={adding} className="w-full"><Plus size={16}/>{adding ? "Adding…" : "Add candidate"}</Button></div>{error && <p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}{success && <p role="status" className="mt-4 text-sm text-teal-700 dark:text-teal-300">{success}</p>}<p className="mt-4 text-xs leading-relaxed subtle">New profiles stay unassessed. The frontend does not generate evidence or scores.</p></Card>
      <div className="space-y-4"><div className="flex items-center justify-between"><div><p className="eyebrow mb-2">02 / Review</p><h2 className="section-title">Candidate list <span className="font-normal subtle">({data.candidates.length})</span></h2></div></div>{data.candidates.length ? data.candidates.map((candidate) => <Card key={candidate.id} className="overflow-hidden"><div className="flex flex-wrap items-start gap-4 p-5"><div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-300"><UserRound size={19}/></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{candidate.name}</h3><InterviewBadge status={candidate.interviewStatus}/></div><p className="mt-1 text-xs subtle">{candidate.headline}</p></div><div className="text-right"><p className="display text-2xl">{candidate.resumeScore === null ? "—" : `${candidate.resumeScore}%`}</p><p className="text-[10px] font-bold uppercase tracking-wider subtle">Simulated resume score</p></div></div><div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-3"><button className="text-xs font-bold text-teal-700 hover:underline dark:text-teal-300" onClick={() => setExpanded(expanded === candidate.id ? null : candidate.id)} aria-expanded={expanded === candidate.id}>{expanded === candidate.id ? "Hide" : "View"} resume assessment</button><Link href={`/interview?candidate=${encodeURIComponent(candidate.id)}`} className="inline-flex items-center gap-1 text-xs font-bold text-[var(--text)] hover:text-teal-700">{candidate.interviewStatus === "pending" ? "Start interview" : "Open interview"}<ArrowRight size={14}/></Link></div>{expanded === candidate.id && <div className="border-t border-[var(--border)] bg-[var(--surface-muted)] p-5"><div className="mb-4"><h4 className="text-xs font-bold uppercase tracking-wider subtle">Resume preview</h4><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs leading-relaxed">{candidate.resume}</pre></div><h4 className="text-xs font-bold uppercase tracking-wider subtle">Requirement evidence</h4>{candidate.evidence.length ? <div className="mt-2 space-y-2">{candidate.evidence.map((item) => <div key={item.requirementId} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-bold">{data.job.requirements.find((r) => r.id === item.requirementId)?.text ?? item.requirementId}</p><EvidenceBadge status={item.status}/></div><p className="mt-1 text-xs subtle">{item.detail}</p></div>)}</div> : <p className="mt-2 text-sm subtle">Assessment pending. No AI analysis has run for this profile.</p>}</div>}</Card>) : <Card className="p-8 text-center text-sm subtle">No candidates yet. Add a synthetic resume to begin.</Card>}</div>
    </div>
  </>;
}
