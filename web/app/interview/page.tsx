"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowUp, MessageSquareText, RotateCcw, Square } from "lucide-react";
import { useAppData } from "@/components/app-provider";
import { PageHeader } from "@/components/page-header";
import { InterviewBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/field";
import { mockQuestions } from "@/lib/mock-data";
import type { Candidate } from "@/lib/types";
import { api } from "@/services/api";

export default function InterviewPage() { return <Suspense fallback={<p className="text-sm subtle">Loading interview…</p>}><InterviewWorkspace/></Suspense>; }

function InterviewWorkspace() {
  const search = useSearchParams();
  const { data, updateCandidate } = useAppData();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const candidate = data.candidates.find((item) => item.id === (selectedId ?? search.get("candidate"))) ?? data.candidates[0];
  const [answer, setAnswer] = useState("");
  const [streamText, setStreamText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const questionCount = candidate?.messages.filter((message) => message.role === "agent").length ?? 0;
  const progress = Math.min(questionCount, mockQuestions.length);

  const start = async () => { if (!candidate) return; setBusy(true); setError(""); try { await updateCandidate({ ...candidate, interviewStatus: "in_progress", interviewScore: null, messages: [api.createMessage("agent", mockQuestions[0])] }); } catch { setError("Could not start the interview."); } finally { setBusy(false); } };
  const end = async () => { if (!candidate || streaming) return; setBusy(true); try { await updateCandidate({ ...candidate, interviewStatus: "completed", interviewScore: null }); } catch { setError("Could not end the interview."); } finally { setBusy(false); } };
  const send = async () => {
    if (!candidate || !answer.trim() || streaming || busy) return;
    setError(""); setBusy(true);
    const sent = answer.trim(); setAnswer("");
    let updated: Candidate = { ...candidate, messages: [...candidate.messages, api.createMessage("candidate", sent)] };
    try {
      await updateCandidate(updated);
      if (questionCount >= mockQuestions.length) { await updateCandidate({ ...updated, interviewStatus: "completed" }); return; }
      setStreaming(true); setBusy(false);
      let next = "";
      for await (const chunk of api.streamNextQuestion(questionCount)) { next += chunk; setStreamText(next); }
      updated = { ...updated, messages: [...updated.messages, api.createMessage("agent", next.trim())] };
      await updateCandidate(updated);
    } catch { setError("The mock response could not be completed. Please try again."); }
    finally { setStreamText(""); setStreaming(false); setBusy(false); }
  };

  return <>
    <PageHeader eyebrow="Workspace / Live session" title="Technical interview." description="A guided chat simulation. Questions stream from local mock data; no AI model is connected." />
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
      <Card className="overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] p-5"><div><label className="field-label" htmlFor="interview-candidate">Candidate</label><select id="interview-candidate" className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-teal-600" value={candidate?.id ?? ""} onChange={(e) => { setSelectedId(e.target.value); setAnswer(""); setError(""); }}>{data.candidates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><p className="mt-1 text-xs subtle">{data.job.title}</p></div>{candidate && <InterviewBadge status={candidate.interviewStatus}/>}</div>
        {!candidate ? <div className="p-10 text-center"><MessageSquareText className="mx-auto mb-3 text-teal-700"/><p className="text-sm subtle">No candidates available. Add a synthetic candidate first.</p></div> : <>
          <div className="flex min-h-100 max-h-[58vh] flex-col gap-5 overflow-y-auto p-5 sm:p-7" aria-live="polite" aria-relevant="additions text">
            {candidate.messages.length ? candidate.messages.map((message) => <div key={message.id} className={`flex ${message.role === "candidate" ? "justify-end" : "justify-start"}`}><div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${message.role === "candidate" ? "rounded-br-sm bg-teal-700 text-white" : "rounded-bl-sm bg-[var(--surface-muted)] text-[var(--text)]"}`}><p className={`mb-1 text-[10px] font-bold uppercase tracking-wider ${message.role === "candidate" ? "text-teal-100" : "text-[var(--muted)]"}`}>{message.role === "candidate" ? candidate.name : "Interview agent · mock"}</p>{message.content}</div></div>) : <div className="my-auto text-center"><div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-teal-50 text-teal-700 dark:bg-teal-950"><MessageSquareText size={22}/></div><h2 className="section-title">Ready when you are</h2><p className="mx-auto mt-2 max-w-sm text-sm subtle">Start a five-question technical interview based on the sample role.</p><Button className="mt-5" onClick={start} disabled={busy}>{busy ? "Starting…" : "Start mock interview"}</Button></div>}
            {streaming && <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-[var(--surface-muted)] px-4 py-3 text-sm leading-relaxed"><p className="mb-1 text-[10px] font-bold uppercase tracking-wider subtle">Interview agent · streaming mock response</p>{streamText || <span className="subtle">Preparing next question…</span>}<span className="ml-1 inline-block h-4 w-1 bg-teal-600 align-middle" aria-hidden="true"/></div>}
          </div>
          {error && <p role="alert" className="mx-5 mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
          <div className="border-t border-[var(--border)] p-5">{candidate.interviewStatus === "in_progress" ? <><label className="field-label" htmlFor="answer">Your answer</label><div className="flex items-end gap-3"><Textarea id="answer" className="min-h-20" placeholder="Write a technical answer…" value={answer} onChange={(e) => setAnswer(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} disabled={streaming || busy}/><Button size="icon" aria-label="Send answer" onClick={send} disabled={!answer.trim() || streaming || busy}><ArrowUp size={18}/></Button></div><div className="mt-3 flex items-center justify-between gap-3"><span className="text-xs subtle">Enter to send · Shift + Enter for a new line</span><Button variant="danger" size="sm" onClick={end} disabled={streaming || busy}><Square size={13}/> End interview</Button></div></> : candidate.interviewStatus === "completed" ? <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm subtle">Interview ended. This demo does not evaluate new answers automatically.</p><Button variant="secondary" size="sm" onClick={start}><RotateCcw size={14}/> Restart mock interview</Button></div> : <p className="text-sm subtle">Start the interview above to enable answer input.</p>}</div>
        </>}
      </Card>
      <div className="space-y-4"><Card className="p-5"><p className="eyebrow mb-2">Session progress</p><div className="flex items-end justify-between"><span className="display text-3xl">{progress}<span className="text-xl subtle"> / {mockQuestions.length}</span></span><span className="text-xs subtle">Questions</span></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-[var(--surface-muted)]"><div className="h-full rounded-full bg-teal-600" style={{width:`${progress / mockQuestions.length * 100}%`}}/></div><p className="mt-4 text-xs leading-relaxed subtle">Question order is predetermined for this demo. Future backend streaming can replace the local async question generator.</p></Card><Card className="p-5"><p className="eyebrow mb-2">Interview scope</p><h2 className="section-title">{data.job.title}</h2><div className="mt-4 flex flex-wrap gap-2">{data.job.requirements.slice(0,6).map((r) => <span key={r.id} className="rounded-md border border-[var(--border)] px-2 py-1 text-xs subtle">{r.text}</span>)}</div></Card></div>
    </div>
  </>;
}
