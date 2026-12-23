// What is kept of each request and of each answer of the assistant, to measure the SLOs (docs/slo.md, API-10 and API-11).
// Never who asks, nor what they send or receive: a field that could carry it does not belong here.
import type { AssistantErrorCode, AssistantEvent } from "../assistant/types.ts";

export interface RequestRecord {
  type: "request";
  method: string;
  route: string;
  status: number;
  ms: number;
}

export type AnswerOutcome = "answered" | "no_answer" | "approval" | "rejected" | "failed" | "abandoned";

export interface AnswerRecord {
  type: "answer";
  outcome: AnswerOutcome;
  code?: AssistantErrorCode;
  /** Until the person saw something of the answer. `null`: they never did. */
  firstMs: number | null;
  ms: number;
}

export type ApiRecord = RequestRecord | AnswerRecord;
export type WriteRecord = (record: ApiRecord) => void;

/** One JSON per record: Cloudflare turns its fields into columns. */
export const writeToLog: WriteRecord = (record) => console.log(JSON.stringify(record));

// Only "failed" is ours. A new code does not compile until someone decides what it is.
const OUTCOMES: Record<AssistantErrorCode, AnswerOutcome> = {
  NO_ANSWER: "no_answer",
  EMPTY_QUESTION: "rejected",
  QUESTION_TOO_LONG: "rejected",
  THREAD_NOT_FOUND: "rejected",
  QUESTION_LIMIT: "rejected",
  NOTHING_TO_DECIDE: "rejected",
  VERSION_CONFLICT: "rejected",
  UNAVAILABLE: "failed",
  ASSISTANT_UNAVAILABLE: "failed",
};

interface RecordOptions {
  signal: AbortSignal; // whoever asks left
  write: (record: AnswerRecord) => void;
  now?: () => number;
}

/** The same events. When they end, or when nobody wants more, it writes how it went: the HTTP status is 200 either way. */
export async function* recordAnswer(events: AsyncGenerator<AssistantEvent>, { signal, write, now = Date.now }: RecordOptions): AsyncGenerator<AssistantEvent> {
  const start = now();
  let firstMs: number | null = null;
  // Until an event says otherwise: leaving is the only end without one.
  let end: Pick<AnswerRecord, "outcome" | "code"> = { outcome: "abandoned" };
  try {
    for await (const event of events) {
      if (event.type === "text" || event.type === "approval") firstMs ??= now() - start;
      if (event.type === "done") end = { outcome: "answered" };
      if (event.type === "approval") end = { outcome: "approval" };
      if (event.type === "error") end = { outcome: OUTCOMES[event.code], code: event.code };
      yield event;
    }
  } catch (error) {
    end = { outcome: "failed" };
    throw error;
  } finally {
    // Leaving cancels the call to the model, which then fails.
    if (signal.aborted && end.outcome === "failed") end = { outcome: "abandoned" };
    write({ type: "answer", ...end, firstMs, ms: now() - start });
  }
}
