/**
 * The connection Hyperdrive hands to the Worker, here and deployed (ADR-0032). There is no other to fall back to: one
 * without Hyperdrive would seem to work, and leave the database without connections under load (ADR-0022).
 */
export function databaseUrl(bindings: unknown): string {
  const url = (bindings as { HYPERDRIVE?: { connectionString?: string } } | undefined)?.HYPERDRIVE?.connectionString;
  if (!url) throw new Error("Falta el binding HYPERDRIVE. Mira wrangler.jsonc.");
  return url;
}
