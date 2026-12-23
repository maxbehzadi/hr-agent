"use client";

import { useEffect, useState } from "react";
import { FileUp, Plus, Save, Trash2 } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { PriorityBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/field";
import type { Job, RequirementPriority } from "@/lib/types";
import { api } from "@/services/api";

export default function JobDescriptionPage() {
  const { data, ready, updateJob } = useAppData();
  const [draft, setDraft] = useState<Job>(data.job);
  useEffect(() => { if (ready) setDraft(data.job); }, [ready, data.job]);
  const [newRequirement, setNewRequirement] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (next: Partial<Job>) => { setDraft((current) => ({ ...current, ...next })); setFeedback(""); };
  const upload = async (file?: File) => { if (!file) return; try { const description = await api.readTxt(file); set({ description }); setError(""); setFeedback("TXT loaded. Review the content and save when ready."); } catch (e) { setError(e instanceof Error ? e.message : "Could not read the file."); } };
  const save = async () => { setSaving(true); setError(""); try { await updateJob(await api.saveJob(draft)); setFeedback("Job description saved to this browser."); } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); } finally { setSaving(false); } };
  const addRequirement = () => { if (!newRequirement.trim()) return; set({ requirements: [...draft.requirements, { id: crypto.randomUUID(), text: newRequirement.trim(), priority: "unspecified" }] }); setNewRequirement(""); };
  return <>
    <PageHeader eyebrow="Workspace / Position" title="Define the role." description="Review the position text and maintain technical requirements. Requirement labels below are editable demo data, not live AI extraction." action={<Button onClick={save} disabled={saving}><Save size={16}/>{saving ? "Saving…" : "Save position"}</Button>}/>
    <div className="grid gap-6 xl:grid-cols-[1.05fr_.95fr]">
      <Card className="p-5 sm:p-7"><div className="mb-6 flex items-start justify-between gap-4"><div><p className="eyebrow mb-2">01 / Source</p><h2 className="section-title">Job description</h2></div><label className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 text-xs font-bold hover:bg-[var(--surface-muted)]"><FileUp size={15}/> Upload TXT<input className="sr-only" type="file" accept=".txt,text/plain" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label></div>
        <div className="space-y-5"><div><label className="field-label" htmlFor="job-title">Job title</label><Input id="job-title" value={draft.title} onChange={(e) => set({ title: e.target.value })}/></div><div><label className="field-label" htmlFor="job-description">Description</label><Textarea id="job-description" className="min-h-75 leading-relaxed" value={draft.description} onChange={(e) => set({ description: e.target.value })}/><p className="mt-2 text-xs subtle">Paste text or upload a UTF-8 TXT file. Changes remain local until saved.</p></div></div>
        {error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-300">{error}</p>}{feedback && <p role="status" className="mt-4 rounded-lg bg-teal-50 p-3 text-sm text-teal-800 dark:bg-teal-950 dark:text-teal-300">{feedback}</p>}
      </Card>
      <Card className="p-5 sm:p-7"><p className="eyebrow mb-2">02 / Evidence framework</p><h2 className="section-title">Technical requirements</h2><p className="mt-2 mb-5 text-sm subtle">Seeded from the sample role. Edit items and priority to prepare the mock assessment.</p>
        <div className="space-y-3">{draft.requirements.map((requirement, index) => <div key={requirement.id} className="rounded-lg border border-[var(--border)] p-3"><div className="flex items-center justify-between gap-2"><span className="mono text-xs subtle">{String(index+1).padStart(2,"0")}</span><div className="flex items-center gap-2"><PriorityBadge priority={requirement.priority}/><button type="button" className="rounded p-1 text-[var(--muted)] hover:text-rose-600 focus-visible:outline-2 focus-visible:outline-teal-600" aria-label={`Remove ${requirement.text}`} onClick={() => set({ requirements: draft.requirements.filter((r) => r.id !== requirement.id) })}><Trash2 size={15}/></button></div></div><Input aria-label={`Requirement ${index+1}`} className="mt-2" value={requirement.text} onChange={(e) => set({ requirements: draft.requirements.map((r) => r.id === requirement.id ? {...r,text:e.target.value} : r) })}/><label className="mt-2 flex items-center gap-2 text-xs subtle">Priority<select className="rounded border border-[var(--border)] bg-[var(--surface)] p-1 text-[var(--text)]" value={requirement.priority} onChange={(e) => set({ requirements: draft.requirements.map((r) => r.id === requirement.id ? {...r,priority:e.target.value as RequirementPriority} : r) })}><option value="mandatory">Mandatory</option><option value="preferred">Preferred</option><option value="unspecified">Unspecified</option></select></label></div>)}</div>
        {!draft.requirements.length && <div className="rounded-lg border border-dashed border-[var(--border)] p-5 text-sm subtle">No requirements yet. Add one below.</div>}
        <div className="mt-5 flex gap-2"><Input aria-label="New requirement" placeholder="Add a technical requirement" value={newRequirement} onChange={(e) => setNewRequirement(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRequirement(); } }}/><Button variant="secondary" size="icon" onClick={addRequirement} aria-label="Add requirement"><Plus size={18}/></Button></div>
      </Card>
    </div>
  </>;
}
