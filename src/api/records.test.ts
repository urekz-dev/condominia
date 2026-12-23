import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AssistantEvent } from "../assistant/types.ts";
import { recordAnswer, writeToLog } from "./records.ts";
import type { AnswerRecord, RequestRecord } from "./records.ts";

const text: AssistantEvent = { type: "text", text: "Hasta las 22:00" };
const tool: AssistantEvent = { type: "tool" };
const done: AssistantEvent = { type: "done", sources: [] };
const error = (code: Extract<AssistantEvent, { type: "error" }>["code"]): AssistantEvent => ({ type: "error", code, message: "Mensaje" });

/** Each event takes 100 ms. `leaveAfter`: whoever asked leaves with that many. */
async function recordOf(events: (AssistantEvent | Error)[], { leaveAfter = Infinity, signal = new AbortController().signal } = {}) {
  let time = 1000;
  const written: AnswerRecord[] = [];
  async function* source() {
    for (const event of events) {
      time += 100;
      if (event instanceof Error) throw event;
      yield event;
    }
  }
  const received: AssistantEvent[] = [];
  let failure: unknown = null;
  try {
    for await (const event of recordAnswer(source(), { signal, now: () => time, write: (record) => written.push(record) })) {
      received.push(event);
      if (received.length === leaveAfter) break;
    }
  } catch (caught) {
    failure = caught;
  }
  expect(written).toHaveLength(1);
  return { record: written[0]!, received, failure };
}

describe("recordAnswer", () => {
  it("lets every event through, and says how it ended and when it began to answer", async () => {
    const { record, received } = await recordOf([tool, text, text, done]);
    expect(received).toEqual([tool, text, text, done]);
    expect(record).toEqual({ type: "answer", outcome: "answered", firstMs: 200, ms: 400 });
  });

  it("asking for an approval is also an answer", async () => {
    const { record } = await recordOf([tool, { type: "approval", approvals: [] }]);
    expect(record).toEqual({ type: "answer", outcome: "approval", firstMs: 200, ms: 200 });
  });

  it.each([
    ["NO_ANSWER", "no_answer"],
    ["EMPTY_QUESTION", "rejected"],
    ["QUESTION_TOO_LONG", "rejected"],
    ["THREAD_NOT_FOUND", "rejected"],
    ["QUESTION_LIMIT", "rejected"],
    ["NOTHING_TO_DECIDE", "rejected"],
    ["VERSION_CONFLICT", "rejected"],
    ["UNAVAILABLE", "failed"],
    ["ASSISTANT_UNAVAILABLE", "failed"],
  ] as const)("%s is %s", async (code, outcome) => {
    expect((await recordOf([error(code)])).record).toEqual({ type: "answer", outcome, code, firstMs: null, ms: 100 });
  });

  it("whoever leaves halfway abandons it", async () => {
    expect((await recordOf([text, text, done], { leaveAfter: 1 })).record).toEqual({ type: "answer", outcome: "abandoned", firstMs: 100, ms: 100 });
  });

  it("the failure that leaving causes is not one of ours", async () => {
    const { record } = await recordOf([text, error("ASSISTANT_UNAVAILABLE")], { signal: AbortSignal.abort() });
    expect(record).toEqual({ type: "answer", outcome: "abandoned", firstMs: 100, ms: 200 });
  });

  it("an answer that breaks is a failure, and still breaks", async () => {
    const { record, failure } = await recordOf([text, new Error("broken")]);
    expect(record).toEqual({ type: "answer", outcome: "failed", firstMs: 100, ms: 200 });
    expect(failure).toEqual(new Error("broken"));
  });
});

describe("writeToLog", () => {
  it("writes one line of JSON, which is what Cloudflare turns into columns", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());
    const record: RequestRecord = { type: "request", method: "GET", route: "/v1/units", status: 200, ms: 48 };
    writeToLog(record);
    expect(log.mock.calls).toEqual([['{"type":"request","method":"GET","route":"/v1/units","status":200,"ms":48}']]);
  });
});
