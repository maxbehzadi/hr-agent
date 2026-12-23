import { Badge } from "./ui/badge";
import type { EvidenceStatus, InterviewStatus, RequirementPriority } from "@/lib/types";

export function EvidenceBadge({ status }: { status: EvidenceStatus }) {
  const map = { matched: ["Matched", "teal"], partial: ["Partial", "amber"], no_evidence: ["No evidence", "rose"] } as const;
  return <Badge tone={map[status][1]}>{map[status][0]}</Badge>;
}
export function PriorityBadge({ priority }: { priority: RequirementPriority }) {
  return <Badge tone={priority === "mandatory" ? "teal" : priority === "preferred" ? "amber" : "slate"}>{priority}</Badge>;
}
export function InterviewBadge({ status }: { status: InterviewStatus }) {
  const map = { pending: ["Pending", "slate"], in_progress: ["In progress", "amber"], completed: ["Completed", "teal"] } as const;
  return <Badge tone={map[status][1]}>{map[status][0]}</Badge>;
}
