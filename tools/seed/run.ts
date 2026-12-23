// Loads the made-up data in a deployed database, with a password that is not the public one of seed.sql (ADR-0032).

/** What this needs from a client of pg. */
export interface Database {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  end(): Promise<void>;
}
export interface Deps {
  connect(url: string): Promise<Database>;
  readSeed(): string;
  hash(password: string): Promise<string>;
}
export interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

// Short of this, it could be guessed. It also leaves out the public one, "condominia".
const MIN_PASSWORD = 16;

const failure = (code: number, message: string): Result => ({ code, stdout: "", stderr: `${message}\n` });

export async function run(env: Record<string, string | undefined>, deps: Deps): Promise<Result> {
  const url = env["MIGRATIONS_DATABASE_URL"];
  // Without a default, unlike the migrations: the local database has its own command, db:reset.
  if (!url || !URL.canParse(url)) return failure(2, "Falta MIGRATIONS_DATABASE_URL, la conexión del propietario, o no es una dirección.");
  const password = env["SEED_PASSWORD"];
  if (!password || password.length < MIN_PASSWORD) {
    return failure(2, `Falta SEED_PASSWORD, la contraseña de los usuarios de prueba, o tiene menos de ${MIN_PASSWORD} caracteres.`);
  }

  const { host } = new URL(url);
  let database: Database | undefined;
  try {
    const hash = await deps.hash(password);
    database = await deps.connect(url);
    const users = await load(database, deps.readSeed(), hash);
    return { code: 0, stdout: `Datos ficticios cargados en ${host}: ${users} usuarios, con la contraseña de SEED_PASSWORD.\n`, stderr: "" };
  } catch (error) {
    return failure(1, `No se cargó nada en ${host}: ${(error as Error).message}`);
  } finally {
    await database?.end();
  }
}

/** All or nothing: with the seed and without the change, anyone could log in with the public password. */
async function load(database: Database, seed: string, hash: string): Promise<number> {
  await database.query("begin");
  try {
    const { rows } = await database.query("select exists (select from auth.users) or exists (select from public.residentials) as used");
    if ((rows[0] as { used: boolean }).used) throw new Error("la base ya tiene datos, y no se mezclan");
    await database.query(seed);
    const changed = await database.query("update auth.credentials set password = $1 returning user_id", [hash]);
    if (changed.rows.length === 0) throw new Error("no se cambió ninguna contraseña");
    await database.query("commit");
    return changed.rows.length;
  } catch (error) {
    // Why it failed matters more than not being able to undo it: without a commit, nothing is saved.
    await database.query("rollback").catch(() => {});
    throw error;
  }
}
