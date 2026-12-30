"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type {
  CandidateAssessment,
  CandidateRecord,
  CandidateReport,
  HealthStatus,
  JobProfile,
  WorkflowStatus,
} from "@/lib/types";
import { api } from "@/services/api";

const SESSION_KEY = "hr-interview-agent-workflow-v2";

interface PersistedState {
  jobProfile: JobProfile | null;
  jobSourceText: string;
  candidates: CandidateRecord[];
}

interface AppContextValue {
  ready: boolean;
  health: HealthStatus | null;
  healthError: string | null;
  refreshHealth: () => Promise<void>;
  jobProfile: JobProfile | null;
  jobSourceText: string;
  candidates: CandidateRecord[];
  setJobProfile: (profile: JobProfile | null) => void;
  setJobSourceText: (text: string) => void;
  upsertCandidateAssessment: (assessment: CandidateAssessment) => void;
  setCandidateSession: (candidateId: string, sessionId: string, status: WorkflowStatus) => void;
  setCandidateStatus: (candidateId: string, status: WorkflowStatus, lastError?: string | null) => void;
  setCandidateReport: (candidateId: string, report: CandidateReport) => void;
  resetWorkspace: () => void;
}

const emptyState: PersistedState = {
  jobProfile: null,
  jobSourceText: "",
  candidates: [],
};

const AppContext = createContext<AppContextValue | null>(null);

function loadPersisted(): PersistedState {
  if (typeof window === "undefined") return emptyState;
  try {
    // Persistence is opt-in for explicitly synthetic examples only.
    if (process.env.NEXT_PUBLIC_PERSIST_SYNTHETIC_STATE !== "true") {
      window.sessionStorage.removeItem(SESSION_KEY);
      return emptyState;
    }
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return emptyState;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      jobProfile: parsed.jobProfile ?? null,
      jobSourceText: typeof parsed.jobSourceText === "string" ? parsed.jobSourceText : "",
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
    };
  } catch {
    return emptyState;
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedState>(emptyState);
  const [ready, setReady] = useState(false);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const refreshHealth = useCallback(async () => {
    try {
      const result = await api.health();
      setHealth(result);
      setHealthError(null);
    } catch (error) {
      setHealth(null);
      setHealthError(error instanceof Error ? error.message : "Backend API unavailable.");
    }
  }, []);

  useEffect(() => {
    setState(loadPersisted());
    setReady(true);
    void refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    if (!ready || typeof window === "undefined") return;
    try {
      if (process.env.NEXT_PUBLIC_PERSIST_SYNTHETIC_STATE === "true") {
        window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(state));
      } else {
        window.sessionStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage quota errors in restricted browsing modes
    }
  }, [ready, state]);

  const setJobProfile = useCallback((profile: JobProfile | null) => {
    setState((current) => ({ ...current, jobProfile: profile }));
  }, []);

  const setJobSourceText = useCallback((text: string) => {
    setState((current) => ({ ...current, jobSourceText: text }));
  }, []);

  const upsertCandidateAssessment = useCallback((assessment: CandidateAssessment) => {
    setState((current) => {
      const existing = current.candidates.find((c) => c.assessment.candidate_id === assessment.candidate_id);
      const record: CandidateRecord = existing
        ? { ...existing, assessment, status: assessment.status, lastError: null }
        : {
            assessment,
            status: assessment.status,
            sessionId: null,
            report: null,
            lastError: null,
          };
      const others = current.candidates.filter((c) => c.assessment.candidate_id !== assessment.candidate_id);
      return { ...current, candidates: [record, ...others] };
    });
  }, []);

  const setCandidateSession = useCallback((candidateId: string, sessionId: string, status: WorkflowStatus) => {
    setState((current) => ({
      ...current,
      candidates: current.candidates.map((item) =>
        item.assessment.candidate_id === candidateId
          ? { ...item, sessionId, status, lastError: null }
          : item,
      ),
    }));
  }, []);

  const setCandidateStatus = useCallback(
    (candidateId: string, status: WorkflowStatus, lastError: string | null = null) => {
      setState((current) => {
        const target = current.candidates.find((item) => item.assessment.candidate_id === candidateId);
        if (!target || (target.status === status && target.lastError === lastError)) {
          return current;
        }
        return {
          ...current,
          candidates: current.candidates.map((item) =>
            item.assessment.candidate_id === candidateId
              ? { ...item, status, lastError }
              : item,
          ),
        };
      });
    },
    [],
  );

  const setCandidateReport = useCallback((candidateId: string, report: CandidateReport) => {
    setState((current) => ({
      ...current,
      candidates: current.candidates.map((item) =>
        item.assessment.candidate_id === candidateId
          ? {
              ...item,
              assessment: report.assessment,
              sessionId: report.session_id ?? item.sessionId,
              report,
              status: report.status,
              lastError: null,
            }
          : item,
      ),
    }));
  }, []);

  const resetWorkspace = useCallback(() => {
    setState(emptyState);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // ignore
      }
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        ready,
        health,
        healthError,
        refreshHealth,
        jobProfile: state.jobProfile,
        jobSourceText: state.jobSourceText,
        candidates: state.candidates,
        setJobProfile,
        setJobSourceText,
        upsertCandidateAssessment,
        setCandidateSession,
        setCandidateStatus,
        setCandidateReport,
        resetWorkspace,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppData(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error("useAppData must be used inside AppProvider");
  return context;
}
