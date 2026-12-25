# A local database for the server suites

Written 25 December 2026, after a night spent rediscovering it. CI runs every database-backed suite; this is how to run the same suites on a working
copy, so a failing case is found here instead of in a shard twenty minutes later.

## What the CI job does

`.github/workflows/ci.yml`, `server-test`: three shards, each its own database on **port 5434**, owner `postgres` with password
`clinic_ci_owner_password`, image `postgres:16-alpine`. `TEST_DATABASE_URL` points at `clinic_078_accounting_shard<N>_test` and
`TEST_DB_ROLE_PASSWORD` is the password the harness gives `clinic_app`, `clinic_bypass`, `clinic_store` and `clinic_queue`. The harness
(`server/tests/setup/global-setup.ts`) creates those roles, runs `prisma migrate deploy` and truncates - so nothing but the database and the two
variables has to exist beforehand.

## What this sandbox has

- The PostgreSQL **client** only (`psql`), from `postgresql-client-14`. There is no server package, and no root to install one.
- `/workspace` is a network-backed volume. Do **not** build there: `npm ci` fails with `ENOTEMPTY` partway through, `initdb` refuses the directory
  (it cannot be made 0700), and everything is slow. Build in `/tmp` and keep the sources in `/workspace`.
- `pip install pgserver` gives a bundled PostgreSQL **16.2** - but with no contrib, and the migration `20260921120000_rbac_permissions` creates
  `pg_trgm`. Contrib from a 16.16 package will not load into 16.2 (`undefined symbol: pg_mblen_unbounded`), and the Debian-12 server build needs
  `libicu72`, which Ubuntu 22.04 does not have.

## The recipe that works

```sh
# 1. A working copy on local disk, with dependencies
git clone --filter=blob:none --no-checkout <repo> /workspace/clinic_system
cd /workspace/clinic_system && git sparse-checkout set server client docs specs .github
cp -a /workspace/clinic_system /tmp/cs          # build here, never on /workspace
cd /tmp/cs/server && npm ci --ignore-scripts && npx prisma generate

# 2. PostgreSQL 16.16 from the jammy build - matches this box's glibc and carries contrib
curl -O https://apt.postgresql.org/pub/repos/apt/pool/main/p/postgresql-16/postgresql-16_16.16-1.pgdg22.04+1_amd64.deb
mkdir -p /tmp/pg16 && dpkg-deb -x postgresql-16_16.16-1.pgdg22.04+1_amd64.deb /tmp/pg16
export PATH=/tmp/pg16/usr/lib/postgresql/16/bin:$PATH
mkdir -p /tmp/pgdata && chmod 700 /tmp/pgdata
initdb -D /tmp/pgdata -U postgres --auth=trust -E UTF8
pg_ctl -D /tmp/pgdata -o "-p 5434 -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/pg.log start
psql -h 127.0.0.1 -p 5434 -U postgres -c "alter user postgres password 'clinic_ci_owner_password';"
for s in 1 2 3; do psql -h 127.0.0.1 -p 5434 -U postgres -c "create database clinic_078_accounting_shard${s}_test;"; done

# 3. Run a suite the way the shard does
cd /tmp/cs/server
export TEST_DATABASE_URL="postgresql://postgres:clinic_ci_owner_password@127.0.0.1:5434/clinic_078_accounting_shard1_test?schema=public"
export TEST_DB_ROLE_PASSWORD=clinic_ci_role_password TZ=UTC
npx jest tests/entitlements/resolve.test.ts --maxWorkers=1
```

## What differs from CI, and why it is written down

- CI runs `postgres:16-alpine` (musl); this runs the Ubuntu jammy build of 16.16. Same major and minor version, different libc and packaging.
- Redis is not running here, so suites that need it will fail rather than skip. The entitlement suites do not.
- `prisma generate` can exceed the sandbox's per-command window; if it is killed, run it again and check `node_modules/.prisma/client` exists before
  blaming the code.

A local cluster that is slightly different from CI's is worse than none, because it produces greens that do not hold. If a suite passes here and
fails there, the difference above is the first thing to check.
