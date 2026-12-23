// specs/api.md, against the seed. Sessions are real; what each test creates is rolled back.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import type { AIMessageChunk } from "@langchain/core/messages";
import { afterAll, onTestFinished, test, vi } from "vitest";
import { postgresSessions } from "../access/postgres/sessions.ts";
import { decodeEvents } from "../assistant/chat.ts";
import { conversationMemory } from "../assistant/postgres/memory.ts";
import { PostgresThreads } from "../assistant/postgres/postgres-threads.ts";
import { says, ScriptedModel } from "../assistant/scripted-model.ts";
import type { AssistantEvent } from "../assistant/types.ts";
import type { UserId } from "../catalog/types.ts";
import { asUser } from "../postgres/database.ts";
import type { Transact } from "../postgres/database.ts";
import { localPool, seededDatabase, serverPool } from "../postgres/test-support.ts";
import { createApi } from "./api.ts";
import type { ApiRecord } from "./records.ts";
import type { Services } from "./services.ts";

const ORIGIN = "http://localhost:3000";
const ADMIN = "admin@valle-real.example";
const GUARD = "gus@valle-real.example";
const ANA = "ana@valle-real.example";

const owner = localPool();
const server = serverPool();
const sessions = postgresSessions(server, { secret: "only-for-the-tests-of-the-api-0123456789", baseUrl: ORIGIN, secureCookies: false });
const DEVICE = `198.51.100.${randomInt(1, 255)}`;
afterAll(async () => {
  await owner.query("delete from auth.sessions where ip_address = $1", [DEVICE]);
  await owner.query("delete from auth.rate_limits where key like $1 || '%'", [DEVICE]);
  await Promise.all([owner.end(), server.end()]);
});

interface Sent {
  as?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/** The API over the seed. `client` changes the database behind its back. */
async function seededApi(replies: AIMessageChunk[][] = [], changes: Partial<Services> = {}) {
  const { client, transact } = await seededDatabase();
  // One connection for the whole test, so one transaction at a time.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn: Transact = (work) => {
    const mine = last.then(() => transact(work));
    last = mine.catch(() => {});
    return mine;
  };
  const model = new ScriptedModel(replies);
  let closed = 0;
  const conversationsFor: Services["conversationsFor"] = (actor) => ({
    threads: new PostgresThreads(asUser(inTurn, actor.id)),
    checkpointer: conversationMemory(server),
  });
  const services: Services = {
    origin: ORIGIN,
    sessions,
    transactAs: (userId) => asUser(inTurn, userId),
    conversationsFor,
    assistantFor: (actor, signal) => ({
      ...conversationsFor(actor),
      model: async () => model,
      openToolbox: async () => ({ tools: [], site: "none", close: async () => void closed++ }),
      signal,
    }),
    ...changes,
  };
  const records: ApiRecord[] = [];
  const api = createApi(
    () => services,
    (record) => void records.push(record),
  );

  const send = async (method: string, path: string, { as, body, headers }: Sent = {}) =>
    api.request(`/v1${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        "cf-connecting-ip": DEVICE,
        ...(as !== undefined && { cookie: await cookieOf(as) }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  /** Its status and its JSON. */
  const call = async (method: string, path: string, sent?: Sent) => {
    const response = await send(method, path, sent);
    return { status: response.status, body: (await response.json()) as any };
  };
  return { client, send, call, model, records, closed: () => closed };
}

const cookies = new Map<string, string>();
const cookiesIn = (setCookie: string[]) => setCookie.map((cookie) => cookie.split(";")[0]).join("; ");

/** Once per person: attempts are counted. */
async function cookieOf(email: string): Promise<string> {
  const known = cookies.get(email);
  if (known !== undefined) return known;
  const { outcome, setCookie } = await sessions.logIn({ email, password: "condominia" }, new Headers({ "cf-connecting-ip": DEVICE }));
  assert.equal(outcome, "accepted");
  cookies.set(email, cookiesIn(setCookie));
  return cookies.get(email)!;
}

const errorOf = (code: string, message: string) => ({ error: { code, message } });

const DATA_ROUTES = [
  ["GET", "/me"],
  ["GET", "/home"],
  ["GET", "/subdivisions"],
  ["GET", "/units"],
  ["GET", "/accounts"],
  ["GET", "/activity"],
  ["GET", "/manageable-sections"],
  ["GET", "/manageable-subdivisions"],
  ["POST", "/subdivisions"],
  ["POST", "/units"],
  ["GET", "/assistant/threads/latest"],
  ["POST", "/assistant/threads"],
  ["POST", "/assistant/answers"],
] as const;

test("every answer says it is data, and only for whoever asks", async () => {
  const { send } = await seededApi();
  for (const [path, as] of [
    ["/units", ADMIN],
    ["/units", undefined],
    ["/does-not-exist", ADMIN],
  ] as const) {
    const { headers } = await send("GET", path, { ...(as && { as }) });
    assert.equal(headers.get("cache-control"), "no-store");
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
  }
});

test("Escenario 1: sesión", async () => {
  const { send } = await seededApi();
  const opened = await send("POST", "/session", { body: { email: ` ${ANA.toUpperCase()} `, password: "condominia" } });
  assert.equal(opened.status, 204);
  const cookie = cookiesIn(opened.headers.getSetCookie());

  const me = await send("GET", "/me", { headers: { cookie } });
  assert.deepEqual(await me.json(), { role: "resident", residentials: ["Valle Real"] });

  const closed = await send("DELETE", "/session", { headers: { cookie } });
  assert.equal(closed.status, 204);
  assert.ok(closed.headers.getSetCookie().every((header) => /Max-Age=0/i.test(header)) && closed.headers.getSetCookie().length > 0);
  assert.equal((await send("GET", "/me", { headers: { cookie } })).status, 401);
});

test("una sesión en uso se renueva al usar la API", async () => {
  const { send } = await seededApi([], {
    sessions: { ...sessions, find: async (request) => ({ ...(await sessions.find(request)), setCookie: ["a=1", "b=2"] }) },
  });
  assert.deepEqual((await send("GET", "/me", { as: ANA })).headers.getSetCookie(), ["a=1", "b=2"]);
});

test("Escenario 2: sesión rechazada", async () => {
  const { call } = await seededApi();
  assert.deepEqual(await call("POST", "/session", { body: { email: " ", password: "x" } }), {
    status: 422,
    body: errorOf("MISSING_CREDENTIALS", "Indica tu correo y tu contraseña"),
  });
  assert.deepEqual(await call("POST", "/session", { body: { email: ANA, password: "x" } }), {
    status: 401,
    body: errorOf("REJECTED", "El correo o la contraseña no son correctos"),
  });
  const down = await seededApi([], { sessions: { ...sessions, logIn: async () => ({ outcome: "unavailable", setCookie: [] }) } });
  assert.deepEqual(await down.call("POST", "/session", { body: { email: ANA, password: "x" } }), {
    status: 503,
    body: errorOf("UNAVAILABLE", "No se pudo iniciar sesión. Inténtalo de nuevo en unos minutos"),
  });
});

test("Escenario 3: sin sesión", async () => {
  const { call } = await seededApi();
  for (const [method, path] of DATA_ROUTES) {
    assert.deepEqual(await call(method, path), { status: 401, body: errorOf("UNAUTHENTICATED", "Inicia sesión para continuar") }, path);
  }
});

test("Escenario 4: sin acceso", async () => {
  const { client, call, send } = await seededApi();
  await client.query("update public.accounts set status = 'deactivated' where email = $1", [ANA]);
  for (const [method, path] of DATA_ROUTES) {
    assert.deepEqual(await call(method, path, { as: ANA }), { status: 403, body: errorOf("DEACTIVATED", "Cuenta desactivada") }, path);
  }
  const nobody = await seededApi([], { sessions: { ...sessions, find: async () => ({ userId: randomUUID() as UserId, setCookie: [] }) } });
  assert.deepEqual(await nobody.call("GET", "/me"), { status: 403, body: errorOf("NO_ACCESS", "Tu cuenta no tiene acceso a CondominIA") });

  const own = cookiesIn((await sessions.logIn({ email: ANA, password: "condominia" }, new Headers({ "cf-connecting-ip": DEVICE }))).setCookie);
  assert.equal((await send("DELETE", "/session", { headers: { cookie: own } })).status, 204);
});

test("Escenario 5: cada rol recibe lo de sus pantallas", async () => {
  const { call, send } = await seededApi();
  const closedTo: [string, string[]][] = [
    [ADMIN, []],
    [GUARD, ["/accounts", "/activity"]],
    [ANA, ["/subdivisions", "/units", "/accounts", "/activity", "/manageable-sections", "/manageable-subdivisions"]],
  ];
  for (const [as, closed] of closedTo) {
    for (const [method, path] of DATA_ROUTES) {
      if (method !== "GET") continue;
      if (closed.includes(path)) assert.deepEqual(await call(method, path, { as }), { status: 403, body: errorOf("FORBIDDEN", "No tienes permiso") });
      else assert.equal((await send(method, path, { as })).status, 200, `${as} ${path}`);
    }
  }
});

test("Escenario 6: cada quien ve lo suyo", async () => {
  const { call } = await seededApi();
  const { body } = await call("GET", "/subdivisions?q=ROBLES&userId=otra&page=99", { as: ADMIN, headers: { "x-user-id": "otra" } });
  assert.equal(body.total, 1);
  assert.equal(body.page, 1);
  assert.deepEqual(
    body.rows.map(({ id: _, ...row }: any) => row),
    [{ name: "Los Robles", section: "Norte", residential: "Valle Real", units: 41 }],
  );
  assert.equal((await call("GET", "/units?page=5", { as: ADMIN })).body.rows.length, 15);
  const accounts = (await call("GET", "/accounts", { as: ADMIN })).body;
  assert.equal(accounts.total, 8);
  // Never the activation code nor its hash (consultas C-04).
  assert.deepEqual(Object.keys(accounts.rows[0]).sort(), ["email", "id", "role", "section", "status", "subdivision", "unit"]);
  assert.equal((await call("GET", "/activity", { as: ADMIN })).body.rows[0].subject, "eva@valle-real.example");
});

test("Escenario 7: Inicio", async () => {
  const { call } = await seededApi();
  const admin = (await call("GET", "/home", { as: ADMIN })).body;
  assert.equal(admin.role, "admin");
  assert.deepEqual(admin.counts, { subdivisions: 3, units: 95, activeAccounts: 5, invitations: 1 });
  assert.equal(admin.activity.length, 5);

  const guard = (await call("GET", "/home", { as: GUARD })).body;
  assert.equal(guard.role, "guard");
  assert.deepEqual(guard.counts, { subdivisions: 2, units: 65 });
  assert.deepEqual(
    guard.subdivisions.map(({ name, units }: any) => [name, units]),
    [
      ["Las Lomas", 24],
      ["Los Robles", 41],
    ],
  );

  const resident = (await call("GET", "/home", { as: ANA })).body;
  assert.equal(resident.role, "resident");
  assert.deepEqual(
    resident.units.map(({ id: _, ...unit }: any) => unit),
    [{ label: "1", subdivision: "Los Robles", section: "Norte" }],
  );
});

test("Escenario 8: altas", async () => {
  const { client, call } = await seededApi();
  const sections = (await call("GET", "/manageable-sections", { as: ADMIN })).body;
  assert.ok(sections.length > 0 && sections.every(({ residential }: any) => residential === "Valle Real"));
  assert.deepEqual((await call("GET", "/manageable-sections", { as: GUARD })).body, []);
  assert.deepEqual((await call("GET", "/manageable-subdivisions", { as: GUARD })).body, []);

  const created = await call("POST", "/subdivisions", { as: ADMIN, body: { sectionId: sections[0].id, name: "  Los Nuevos " } });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, "Los Nuevos");
  const { rows } = await client.query("select count(*)::int as saved from public.subdivisions where id = $1 and section_id = $2", [
    created.body.id,
    sections[0].id,
  ]);
  assert.equal(rows[0].saved, 1);
  assert.ok((await call("GET", "/manageable-subdivisions", { as: ADMIN })).body.some(({ id }: any) => id === created.body.id));

  const again = await call("POST", "/subdivisions", { as: ADMIN, body: { sectionId: sections[0].id, name: "los nuevos" } });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, "ALREADY_EXISTS");
  const other = (await client.query("select s.id from public.sections s join public.residentials r on r.id = s.residential_id where r.name = 'Lago Azul'"))
    .rows[0];
  const foreign = await call("POST", "/subdivisions", { as: ADMIN, body: { sectionId: other.id, name: "Otra" } });
  assert.deepEqual([foreign.status, foreign.body.error.code], [404, "SECTION_NOT_FOUND"]);
  assert.deepEqual(await call("POST", "/subdivisions", { as: GUARD, body: { sectionId: sections[0].id, name: "Otra" } }), {
    status: 403,
    body: errorOf("FORBIDDEN", "No tienes permiso para dar de alta privadas ni viviendas"),
  });

  const units = { subdivisionId: created.body.id, labels: ["1", "2"] };
  assert.deepEqual(await call("POST", "/units", { as: ADMIN, body: units }), { status: 201, body: { created: 2 } });
  const rejected = await call("POST", "/units", { as: ADMIN, body: { ...units, labels: ["2", "3", "1"] } });
  assert.equal(rejected.status, 422);
  assert.equal(rejected.body.error.code, "BATCH_REJECTED");
  assert.deepEqual(
    rejected.body.error.problems.map(({ label, reason }: any) => [label, reason]),
    [
      ["2", "ALREADY_EXISTS"],
      ["1", "ALREADY_EXISTS"],
    ],
  );
  assert.equal(rejected.body.error.message, rejected.body.error.problems.map(({ message }: any) => message).join("\n"));
  const nowhere = await call("POST", "/units", { as: ADMIN, body: { subdivisionId: "no-es-un-id", labels: ["1"] } });
  assert.deepEqual([nowhere.status, nowhere.body.error.code], [404, "SUBDIVISION_NOT_FOUND"]);
});

test("Escenario 9: petición mal formada", async () => {
  const { call } = await seededApi();
  const invalid = { status: 400, body: errorOf("INVALID_REQUEST", "La petición no tiene la forma esperada") };
  assert.deepEqual(await call("POST", "/session", { body: "{" }), invalid);
  assert.deepEqual(await call("POST", "/session", { body: { email: ANA } }), invalid);
  assert.deepEqual(await call("POST", "/subdivisions", { as: ADMIN, body: { sectionId: 1, name: "x" } }), invalid);
  assert.deepEqual(await call("POST", "/units", { as: ADMIN, body: { subdivisionId: "x", labels: "1" } }), invalid);
  const large = { email: ANA, password: "x".repeat(1024 * 1024) };
  assert.deepEqual(await call("POST", "/session", { body: large }), { status: 413, body: errorOf("TOO_LARGE", "La petición es demasiado grande") });
  assert.deepEqual(await call("GET", "/nada", { as: ADMIN }), { status: 404, body: errorOf("NOT_FOUND", "Esa dirección no existe") });
});

test("Escenario 10: un fallo no da detalles, y nada se guarda en una caché", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => errors.mockRestore());
  const down = await seededApi([], { transactAs: () => async () => Promise.reject(new Error("connection lost")) });
  const response = await down.send("GET", `/accounts?q=${ANA}`, { as: ADMIN });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), errorOf("UNAVAILABLE", "No se pudieron cargar los datos. Inténtalo de nuevo en unos minutos"));
  const logged = inspect(errors.mock.calls);
  assert.ok(logged.includes("/v1/accounts") && logged.includes("connection lost"), logged);
  assert.ok(!logged.includes(ANA), logged);

  const { send } = await seededApi();
  assert.equal((await send("GET", "/me", { as: ANA })).headers.get("cache-control"), "no-store");
});

test("Escenario 11: otro sitio", async () => {
  const { client, call, send } = await seededApi();
  const elsewhere = { origin: "https://otro.example", "sec-fetch-site": "cross-site" };
  const count = async () => (await client.query("select count(*)::int as threads from public.assistant_threads")).rows[0].threads;
  const before = await count();
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
    const form = await call("POST", "/assistant/threads", { as: ANA, body: "{}", headers: { ...elsewhere, "content-type": type } });
    assert.deepEqual(form, { status: 403, body: errorOf("FORBIDDEN", "No tienes permiso") });
  }
  assert.equal((await send("POST", "/assistant/threads", { as: ANA, headers: elsewhere })).status, 403);
  assert.equal((await send("DELETE", "/session", { as: ANA, headers: elsewhere })).status, 403);
  assert.equal(await count(), before);
  // JSON: the browser asks for permission first, and nobody gives it.
  const asks = await send("OPTIONS", "/session", { headers: { ...elsewhere, "access-control-request-method": "POST" } });
  assert.equal(asks.headers.get("access-control-allow-origin"), null);
  // Nor does a site that only looks like ours.
  assert.equal((await send("POST", "/assistant/threads", { as: ANA, headers: { origin: `${ORIGIN}.otro.example` } })).status, 403);
  assert.equal((await send("POST", "/assistant/threads", { as: ANA })).status, 201);
});

test("Escenario 12: asistente", async () => {
  const { call, send, model, closed } = await seededApi([says("Hasta ", "las 22:00."), says("Uno ", "dos ", "tres")]);
  const { threadId } = (await call("POST", "/assistant/threads", { as: ANA })).body;
  onTestFinished(() => conversationMemory(server).deleteThread(threadId));
  assert.deepEqual((await call("GET", "/assistant/threads/latest", { as: ANA })).body, { threadId, exchanges: [] });

  const ask = async (as: string, body: unknown) => {
    const response = await send("POST", "/assistant/answers", { as, body });
    assert.equal(response.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
    const events: AssistantEvent[] = [];
    for await (const event of decodeEvents(response.body!)) events.push(event);
    return events;
  };
  assert.deepEqual(await ask(ANA, { question: "¿Música?", threadId }), [
    { type: "text", text: "Hasta " },
    { type: "text", text: "las 22:00." },
    { type: "done", sources: [] },
  ]);
  const [reopened] = (await call("GET", "/assistant/threads/latest", { as: ANA })).body.exchanges;
  assert.deepEqual([reopened.question, reopened.answer], ["¿Música?", "Hasta las 22:00."]);

  // Neither another person, nor a decision with nothing pending, nor a body that is not JSON reaches the model.
  const codeOf = async (as: string, body: unknown) => (await ask(as, body)).map((event) => (event.type === "error" ? event.code : event.type));
  assert.deepEqual(await codeOf(ADMIN, { question: "¿Y ahora?", threadId }), ["THREAD_NOT_FOUND"]);
  assert.deepEqual(await codeOf(ANA, { threadId, decisions: [{ id: "1", approve: true }] }), ["NOTHING_TO_DECIDE"]);
  assert.deepEqual(await codeOf(ANA, "{"), ["EMPTY_QUESTION"]);
  assert.equal(model.calls.length, 1);

  // Whoever asked leaves halfway: what was open is closed.
  const before = closed();
  const reader = (await send("POST", "/assistant/answers", { as: ANA, body: { question: "Cuenta", threadId } })).body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /"Uno "/);
  await reader.cancel();
  assert.equal(closed(), before + 1);
});

test("Escenario 13: registro de cada petición", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => errors.mockRestore());
  const { send, records } = await seededApi();
  await send("GET", `/accounts?q=${ANA}`, { as: ADMIN });
  await send("GET", "/units");
  await send("GET", `/${ANA}`, { as: ADMIN });
  const down = await seededApi([], { transactAs: () => async () => Promise.reject(new Error("connection lost")) });
  await down.send("GET", `/accounts?q=${ANA}`, { as: ADMIN });

  const all = [...records, ...down.records];
  assert.deepEqual(
    all.map((record) => ({ ...record, ms: typeof record.ms })),
    [
      { type: "request", method: "GET", route: "/v1/accounts", status: 200, ms: "number" },
      { type: "request", method: "GET", route: "/v1/units", status: 401, ms: "number" },
      { type: "request", method: "GET", route: "unknown", status: 404, ms: "number" },
      { type: "request", method: "GET", route: "/v1/accounts", status: 503, ms: "number" },
    ],
  );
  assert.ok(!JSON.stringify(all).includes("@"), JSON.stringify(all));
});

// What comes after them in the API is for every route, and matches these too.
test("opening and closing a session are recorded with their route", async () => {
  const { send, records } = await seededApi();
  await send("POST", "/session", { body: { email: "", password: "" } });
  await send("DELETE", "/session");
  assert.deepEqual(
    records.map((record) => record.type === "request" && [record.method, record.route, record.status]),
    [
      ["POST", "/v1/session", 422],
      ["DELETE", "/v1/session", 204],
    ],
  );
});

test("a request whose services cannot be created is also recorded", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => errors.mockRestore());
  const records: ApiRecord[] = [];
  const api = createApi(
    () => {
      throw new Error("Falta el binding HYPERDRIVE");
    },
    (record) => void records.push(record),
  );
  assert.equal((await api.request("/v1/me")).status, 503);
  assert.deepEqual(
    records.map((record) => record.type === "request" && [record.route, record.status]),
    [["/v1/me", 503]],
  );
});

test("by default, each record is one JSON in the log", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  onTestFinished(() => log.mockRestore());
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => errors.mockRestore());
  await createApi(() => {
    throw new Error("nothing to serve with");
  }).request("/v1/me");
  assert.equal(log.mock.calls.length, 1);
  assert.deepEqual({ ...JSON.parse(log.mock.calls[0]![0] as string), ms: 0 }, { type: "request", method: "GET", route: "/v1/me", status: 503, ms: 0 });
});

test("Escenario 14: registro de cada respuesta del asistente", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => errors.mockRestore());
  const { call, send, records } = await seededApi([says("Hasta ", "las 22:00."), says("Uno ", "dos ", "tres")]);
  const { threadId } = (await call("POST", "/assistant/threads", { as: ANA })).body;
  onTestFinished(() => conversationMemory(server).deleteThread(threadId));
  const ask = (as: string, question: string) => send("POST", "/assistant/answers", { as, body: { question, threadId } });

  await (await ask(ANA, "¿Música?")).text();
  await (await ask(ADMIN, "¿Y ahora?")).text();
  const reader = (await ask(ANA, "Cuenta")).body!.getReader();
  await reader.read();
  await reader.cancel();
  // The model has nothing left to say, which is a failure.
  await (await ask(ANA, "¿Otra?")).text();

  const answers = records.filter((record) => record.type === "answer");
  assert.deepEqual(
    answers.map(({ outcome, code, firstMs }) => [outcome, code, firstMs !== null]),
    [
      ["answered", undefined, true],
      ["rejected", "THREAD_NOT_FOUND", false],
      ["abandoned", undefined, true],
      ["failed", "ASSISTANT_UNAVAILABLE", false],
    ],
  );
  assert.ok(!/Música|22:00|Cuenta|Uno|Otra|@/.test(JSON.stringify(records)), JSON.stringify(records));
});
