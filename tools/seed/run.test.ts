import { describe, expect, it } from "vitest";
import { run } from "./run.ts";
import type { Database } from "./run.ts";

const PASSWORD = "a-private-one-for-this-place";
const ENV = { MIGRATIONS_DATABASE_URL: "postgresql://owner:hidden-key@db.example/condominia", SEED_PASSWORD: PASSWORD };

/** A database that remembers what it was asked. `answers`: what each query that has a word in it returns, or how it fails. */
function world(answers: Record<string, unknown[] | Error> = {}) {
  const asked: { text: string; values: unknown[] | undefined }[] = [];
  const opened: string[] = [];
  let closed = 0;
  const known: Record<string, unknown[] | Error> = { "as used": [{ used: false }], "update auth.credentials": [{ id: 1 }, { id: 2 }], ...answers };
  const database: Database = {
    async query(text, values) {
      asked.push({ text, values });
      const answer = Object.entries(known).find(([word]) => text.includes(word))?.[1] ?? [];
      if (answer instanceof Error) throw answer;
      return { rows: answer };
    },
    async end() {
      closed += 1;
    },
  };
  const deps = {
    connect: async (url: string) => {
      opened.push(url);
      return database;
    },
    readSeed: () => "insert the seed",
    hash: async (password: string) => `hash of ${password}`,
  };
  return { deps, opened, texts: () => asked.map(({ text }) => text), asked, closed: () => closed };
}

describe("seed", () => {
  it("loads the data and changes the password before anyone can see it: in one transaction", async () => {
    const { deps, opened, texts, asked, closed } = world();
    const result = await run(ENV, deps);
    expect(result).toEqual({ code: 0, stdout: "Datos ficticios cargados en db.example: 2 usuarios, con la contraseña de SEED_PASSWORD.\n", stderr: "" });
    expect(opened).toEqual([ENV.MIGRATIONS_DATABASE_URL]);
    expect(texts()[0]).toBe("begin");
    expect(texts().at(-1)).toBe("commit");
    const seeded = texts().indexOf("insert the seed");
    const changed = asked.findIndex(({ text }) => text.includes("update auth.credentials"));
    expect(seeded).toBeGreaterThan(0);
    expect(changed).toBeGreaterThan(seeded);
    expect(asked[changed]!.values).toEqual([`hash of ${PASSWORD}`]);
    expect(closed()).toBe(1);
  });

  it("does not touch a database that has data", async () => {
    const { deps, texts, closed } = world({ "as used": [{ used: true }] });
    const result = await run(ENV, deps);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("ya tiene datos");
    expect(texts()).not.toContain("insert the seed");
    expect(texts().at(-1)).toBe("rollback");
    expect(closed()).toBe(1);
  });

  it.each([
    ["the seed", { "insert the seed": new Error("relation does not exist") }, "relation does not exist"],
    ["the change of password", { "update auth.credentials": new Error("no permission") }, "no permission"],
    ["the change of password, which reaches nobody", { "update auth.credentials": [] }, "ninguna contraseña"],
  ])("saves nothing if it fails in %s", async (_, answers, message) => {
    const { deps, texts, closed } = world(answers);
    const result = await run(ENV, deps);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(message);
    expect(texts()).not.toContain("commit");
    expect(texts().at(-1)).toBe("rollback");
    expect(closed()).toBe(1);
  });

  it("says why it failed even if the connection was lost and it cannot roll back", async () => {
    const { deps } = world({ "insert the seed": new Error("connection lost"), rollback: new Error("not connected") });
    expect((await run(ENV, deps)).stderr).toContain("connection lost");
  });

  it.each([
    ["no connection", { MIGRATIONS_DATABASE_URL: undefined }, "MIGRATIONS_DATABASE_URL"],
    ["a connection that is not an address", { MIGRATIONS_DATABASE_URL: "hidden-key" }, "MIGRATIONS_DATABASE_URL"],
    ["no password", { SEED_PASSWORD: undefined }, "SEED_PASSWORD"],
    ["the public password", { SEED_PASSWORD: "condominia" }, "SEED_PASSWORD"],
    ["a short password", { SEED_PASSWORD: "x".repeat(15) }, "SEED_PASSWORD"],
  ])("with %s it does not even connect", async (_, changes, name) => {
    const { deps, opened } = world();
    const result = await run({ ...ENV, ...changes }, deps);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(name);
    expect(result.stderr).not.toContain("hidden-key");
    expect(opened).toEqual([]);
  });

  it("fails without telling the connection if it cannot connect", async () => {
    const { deps } = world();
    const result = await run(ENV, { ...deps, connect: () => Promise.reject(new Error("timeout")) });
    expect(result).toEqual({ code: 1, stdout: "", stderr: "No se cargó nada en db.example: timeout\n" });
  });

  it("accepts a password of 16", async () => {
    expect((await run({ ...ENV, SEED_PASSWORD: "x".repeat(16) }, world().deps)).code).toBe(0);
  });
});
