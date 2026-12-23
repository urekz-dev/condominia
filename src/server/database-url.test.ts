import { describe, expect, it } from "vitest";
import { databaseUrl } from "./database-url.ts";

describe("databaseUrl", () => {
  it("is the connection Hyperdrive gives", () => {
    expect(databaseUrl({ HYPERDRIVE: { connectionString: "postgresql://hyperdrive.local/condominia" } })).toBe("postgresql://hyperdrive.local/condominia");
  });

  it.each([undefined, {}, { HYPERDRIVE: {} }, { HYPERDRIVE: { connectionString: "" } }, { DATABASE_URL: "postgresql://elsewhere" }])(
    "without Hyperdrive it fails, and looks for no other connection: %j",
    (bindings) => {
      expect(() => databaseUrl(bindings)).toThrow("HYPERDRIVE");
    },
  );
});
