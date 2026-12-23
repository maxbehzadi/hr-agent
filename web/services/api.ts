import { initialData, mockQuestions } from "@/lib/mock-data";
import type { AppData, Job, Message } from "@/lib/types";

const STORAGE_KEY = "hr-interview-agent-demo-v1";

/** Local demo adapter. Replace these methods with FastAPI calls when endpoints exist. */
export const api = {
  async load(): Promise<AppData> {
    if (typeof window === "undefined") return initialData;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) as AppData : initialData;
    } catch {
      return initialData;
    }
  },
  async save(data: AppData): Promise<void> {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  },
  async readTxt(file: File): Promise<string> {
    if (!file.name.toLowerCase().endsWith(".txt")) throw new Error("Please choose a TXT file.");
    const text = await file.text();
    if (!text.trim()) throw new Error("The TXT file is empty.");
    return text;
  },
  async saveJob(job: Job): Promise<Job> {
    if (!job.title.trim() || !job.description.trim()) throw new Error("Add a job title and description.");
    return job;
  },
  async *streamNextQuestion(answerCount: number): AsyncGenerator<string> {
    const question = mockQuestions[answerCount];
    if (!question) return;
    // The async iterable is the integration seam for a future streamed response.
    for (const word of question.split(" ")) {
      await new Promise((resolve) => setTimeout(resolve, 55));
      yield `${word} `;
    }
  },
  nextMessageId(): string { return crypto.randomUUID(); },
  createMessage(role: Message["role"], content: string): Message {
    return { id: crypto.randomUUID(), role, content };
  },
};
