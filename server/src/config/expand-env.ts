/**
 * `${NAME}` references inside a .env value, filled in from the environment. `dotenv` does not do this, and the
 * database URLs are handed to Prisma explicitly (so Prisma's own .env expansion never sees them). Unknown names are
 * left as written so a typo stays visible in the error rather than becoming an empty string.
 */
export const expandReferences = (value: string, source: NodeJS.ProcessEnv = process.env): string =>
  value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => source[name] ?? whole);

/** Expands the named variables in place; a reference to another listed name resolves whatever their order in .env. */
export const expandEnvVars = (names: string[], source: NodeJS.ProcessEnv = process.env): void => {
  for (const name of names) {
    const value = source[name];
    if (value) source[name] = expandReferences(value, source);
  }
};
