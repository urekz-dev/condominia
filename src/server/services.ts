// The real services, new on every request: a Worker cannot use in one request a connection that another opened (ADR-0022).
import { Pool } from "pg";
import { postgresSessions } from "../access/postgres/sessions.ts";
import { sessionSecret } from "../access/session-secret.ts";
import type { Services } from "../api/services.ts";
import { modelFromConfig } from "../assistant/model.ts";
import { conversationMemory } from "../assistant/postgres/memory.ts";
import { PostgresThreads } from "../assistant/postgres/postgres-threads.ts";
import { postgresWithdraw } from "../assistant/postgres/postgres-withdraw.ts";
import { connectSiteInspector } from "../assistant/site-inspector.ts";
import { openToolbox } from "../assistant/toolbox.ts";
import { asUser, poolTransact } from "../postgres/database.ts";
import { PostgresRules } from "../rules/postgres/postgres-rules.ts";
import { searchRules } from "../rules/search-rules.ts";
import { VoyageEmbedder } from "../rules/voyage/voyage-embedder.ts";
import { databaseUrl } from "./database-url.ts";
import { env } from "./env.ts";

// A Worker opens at most 6 at once, and the assistant also calls the model.
const MAX_CONNECTIONS = 3;

export function servicesOfRequest(bindings: unknown): Services {
  // It connects when it is first used, and the platform closes it when the request ends.
  const pool = new Pool({ connectionString: databaseUrl(bindings), max: MAX_CONNECTIONS });
  pool.on("error", (error) => console.error("Conexión inactiva perdida:", error.message));

  const baseUrl = env("BETTER_AUTH_URL");
  /** Only its id reaches the database, which acts for it (asistente B-03): the connection itself sees none of their data. */
  const transactAs: Services["transactAs"] = (userId) => asUser(poolTransact(pool), userId);
  /** What keeps conversations cannot act as a user: open one only after its owner was checked (B-15). */
  const conversationsFor: Services["conversationsFor"] = (actor) => ({
    threads: new PostgresThreads(transactAs(actor.id)),
    checkpointer: conversationMemory(pool),
  });

  return {
    origin: new URL(baseUrl).origin,
    sessions: postgresSessions(pool, {
      secret: sessionSecret(env("BETTER_AUTH_SECRET"), baseUrl),
      baseUrl,
      secureCookies: process.env.NODE_ENV === "production",
    }),
    transactAs,
    conversationsFor,
    assistantFor(actor, signal) {
      const transact = transactAs(actor.id);
      const repo = new PostgresRules(transact);
      const fallback = process.env["ASSISTANT_FALLBACK_MODEL"];
      return {
        model: () => modelFromConfig(process.env["ASSISTANT_MODEL"]),
        ...(fallback && { fallback: () => modelFromConfig(fallback, "ASSISTANT_FALLBACK_MODEL") }),
        openToolbox: () =>
          openToolbox(actor.role, {
            search: (cmd) => searchRules(cmd, { repo, embedder: new VoyageEmbedder({ apiKey: env("VOYAGE_API_KEY") }) }),
            connectSite: () => connectSiteInspector(env("SITE_INSPECTOR_URL")),
            // Only the administration receives it, and it only runs once approved (B-18).
            withdraw: postgresWithdraw(actor, transact),
          }),
        ...conversationsFor(actor),
        signal,
      };
    },
  };
}
