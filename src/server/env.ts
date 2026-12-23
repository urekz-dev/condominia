/** Read on each request: Cloudflare gives them to the Worker, and locally they come from .dev.vars. */
export function env(name: "BETTER_AUTH_SECRET" | "BETTER_AUTH_URL" | "VOYAGE_API_KEY" | "SITE_INSPECTOR_URL"): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable ${name}. Copia .dev.vars.example a .dev.vars.`);
  return value;
}
