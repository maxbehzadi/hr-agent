import { Badge } from "./ui/badge";
import type { EvidenceStatus, RequirementPriority, WorkflowStatus } from "@/lib/types";

export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const map = {
    matched: ["Matched", "teal"],
    partial: ["Partial", "amber"],
    no_evidence: ["No evidence", "rose"],
  } as const;
  return <Badge tone={map[status][1]}>{map[status][0]}</Badge>;
}

export function PriorityBadge({ priority }: { priority: RequirementPriority }) {
  return (
    <Badge tone={priority === "mandatory" ? "teal" : priority === "preferred" ? "amber" : "slate"}>
      {priority}
    </Badge>
  );
}

const workflowBadgeMap: Record<WorkflowStatus, { label: string; tone: "teal" | "amber" | "rose" | "slate" }> = {
  draft: { label: "Draft", tone: "slate" },
  approved: { label: "Approved", tone: "teal" },
  interview_eligible: { label: "Interview eligible", tone: "teal" },
  resume_rejected: { label: "Resume rejected", tone: "rose" },
  interview_ready: { label: "Interview ready", tone: "teal" },
  interview_in_progress: { label: "In progress", tone: "amber" },
  interview_completed: { label: "Completed", tone: "amber" },
  evaluated: { label: "Evaluated", tone: "teal" },
  error: { label: "Error", tone: "rose" },
};

export function WorkflowStatusBadge({ status }: { status: WorkflowStatus }) {
  const config = workflowBadgeMap[status] ?? workflowBadgeMap.error;
  return <Badge tone={config.tone}>{config.label}</Badge>;
}
