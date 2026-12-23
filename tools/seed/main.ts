// CLI entry point: MIGRATIONS_DATABASE_URL=… SEED_PASSWORD=… node tools/seed/main.ts
// The logic is in run.ts, which is unit-tested. test-seed.sh runs this one against a real database.
import { readFileSync } from "node:fs";
import { hashPassword } from "better-auth/crypto";
import { Client } from "pg";
import { run } from "./run.ts";

const result = await run(process.env, {
  async connect(connectionString) {
    const client = new Client({ connectionString });
    await client.connect();
    return client;
  },
  readSeed: () => readFileSync(new URL("../../database/seed.sql", import.meta.url), "utf8"),
  hash: hashPassword,
});
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.code;
