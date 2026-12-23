// The API of CondominIA, at /v1 (specs/api.md, ADR-0023). A route reads what arrives, calls a use case or a query, and
// says what came out: the rules are in the domain, and what each person sees is decided by RLS.
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { matchedRoutes } from "hono/route";
import { z } from "zod";
import { accessOf } from "../access/access.ts";
import { logIn } from "../access/log-in.ts";
import type { AuthOutcome } from "../access/log-in.ts";
import { findProfile } from "../access/postgres/postgres-access.ts";
import { askAssistant, decideApprovals } from "../assistant/ask-assistant.ts";
import { encodeEvent } from "../assistant/chat.ts";
import { latestThread, startThread } from "../assistant/conversation.ts";
import { readRequest } from "../assistant/request.ts";
import type { AssistantEvent } from "../assistant/types.ts";
import { canManageSection } from "../catalog/authorization.ts";
import { createSubdivision } from "../catalog/create-subdivision.ts";
import { createUnitBatch } from "../catalog/create-unit-batch.ts";
import { listSections, listSubdivisions } from "../catalog/postgres/catalog-queries.ts";
import { PostgresCatalog } from "../catalog/postgres/postgres-catalog.ts";
import type { Actor, AuditEntryId, SectionId, SubdivisionId, UnitId } from "../catalog/types.ts";
import { toListParams } from "../dashboards/list-params.ts";
import { canOpen } from "../dashboards/pages.ts";
import type { PagePath } from "../dashboards/pages.ts";
import { countAll, pageOfAccounts, pageOfActivity, pageOfSubdivisions, pageOfUnits } from "../dashboards/postgres/dashboard-queries.ts";
import type { Transact } from "../postgres/database.ts";
import * as answers from "./answers.ts";
import { recordAnswer, writeToLog } from "./records.ts";
import type { WriteRecord } from "./records.ts";
import type { Services } from "./services.ts";

const MAX_BODY_BYTES = 1024 * 1024;
const FIRST_PAGE = { q: "", page: 1 };
const RECENT = 5; // C-09

type Env = { Variables: { services: Services; actor: Actor; transact: Transact } };

const ids = {
  newSubdivisionId: () => crypto.randomUUID() as string as SubdivisionId,
  newUnitId: () => crypto.randomUUID() as string as UnitId,
  newAuditEntryId: () => crypto.randomUUID() as string as AuditEntryId,
};
const catalogDeps = (transact: Transact) => ({ repo: new PostgresCatalog(transact), ids, clock: { now: () => new Date() } });

/** Only the shape: whether a name or an id is valid is said by the domain. */
const body = <Shape extends z.ZodType>(shape: Shape) =>
  zValidator("json", shape, (result, c) => {
    if (!result.success) return c.json(answers.INVALID_REQUEST, 400);
  });

function setCookies(c: Context, setCookie: string[]): void {
  for (const cookie of setCookie) c.header("Set-Cookie", cookie, { append: true });
}

/** Who asks and what they can do, on every request (acceso L-03). A session in use is renewed on the way. */
const withAccess = createMiddleware<Env>(async (c, next) => {
  const { services } = c.var;
  const { userId, setCookie } = await services.sessions.find(c.req.raw.headers);
  setCookies(c, setCookie);
  if (userId === null) return c.json(answers.UNAUTHENTICATED, 401);
  const transact = services.transactAs(userId);
  const access = accessOf(userId, await findProfile(transact));
  if (access.kind !== "granted") return c.json(access.kind === "deactivated" ? answers.DEACTIVATED : answers.NO_ACCESS, 403);
  c.set("actor", access.actor);
  c.set("transact", transact);
  await next();
});

/** The data of a page, only for the roles that open it (consultas C-01). */
const only = (path: PagePath) =>
  createMiddleware<Env>(async (c, next) => {
    if (!canOpen(c.var.actor.role, path)) return c.json(answers.FORBIDDEN, 403);
    await next();
  });

/** `servicesOf` is called on each request, with what the platform gives it: whoever serves the API decides what they share. */
export function createApi(servicesOf: (bindings: unknown) => Services, record: WriteRecord = writeToLog) {
  const api = new Hono<Env>().basePath("/v1");

  // Before everything else, so that it also sees what the rest rejects (API-10).
  api.use(async (c, next) => {
    const start = Date.now();
    await next();
    // The pattern, never the address. What does not exist only goes through what is for every route.
    const route = matchedRoutes(c).findLast(({ path }) => !path.endsWith("*"))?.path ?? "unknown";
    record({ type: "request", method: c.req.method, route, status: c.res.status, ms: Date.now() - start });
  });

  api.use(async (c, next) => {
    // Everything here is about whoever asks: nobody else may be given a copy.
    c.header("Cache-Control", "no-store");
    // An answer is data, even if someone opens it as a page. The files of the web have theirs in public/_headers.
    c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    c.header("X-Content-Type-Options", "nosniff");
    c.set("services", servicesOf(c.env));
    await next();
  });
  // Another site can make a browser send a form with its cookies, but not JSON: for that it asks first, and nobody answers.
  api.use(csrf({ origin: (origin, c: Context<Env>) => origin === c.var.services.origin }));
  api.use(bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.json(answers.TOO_LARGE, 413) }));

  api.notFound((c) => c.json(answers.NOT_FOUND, 404));
  api.onError((error, c) => {
    if (error instanceof HTTPException) return error.status === 403 ? c.json(answers.FORBIDDEN, 403) : c.json(answers.INVALID_REQUEST, 400);
    // The path without its search, which may be an email.
    console.error(`La API falló en ${c.req.method} ${c.req.path}:`, `${error.name}: ${error.message}`);
    return c.json(answers.UNAVAILABLE, 503);
  });

  return (
    api
      .post("/session", body(z.object({ email: z.string(), password: z.string() })), async (c) => {
        let outcome: AuthOutcome | null = null;
        const result = await logIn(c.req.valid("json"), async (email, password) => {
          const answer = await c.var.services.sessions.logIn({ email, password }, c.req.raw.headers);
          setCookies(c, answer.setCookie);
          return (outcome = answer.outcome);
        });
        if (result.ok) return c.body(null, 204);
        const { message } = result.error;
        if (outcome === null) return c.json(answers.failure("MISSING_CREDENTIALS", message), 422);
        return outcome === "rejected" ? c.json(answers.failure("REJECTED", message), 401) : c.json(answers.failure("UNAVAILABLE", message), 503);
      })
      // Without withAccess: a deactivated account can also leave.
      .delete("/session", async (c) => {
        const { setCookie } = await c.var.services.sessions.logOut(c.req.raw.headers);
        setCookies(c, setCookie);
        return c.body(null, 204);
      })

      .use(withAccess)

      .get("/me", async (c) => {
        const residentials = new Set((await listSections(c.var.transact)).map(({ residential }) => residential));
        return c.json({ role: c.var.actor.role, residentials: [...residentials] });
      })
      // What Home shows, which depends on the role (consultas C-09 and C-10).
      .get("/home", async (c) => {
        const { actor, transact } = c.var;
        if (actor.role === "resident") return c.json({ role: actor.role, units: (await pageOfUnits(transact, FIRST_PAGE)).rows });
        if (actor.role === "guard") {
          const [{ subdivisions, units }, { rows }] = await Promise.all([countAll(transact), pageOfSubdivisions(transact, FIRST_PAGE)]);
          return c.json({ role: actor.role, counts: { subdivisions, units }, subdivisions: rows });
        }
        const [counts, activity] = await Promise.all([countAll(transact), pageOfActivity(transact, FIRST_PAGE)]);
        return c.json({ role: actor.role, counts, activity: activity.rows.slice(0, RECENT) });
      })

      .get("/subdivisions", only("/subdivisions"), async (c) => c.json(await pageOfSubdivisions(c.var.transact, toListParams(c.req.query()))))
      .get("/units", only("/units"), async (c) => c.json(await pageOfUnits(c.var.transact, toListParams(c.req.query()))))
      .get("/accounts", only("/accounts"), async (c) => c.json(await pageOfAccounts(c.var.transact, toListParams(c.req.query()))))
      .get("/activity", only("/activity"), async (c) => c.json(await pageOfActivity(c.var.transact, toListParams(c.req.query()))))

      // Where they can create, for the forms (consultas C-12). Only a hint: creating checks it again.
      .get("/manageable-sections", only("/subdivisions"), async (c) => {
        const sections = (await listSections(c.var.transact)).filter((section) => canManageSection(c.var.actor, section));
        return c.json(sections.map(({ sectionId, name, residential }) => ({ id: sectionId, name, residential })));
      })
      .get("/manageable-subdivisions", only("/units"), async (c) =>
        // An admin manages every subdivision they see (RNF-05, A-02).
        c.json(c.var.actor.role === "admin" ? await listSubdivisions(c.var.transact) : []),
      )

      // Without `only`: who can create is a rule of HU-01, and it has its own message.
      .post("/subdivisions", body(z.object({ sectionId: z.string(), name: z.string() })), async (c) => {
        const { sectionId, name } = c.req.valid("json");
        const result = await createSubdivision({ actor: c.var.actor, sectionId: sectionId as SectionId, name }, catalogDeps(c.var.transact));
        if (!result.ok) return c.json(answers.failure(result.error.type, result.error.message), answers.statusOf(result.error.type));
        return c.json({ id: result.value.id, name: result.value.name }, 201);
      })
      .post("/units", body(z.object({ subdivisionId: z.string(), labels: z.array(z.string()) })), async (c) => {
        const { subdivisionId, labels } = c.req.valid("json");
        const result = await createUnitBatch({ actor: c.var.actor, subdivisionId: subdivisionId as SubdivisionId, labels }, catalogDeps(c.var.transact));
        if (result.ok) return c.json({ created: result.value.units.length }, 201);
        const { error } = result;
        if (error.type !== "BATCH_REJECTED") return c.json(answers.failure(error.type, error.message), answers.statusOf(error.type));
        // All of them (HU-01 R-06).
        const message = error.problems.map((problem) => problem.message).join("\n");
        return c.json({ error: { code: error.type, message, problems: error.problems } }, 422);
      })

      .use("/assistant/*", only("/assistant"))
      .get("/assistant/threads/latest", async (c) => c.json(await latestThread(c.var.services.conversationsFor(c.var.actor))))
      .post("/assistant/threads", async (c) => c.json(await startThread(c.var.services.conversationsFor(c.var.actor)), 201))
      // A question, or the decisions of a paused one: deciding checks again who asks and their role (asistente B-20).
      .post("/assistant/answers", async (c) => {
        const sent = readRequest(await c.req.json().catch(() => null));
        const { signal } = c.req.raw;
        const deps = c.var.services.assistantFor(c.var.actor, signal);
        const events = "decisions" in sent ? decideApprovals(sent, deps) : askAssistant(sent, deps);
        c.header("Content-Type", "application/x-ndjson; charset=utf-8");
        return c.body(streamOf(recordAnswer(events, { signal, write: record })));
      })
  );
}

/** For the typed client of Hono: only the type reaches the browser. */
export type Api = ReturnType<typeof createApi>;

/** One JSON per line, as it happens (asistente §5). */
function streamOf(events: AsyncGenerator<AssistantEvent>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    async pull(controller) {
      const next = await events.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(encodeEvent(next.value)));
    },
    // Whoever asked left: the loop stops and closes what it opened.
    async cancel() {
      await events.return(undefined);
    },
  });
}
