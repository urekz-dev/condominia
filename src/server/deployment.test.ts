// What wrangler.jsonc must keep whoever edits it: a preview never reaches the data of production (ADR-0032).
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

interface Hyperdrive {
  binding: string;
  id: string;
  localConnectionString?: string;
}
interface Settings {
  hyperdrive?: Hyperdrive[];
  vars?: Record<string, string>;
  observability?: { enabled?: boolean; redact_query_string?: boolean; logs?: { invocation_logs?: boolean }; traces?: { enabled?: boolean } };
}
interface WranglerConfig extends Settings {
  previews?: Settings;
  env?: Record<string, Settings>;
}

const { config, error } = ts.parseConfigFileTextToJson("wrangler.jsonc", readFileSync("wrangler.jsonc", "utf8")) as { config: WranglerConfig; error?: unknown };
const databasesOf = (settings: Settings | undefined) => (settings?.hyperdrive ?? []).filter(({ binding }) => binding === "HYPERDRIVE");

describe("wrangler.jsonc", () => {
  it("can be read", () => expect(error).toBeUndefined());

  it("production and the previews have one database each, and not the same", () => {
    const production = databasesOf(config);
    const previews = databasesOf(config.previews);
    expect([production.length, previews.length]).toEqual([1, 1]);
    expect(production[0]!.id).not.toBe(previews[0]!.id);
  });

  it("what runs on this machine only reaches the database of this machine", () => {
    const local = [...databasesOf(config), ...databasesOf(config.env?.["e2e"])].map(
      ({ localConnectionString }) => new URL(localConnectionString ?? "none:").hostname,
    );
    expect(local).toEqual(["127.0.0.1", "127.0.0.1"]);
  });

  // By default Cloudflare keeps the whole address of each request, and a search may be an email (API-06, API-10).
  it("keeps what the app logs, and not the addresses", () => {
    for (const { observability } of [config, config.previews ?? {}]) {
      expect(observability).toMatchObject({ enabled: true, redact_query_string: true, logs: { invocation_logs: false } });
      expect(observability?.traces?.enabled ?? false).toBe(false);
    }
  });

  it("has no secret among its variables: anyone can read it", () => {
    const names = [config, config.previews, ...Object.values(config.env ?? {})].flatMap((settings) => Object.keys(settings?.vars ?? {}));
    expect(names.filter((name) => /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL/.test(name))).toEqual([]);
  });
});
