"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { initialData } from "@/lib/mock-data";
import type { AppData, Candidate, Job } from "@/lib/types";
import { api } from "@/services/api";

interface AppContextValue {
  data: AppData;
  ready: boolean;
  updateJob: (job: Job) => Promise<void>;
  addCandidate: (candidate: Candidate) => Promise<void>;
  updateCandidate: (candidate: Candidate) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<AppData>(initialData);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api.load().then((loaded) => { setData(loaded); setReady(true); });
  }, []);

  const commit = useCallback(async (next: AppData) => {
    await api.save(next);
    setData(next);
  }, []);

  const updateJob = async (job: Job) => commit({ ...data, job });
  const addCandidate = async (candidate: Candidate) => commit({ ...data, candidates: [...data.candidates, candidate] });
  const updateCandidate = async (candidate: Candidate) => commit({ ...data, candidates: data.candidates.map((item) => item.id === candidate.id ? candidate : item) });

  return <AppContext.Provider value={{ data, ready, updateJob, addCandidate, updateCandidate }}>{children}</AppContext.Provider>;
}

export function useAppData(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useAppData must be used inside AppProvider");
  return context;
}
