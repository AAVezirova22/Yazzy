# Move Yazzy’s Railway backend to Oracle Cloud

Keep the website at `https://yazzy-navy.vercel.app`. Move the FastAPI server, its embedded worker, and PostgreSQL from Railway to one Oracle Cloud Infrastructure (OCI) VM. Vercel will forward its existing API paths to the new host. Android and iPhone will use the new API address directly. The Android download and update channel still uses GitHub Releases.

```text
Browser → yazzy-navy.vercel.app → Vercel rewrite ─┐
                                                  ├→ api.your-domain.example → Caddy → FastAPI + worker → PostgreSQL
Android APK and installed iPhone app ─────────────┘                            Oracle VM                 private Docker network
```

This procedure uses a rehearsal before the production cutover. Plan a short window when you can pause uploads and edits. The website’s public pages can still load during the window. Sign-in, the garage, and API-backed tools may be briefly unavailable. Time the database rehearsal and a Vercel preview build before choosing the window. Keep Railway available for recovery until Oracle passes the acceptance checks.

The backend built locally for Linux Arm64. The Compose and both Caddy configurations validated, and a disposable PostgreSQL 17 rehearsal restored a seeded Yazzy database twice. The restored tables kept forced row-level security, the runtime login could be frozen and re-enabled, and the Arm64 API passed its database health check. Test your real Railway archive, OCI hostname and network path before switching traffic.

## 1. Set the performance target before you move

On December 24, 2026, 12 fresh HTTPS requests per endpoint from the current connection returned HTTP 200. The figures include network and TLS time. These lightweight requests establish a baseline for reachability and database round trips. Full sign-in, trip history and uploads need separate tests.

| Current path | Median time to first byte | Slowest of 12 |
| --- | ---: | ---: |
| Railway `/ping`, with no database access | 208 ms | 289 ms |
| Railway `/health`, with a database query | 296 ms | 381 ms |
| Vercel `/health` forwarding to Railway | 367 ms | 485 ms |

**Expected on Oracle.** One warm Ampere A1 VM with 2 OCPUs and 12 GB is a reasonable starting size for Yazzy’s current small deployment. The API and database still sit close together, as they do on Railway. The regional route from your phone or Vercel to Oracle, OCI disk latency, and contention between uploads and trip processing will determine the result. The public website still loads from Vercel. Its API-backed screens and native sync are the parts to compare. The worker’s existing trip rebuild delay remains in effect. Measure a finished drive separately from a drive still recording. Slow external advisor or OBD Finder calls also depend on their provider. See [the hosting notes](HOSTING.md) and [the embedded worker](../backend/src/yazzy/workers/runner.py).

**Suggested cutover thresholds.** From the same network and around the same time, aim for a median within 50 ms and a 95th percentile within 100 ms of the corresponding Railway path. Use at least 30 requests per path for the acceptance check and repeat on Wi‑Fi and cellular. Require zero unexpected HTTP failures and comparable results in the garage and in both apps. You can revise those thresholds for what you can actually feel in the app. A faster `/ping` alone does not justify moving.

Run this from your Mac once the Oracle host is ready. Set `OCI_API` to the real address. A Vercel preview with the updated rewrite can be added as a fourth URL. Keep the 0.3-second gap for a light, sequential check.

```bash
OCI_API=https://api.your-domain.example
for base in https://yazzy-api-production.up.railway.app "$OCI_API" https://yazzy-navy.vercel.app; do
  printf '\n%s\n' "$base"
  for n in {1..30}; do
    curl -sS --max-time 10 -H 'Cache-Control: no-cache' -o /dev/null \
      -w '%{http_code},%{time_starttransfer},%{time_total}\n' \
      "$base/health?migration_probe=$n-$(date +%s)"
    sleep 0.3
  done
done
```

Each output row contains HTTP status, time to first byte, and total time in seconds. Sort the times for each group of 30 and compare groups. Convert seconds to milliseconds by multiplying by 1,000. For 30 successful requests, the nearest-rank 95th percentile is the 29th value in ascending order. Record any timeouts separately. Compare Oracle direct with Railway direct and Vercel-through-Oracle with Vercel-through-Railway. Repeat realistic actions using the same account, vehicle, date range and network. Check garage open, latest trips, vehicle health, and how long a closed short trip takes to appear after its final upload.

## 2. Inventory Railway and make a backup before provisioning

1. In Railway, open the `yazzy` project and record the production environment, latest successful API deployment, build source or revision, start command, health check, and database service. The repository documents `yazzy-api`, Railway’s `Postgres` service, `sh scripts/start-api.sh`, `/ping`, and an embedded worker. Confirm those values in your project. Keep the same backend release for the migration when you can identify it. Make application upgrades separately. [Current hosting notes](HOSTING.md)
2. Record resolved API variables privately. Keep `YAZZY_ENV`, account/demo settings, the existing `SESSION_SECRET`, access password if enabled, and any OIDC, advisor, car-image, OBD Finder, or update settings you actually use. The Oracle stack supplies new values for `DATABASE_URL`, `PORT` and `FORWARDED_ALLOW_IPS`. Keep `WEB_ORIGIN=https://yazzy-navy.vercel.app`. Railway sealed values cannot be read back. Recover them from your password manager or plan a separate rotation and test before cutover. [Railway sealed variables](https://docs.railway.com/enterprise/security)
3. Check Railway’s database service for an available backup. Take a separate logical dump using the database administrator in the next step. A Railway volume backup is useful for Railway recovery and the portable dump is what you restore on Oracle. Store backups in an encrypted location. They can include account records, telemetry, trip locations and device enrollment data.
4. Check whether there are independent writers such as a simulator, scheduled job, or another client with write credentials. Record how to pause them. The database freeze later targets Yazzy’s runtime login only.

### Connect to the source database from your Mac

In the Railway **Postgres** service, open **Settings → Networking** and add temporary public TCP access if the service has no proxy. Use the generated proxy hostname and port, the administrative PostgreSQL username, and the actual Yazzy database name. The hosting notes use `yazzy` as the database and runtime role, with a different administrator. Use the administrator here so forced row-level security (RLS) does not hide rows from the backup. Railway can charge egress for a TCP export. Remove the proxy after the migration or between rehearsals. [Railway Postgres connections](https://docs.railway.com/databases/postgresql)

Install the PostgreSQL client for the source major version. Homebrew’s `libpq` installs `psql`, `pg_dump`, and `pg_restore`. A current client can inspect the server version. For the actual dump, use a client of the same major version as Railway when available, or choose compatible dump/restore clients and test the round trip. A client older than the server refuses the dump. [PostgreSQL pg_dump documentation](https://www.postgresql.org/docs/current/app-pgdump.html)

Run these in a dedicated Mac terminal. Replace the sample host and port. Set `PGSSLMODE=verify-full` and a trusted `PGSSLROOTCERT` when you have the CA and certificate hostname for the proxy. The sample uses `require` to insist on TLS with Railway’s published proxy endpoint. `-W` prompts for the database password and keeps it out of command history. Put `BACKUP_DIR` on an encrypted Mac volume.

```bash
export PGHOST=your-proxy.proxy.rlwy.net
export PGPORT=12345
export PGUSER=postgres
export PGDATABASE=yazzy
export PGSSLMODE=require
export PGCONNECT_TIMEOUT=10

BACKUP_DIR="$HOME/yazzy-migration-backups"
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

psql -X -W -v ON_ERROR_STOP=1 <<'SQL'
SELECT current_database(), current_user, version();
SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid();
SHOW server_encoding;
SELECT datcollate, datctype FROM pg_database WHERE datname = current_database();
SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size;
SELECT extname, extversion FROM pg_extension ORDER BY extname;
SELECT version_num FROM alembic_version;
SELECT rolname, rolcanlogin, rolsuper, rolbypassrls
FROM pg_roles WHERE rolname IN (current_user, 'yazzy');
SQL
```

Confirm TLS is active, `current_database()` is your live Yazzy database, and the administrator can dump all tenants. The usual expected source is a superuser such as `postgres` and a separate `yazzy` login with neither superuser nor `BYPASSRLS`. Inspect the Railway API `DATABASE_URL` to confirm the role name. If names differ, substitute the verified names in the cutover SQL. Record the PostgreSQL major, locale, extension list, and Alembic revision. Match the database major on Oracle. If the source uses extensions beyond built-in `plpgsql` or a custom locale, match those settings before the trial restore.

```bash
REHEARSAL_DUMP="$BACKUP_DIR/railway-rehearsal-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --file="$REHEARSAL_DUMP" -W
pg_restore --list "$REHEARSAL_DUMP" > "$REHEARSAL_DUMP.list"
ls -lh "$REHEARSAL_DUMP"
```

Both commands must succeed. Review the archive listing for table data and row-security policies. This dump is a consistent snapshot while Railway continues to run. The final dump will happen after writers are paused. A full privileged dump preserves the rows for existing accounts, vehicles, trips, device assignments, and pending jobs. [PostgreSQL pg_dump documentation](https://www.postgresql.org/docs/current/app-pgdump.html)

## 3. Create the OCI VM, public IP and API hostname

1. Choose a nearby EU **home region** if you are creating the tenancy. Always Free compute is tied to the home region. Pick based on the choices OCI offers and available A1 capacity, then measure from your network. In OCI Console choose **Compute → Instances → Create instance**.
2. Use **Ubuntu 24.04 LTS Arm64**, shape **`VM.Standard.A1.Flex`**, **2 OCPUs**, and **12 GB RAM**, with the **Always Free eligible** label. For a small database, an 80 GB boot volume is a practical starting point if it fits your tenancy’s total free allocation. Leave capacity for updates, database growth, and temporary dumps. OCI’s current Free Tier provides 200 GB of combined block storage. Inspect the cost estimate, boot volume and any existing allocations. Avoid solving a capacity error by selecting a billed shape unless you intend to pay. [Oracle Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
3. Put the VM in a **public subnet**. Confirm its route table sends `0.0.0.0/0` to an **Internet Gateway**. Assign a public IPv4. For a stable DNS destination, use an OCI **reserved public IPv4** attached to the VM’s primary private IP. Check its availability and pricing for your tenancy. If you start with an ephemeral IP and switch to a reserved one, update DNS and newly opened SSH sessions. [OCI instance networking](https://docs.oracle.com/en-us/iaas/Content/Compute/Tasks/launchinginstance.htm) · [OCI public IPs](https://docs.oracle.com/en-us/iaas/Content/Network/Tasks/managingpublicIPs.htm)
4. Upload your **SSH public key** at creation. In the network security group or subnet security list allow inbound TCP **22** from your public IP as `/32`, and **80** and **443** from `0.0.0.0/0`. Check rules in both places because applicable allow rules combine. Keep PostgreSQL’s `5432` and Uvicorn’s `8000` private. Keep working SSH access while editing rules. Allow outbound DNS and HTTPS for certificates, image/package downloads and the app’s current external providers. [OCI networking overview](https://docs.oracle.com/en-us/iaas/Content/Network/Concepts/overview.htm)
5. Create a DNS **A record** for a hostname you control, for example `api.your-domain.example`, pointing at the reserved IPv4. The `.example` address throughout this runbook is a placeholder. An existing domain or an available free Duck DNS hostname works. Use a DNS-only record for the initial setup and leave AAAA unset unless you configure public IPv6. Keep your web domain and Vercel DNS as they are. [Duck DNS](https://www.duckdns.org/about.jsp) · [Caddy HTTPS requirements](https://caddyserver.com/docs/automatic-https)

```bash
# Mac terminal. Substitute the reserved IPv4 and your actual hostname.
ssh ubuntu@YOUR_ORACLE_PUBLIC_IP
dig +short A api.your-domain.example
```

If SSH times out, check the IP, your current source address, the Internet Gateway route, OCI ingress and the SSH key. For HTTPS failures, also check the Ubuntu firewall. Docker-published ports can bypass UFW filtering, so keep the published-port list and OCI ingress tight. [Docker’s Ubuntu firewall notes](https://docs.docker.com/engine/install/ubuntu/#firewall-limitations)

## 4. Install Docker and prepare the backend-only stack

On the VM, follow [Docker Engine installation for Ubuntu](https://docs.docker.com/engine/install/ubuntu/#install-using-the-apt-repository) using Docker’s signed apt repository. Install the Docker Engine, Buildx, and Compose plugins. This configuration uses Compose 2.30 or later for raw environment files. Run the server commands below as a user authorized to run Docker, or add `sudo` to each `docker` command. Docker access carries administrator-level privileges on the VM. [Compose environment file format](https://docs.docker.com/reference/compose-file/services/#env_file)

```bash
# Oracle terminal
uname -m                         # expected: aarch64
sudo systemctl enable --now docker
docker compose version
umask 077
mkdir -p "$HOME/yazzy-oracle/caddy" "$HOME/yazzy-oracle/incoming"
cd "$HOME/yazzy-oracle"
git clone https://github.com/AAVezirova22/Yazzy.git repo
git -C repo log -1 --oneline
# Select the Railway backend revision you recorded and inspect it:
git -C repo checkout BACKEND_REVISION
```

Create `~/yazzy-oracle/.env` with these keys. Replace `17` with the verified source major. Choose `TEST_PUBLIC_IP` as the current public IPv4 of the Mac you will use for the rehearsal, without `/32`. Create a random `POSTGRES_ADMIN_PASSWORD` for the Oracle database administrator and a **different** password for the runtime role. Generate each using `openssl rand -hex 32` and store both privately. A hex runtime password can be placed in the connection URL without special-character escaping.

```dotenv
POSTGRES_MAJOR=17
POSTGRES_ADMIN_PASSWORD=replace_with_oracle_admin_password
API_HOST=api.your-domain.example
TEST_PUBLIC_IP=replace_with_your_mac_public_ipv4
```

Create `~/yazzy-oracle/api.env`. Start with the rehearsal database. Preserve the actual Railway settings where the examples below differ. Copy optional variables only if set on Railway, including `YAZZY_PASSWORD_ACCOUNTS`, `OIDC_*`, `ADVISOR_*`, `OBD_AI_*`, `CAR_IMAGE_API_KEY`, `YAZZY_UPDATES_URL`, and `YAZZY_REBUILD_DELAY_SECONDS`. Use literal values without shell quotes in this raw file. The database password here is the new Oracle runtime password.

```dotenv
DATABASE_URL=postgresql+psycopg://yazzy:replace_with_oracle_runtime_password@db:5432/yazzy_rehearsal
WEB_ORIGIN=https://yazzy-navy.vercel.app
YAZZY_ENV=staging
YAZZY_DEMO_ENABLED=true
YAZZY_EMBEDDED_WORKER=true
YAZZY_ACCESS_PASSWORD=copy_the_current_railway_value
SESSION_SECRET=copy_the_current_railway_value
```

`staging` is the current hosted mode documented in the repo. `production` enforces HTTPS OIDC and disables the demo entry. Leave that auth-mode change for a separate release. The embedded worker uses the durable SQL jobs table, so this stack follows Railway’s embedded deployment without a separate Redis server or Celery process. `FORWARDED_ALLOW_IPS` is narrowed to Caddy’s private address. Caddy supplies forwarding headers, and request origin checks still expect the Vercel website. [Current deployment settings](HOSTING.md) · [Caddy reverse proxy headers](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#headers)

Create `~/yazzy-oracle/compose.yaml`.

```yaml
name: yazzy-oracle

services:
  db:
    image: postgres:${POSTGRES_MAJOR:?Set POSTGRES_MAJOR in .env}
    restart: unless-stopped
    environment:
      POSTGRES_USER: postgres
      POSTGRES_DB: postgres
      POSTGRES_PASSWORD: ${POSTGRES_ADMIN_PASSWORD:?Set POSTGRES_ADMIN_PASSWORD in .env}
      PGDATA: /yazzy-postgres/data
    volumes:
      - postgres_data:/yazzy-postgres
    healthcheck:
      test: [CMD-SHELL, 'pg_isready -U postgres -d postgres']
      interval: 5s
      timeout: 3s
      retries: 20
    logging:
      driver: local
    networks: [private]

  api:
    build:
      context: ./repo
      dockerfile: infrastructure/backend.Dockerfile
    command: [sh, scripts/start-api.sh]
    restart: unless-stopped
    env_file:
      - path: ./api.env
        format: raw
    environment:
      PORT: '8000'
      FORWARDED_ALLOW_IPS: '172.30.251.10'
    depends_on:
      db:
        condition: service_healthy
    healthcheck:
      test: [CMD, python, -c, 'from urllib.request import urlopen; urlopen("http://127.0.0.1:8000/ping", timeout=3).close()']
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 60s
    init: true
    logging:
      driver: local
    networks: [private]

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    environment:
      API_HOST: ${API_HOST:?Set API_HOST in .env}
      TEST_PUBLIC_IP: ${TEST_PUBLIC_IP:?Set TEST_PUBLIC_IP in .env}
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - ./caddy:/etc/caddy:ro
      - caddy_data:/data
      - caddy_config:/config
    logging:
      driver: local
    networks:
      private:
        ipv4_address: 172.30.251.10

networks:
  private:
    ipam:
      config:
        - subnet: 172.30.251.0/24

volumes:
  postgres_data:
  caddy_data:
  caddy_config:
```

This Docker bridge gives API and Postgres outbound access and publishes only Caddy ports. If the chosen bridge subnet overlaps an existing network on the VM, change it and update both the static Caddy address and `FORWARDED_ALLOW_IPS` together. The explicit `PGDATA` keeps PostgreSQL’s files in the named volume independent of the image’s usual layout. Preserve that volume and Caddy’s `/data` across deployments. Use a matching major rather than changing the image’s major version in place. [Postgres Docker image](https://hub.docker.com/_/postgres) · [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

Create `~/yazzy-oracle/caddy/Caddyfile`. During the rehearsal, only your Mac’s public IP can access the full API. Public health and config calls stay available for validation and comparison. Leave this restriction in place until the final restore.

```caddyfile
{$API_HOST} {
    header {
        Cache-Control "private, no-store"
        X-Yazzy-Origin "oracle"
    }

    @checks path /ping /health /api/v1/auth/config
    handle @checks {
        reverse_proxy api:8000
    }

    @operator remote_ip {$TEST_PUBLIC_IP}
    handle @operator {
        reverse_proxy api:8000
    }

    handle {
        respond "Yazzy migration rehearsal" 503
    }
}
```

```bash
# Oracle terminal, in ~/yazzy-oracle
chmod 600 .env api.env
docker compose config --quiet
docker compose up -d --wait db
docker compose build api
```

Building here verifies that the current Python dependencies have Linux Arm64 support on the selected VM. Resolve build failures while Railway is still serving traffic. Don’t configure an x86 emulator to conceal an unsupported dependency. Use `docker compose config --quiet` to validate configuration without printing resolved secrets.

## 5. Restore and test a Railway copy on Oracle

Copy the rehearsal dump from the Mac terminal that has `REHEARSAL_DUMP` set. SSH encrypts the transfer. Restrict its permissions on the VM.

```bash
# Mac terminal
scp "$REHEARSAL_DUMP" ubuntu@YOUR_ORACLE_PUBLIC_IP:~/yazzy-oracle/incoming/rehearsal.dump
```

```bash
# Oracle terminal, in ~/yazzy-oracle
chmod 600 incoming/rehearsal.dump
docker compose exec db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1
```

In that PostgreSQL prompt, create the runtime role as an ordinary login. Enter the **Oracle runtime password** from `api.env` twice when `\password` prompts. Keep the same runtime role name used in the dump unless you have checked all role references. The example uses `yazzy`.

```sql
CREATE ROLE yazzy LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
\password yazzy
CREATE DATABASE yazzy_rehearsal OWNER yazzy TEMPLATE template0;
\q
```

Restore schema and rows to the empty database. The administrator authenticates locally, then `--role=yazzy` creates the objects owned by the restricted runtime role. The archive restores forced RLS policies while the API connects with the non-superuser role. `--no-owner --no-acl` avoids importing Railway-specific owners and grants. If your inventory showed additional application roles or custom grants, explicitly recreate and verify those first. `--single-transaction` prevents a partial restore if an error occurs. A large database may require a different restore plan and a longer window. [PostgreSQL pg_restore documentation](https://www.postgresql.org/docs/current/app-pgrestore.html)

```bash
# Oracle terminal
set -o pipefail
docker compose exec -T db pg_restore -U postgres --dbname=yazzy_rehearsal \
  --role=yazzy --no-owner --no-acl --exit-on-error --single-transaction \
  < incoming/rehearsal.dump

docker compose exec -T db psql -X -U postgres -d yazzy_rehearsal \
  -v ON_ERROR_STOP=1 -c 'ANALYZE;'
```

Run the following inspection as the database administrator on Oracle. Run the same queries on Railway to establish what to expect. For the rehearsal, counts may differ from live Railway because users kept writing after the dump. For the final frozen copy, counts and latest batch time should match before starting the API. If the dump and current backend revision differ, compare Alembic revisions before letting the startup script run migrations. `scripts/start-api.sh` invokes migrations, optionally seeds the demo, and starts Uvicorn.

```bash
docker compose exec -T db psql -X -U postgres -d yazzy_rehearsal -v ON_ERROR_STOP=1 <<'SQL'
SELECT version_num FROM alembic_version;
SELECT 'accounts' AS item, count(*) FROM accounts
UNION ALL SELECT 'vehicles', count(*) FROM vehicles
UNION ALL SELECT 'trips', count(*) FROM trips
UNION ALL SELECT 'devices', count(*) FROM devices
UNION ALL SELECT 'batches', count(*) FROM batches
UNION ALL SELECT 'samples', count(*) FROM samples
UNION ALL SELECT 'fuel_entries', count(*) FROM fuel_entries;
SELECT to_timestamp(max(received_at)) AS last_batch_received FROM batches;
SELECT status, count(*) FROM jobs GROUP BY status ORDER BY status;
SELECT relname, relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) AS owner
FROM pg_class WHERE relname IN ('vehicles', 'trips', 'devices', 'samples', 'jobs')
ORDER BY relname;
SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'yazzy';
SQL
```

Expect the two row-security columns to be true for scoped tables such as `vehicles` and `trips`, owner `yazzy`, and no superuser or RLS bypass on the role. Compare against the actual source for each table. On a rehearsal copy with vehicles, the runtime role should see zero vehicles without a tenant set. An admin count above zero paired with a runtime count of zero checks that the privilege boundary survived the restore.

```bash
docker compose exec -T db psql -X -U postgres -d yazzy_rehearsal \
  -v ON_ERROR_STOP=1 -c 'SET ROLE yazzy; SELECT count(*) FROM vehicles;'

docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile
docker compose up -d --wait api caddy
docker compose ps
docker compose logs --tail=80 api caddy
```

Test HTTPS from your Mac. Substitute the real hostname and wait for DNS and certificate issuance if necessary.

```bash
OCI_API=https://api.your-domain.example
curl -fsS "$OCI_API/ping"
curl -fsS "$OCI_API/health"
curl -fsS "$OCI_API/api/v1/auth/config"
curl -fsS -D - -o /dev/null "$OCI_API/health"
```

Expect `/ping` and `/health` to return `status: ok`. The `hardwareVerified` field is separate from network health. Compare the auth flags with Railway. Check the `X-Yazzy-Origin: oracle` header and the trusted TLS chain. If only some networks fail, verify A/AAAA records and OCI ingress. Test that strangers hitting `/api/v1/auth/me` receive the rehearsal `503` and your allowlisted Mac reaches the normal auth response.

Use the rehearsal to check an existing account against the copied database and compare its expected garages and trip history. For a test with an actual phone and adapter, use a spare installation with a distinct test vehicle or wait for the final cutover. The production phones should keep streaming to Railway while you rehearse. A real phone switched onto the copy would start sending writes to the copy and could change its saved pairing. Reboot the Oracle **rehearsal** host once, then confirm Docker, Postgres, API, Caddy and HTTPS return without your SSH session open. Watch CPU, RAM, disk and errors after a test run.

```bash
# Oracle terminal
free -h
df -h
docker stats --no-stream
docker compose logs --since 15m api
```

Run the health timing comparison from section 1. Repeat it with Oracle’s API processing a realistic task on the rehearsal copy. If you have periodic slow responses, check CPU, available memory, disk and queue progress before increasing VM size. The native app uses cached data when opening screens. Compare the time to refresh from the backend as well as the initial open.

## 6. Prepare Vercel and the mobile updates before the maintenance window

### Website

In a branch, change the destinations in `apps/web/vercel.json`. Preserve the existing source paths, headers, and `cleanUrls` and `trailingSlash` settings. Keep `WEB_ORIGIN=https://yazzy-navy.vercel.app` on Oracle. This allows Vercel to preserve browser same-origin login and cookie behavior. Keep the rewrite uncached for account and vehicle traffic. [Vercel external rewrites](https://vercel.com/docs/routing/rewrites)

```json
"rewrites": [
  {
    "source": "/api/:path*",
    "destination": "https://api.your-domain.example/api/:path*"
  },
  {
    "source": "/health",
    "destination": "https://api.your-domain.example/health"
  }
]
```

Run `npm run build`. If Vercel creates an accessible preview for the branch, check `/health` and `/api/v1/auth/config` for `X-Yazzy-Origin: oracle`. A browser login on the preview can be rejected because the preview hostname is different from the configured production origin. Use the actual Vercel domain for production login testing after traffic switches. Record the current production Vercel deployment ID and the commit containing only the rewrite change. Prepare how you will restore the previous rewrite. The current GitHub workflow triggers Vercel on pushes to `main`. [Yazzy Vercel workflow](../.github/workflows/vercel-deploy.yml)

### iPhone and Android

`python3 scripts/build_ios.py` builds the **Release** configuration with Xcode, installs it on your connected iPhone, and launches it. The app has its JavaScript bundle, so a valid installation can reach the new HTTPS API with the Mac off. The command line below overrides the default baked into a **new build**. A free Apple Personal Team still needs the build renewed when its seven-day provisioning profile expires. [Yazzy iOS build script](../scripts/build_ios.py) · [Apple Personal Team provisioning](https://developer.apple.com/help/account/basics/about-your-developer-account/)

**A reinstall alone may keep the existing Railway URL.** Yazzy reads its saved server address before its bundled default. The current automatic migration list covers Render only. Keep the following options separate:

- **First-time install or signed-out test device.** In sign-in choose **Server → Change** and enter the new HTTPS URL. If you build with the new default, the address is already offered on a clean install. Reuse an existing account from the restored database. [Sign-in screen](../apps/mobile/components/SignIn.tsx)
- **The existing iPhone and Android installations.** Prepare an in-place migration update ahead of time, then install it after the Oracle production database is ready. Extend `RETIRED` in `apps/mobile/components/server.ts` to recognize the exact old Railway URL alongside Render, set the build default to the new API, and test that code path on a spare device. The existing logic moves the saved URL, clears cached vehicle/config selections, and retains the account token. Review the cache-reset comment when making the change and confirm the restored database accepts the saved account token. Use the same app identifiers and signing setup for an in-place install. A manual sign-out currently removes some on-phone private records, including locally stored registration certificate photos. An ordinary reinstall over the app with its original signing setup and the server migration is preferable for preserving local data. [Saved server behavior](../apps/mobile/components/server.ts) · [Phone-only data cleanup](../apps/mobile/components/privacy.ts)

The planned code change for existing installations, once you are ready to build the migration update:

```typescript
const RETIRED = [
  'https://yazzy-api.onrender.com',
  'https://yazzy-api-production.up.railway.app',
];
```

When you later make the mobile change, update the durable default in both build scripts or keep `EXPO_PUBLIC_API_URL` in the gitignored mobile configuration so future rebuilds keep the new host. While preparing the migration build on your Mac, explicitly set the URL and confirm the script prints it. `build_ios.py` installs immediately, so run it on your main iPhone **after Oracle is ready**. The APK command below builds a local file and can be rehearsed before cutover. For an in-app Android update, the release commit must increase the build number, because Yazzy calculates `versionCode` from the commit count. Publish only after the backend switch has passed checks. [APK build script](../scripts/build_apk.py)

```bash
# Mac, in the Yazzy repo, using the migration build source
EXPO_PUBLIC_API_URL=https://api.your-domain.example python3 scripts/build_ios.py
EXPO_PUBLIC_API_URL=https://api.your-domain.example python3 scripts/build_apk.py
# After acceptance, if distributing the update through the existing GitHub Releases channel:
EXPO_PUBLIC_API_URL=https://api.your-domain.example python3 scripts/build_apk.py --publish
```

Keep these mobile changes out of the web-only rewrite commit so a Vercel rollback cannot accidentally replace the mobile source change. Older apps with the Railway address need the update or a manually changed server. The Railway-provided hostname stays on Railway. If you have phones you cannot update during the cutover, plan and test a short-lived Railway reverse proxy to Oracle before retiring that hostname. Keep one writable database. A redirect is a poor substitute for a tested proxy for authenticated telemetry POST requests.

## 7. Cut over while the phones are idle

### 7.1 Pause writers and take the final snapshot

1. On each recording phone, stop recording and upload everything still queued to Railway. Confirm zero queued samples in **Drive**. Record the most recent visible trip or upload time. Pause the simulator and any other writers. The native recorder stores the API URL separately and reconfiguration can fail with data still in the queue. Do not use **Reset recorder (discard queue)** during migration. [Yazzy recorder pairing flow](../apps/mobile/components/tabs/Drive.tsx) · [iOS recorder](../apps/mobile/modules/yazzy-recorder/ios/YazzyRecorderModule.swift)
2. Announce the maintenance window. Keep users from editing until told the new backend is open. Leave the existing Vercel deployment and both databases in place. Stop the Oracle rehearsal API with `docker compose stop api` in the Oracle directory. Leave Postgres and Caddy running.
3. Freeze the source writes. Connect to **Railway PostgreSQL as the administrator** from the Mac terminal in section 2. Verify the database and that `yazzy` is the distinct API login with `rolcanlogin=true`, then run the following. This step temporarily takes live Railway API database operations offline. It blocks new API connections and ends the existing ones. Any in-flight transactions that have not committed are rolled back. If another worker uses another database login, stop that writer separately. Do not apply `NOLOGIN` to your admin account. [PostgreSQL ALTER ROLE](https://www.postgresql.org/docs/current/sql-alterrole.html) · [Session termination](https://www.postgresql.org/docs/current/functions-admin.html#FUNCTIONS-ADMIN-SIGNAL)

```sql
SELECT current_database(), current_user;
SELECT rolname, rolcanlogin, rolsuper FROM pg_roles WHERE rolname = 'yazzy';
ALTER ROLE yazzy NOLOGIN;
SELECT pg_terminate_backend(pid, 5000)
FROM pg_stat_activity
WHERE datname = current_database() AND usename = 'yazzy' AND pid <> pg_backend_pid();
SELECT count(*) AS remaining_api_connections
FROM pg_stat_activity WHERE usename = 'yazzy';
```

Proceed when the API role has no sessions and all other writers are stopped. Leave Railway’s Postgres service, data volume, and variables in place. Keep old clients pointed away from writes until the decision to go live or roll back.

```bash
# Mac terminal using the Railway admin connection from section 2
FINAL_DUMP="$BACKUP_DIR/railway-final-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --file="$FINAL_DUMP" -W
pg_restore --list "$FINAL_DUMP" > "$FINAL_DUMP.list"
scp "$FINAL_DUMP" ubuntu@YOUR_ORACLE_PUBLIC_IP:~/yazzy-oracle/incoming/final.dump
```

Stop here on any error. Keep a second encrypted copy of the final archive off the Oracle VM. Check the source counts and timestamp from section 5 while still frozen.

### 7.2 Restore the final archive into a fresh database

On Oracle, create a **new empty** database named `yazzy`, separate from `yazzy_rehearsal`. If `yazzy` already exists, investigate and choose a new empty database, adjusting `api.env` to match. Never overwrite an unknown existing database.

```bash
# Oracle terminal, in ~/yazzy-oracle
chmod 600 incoming/final.dump
docker compose exec -T db psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -c 'CREATE DATABASE yazzy OWNER yazzy TEMPLATE template0;'

docker compose exec -T db pg_restore -U postgres --dbname=yazzy \
  --role=yazzy --no-owner --no-acl --exit-on-error --single-transaction \
  < incoming/final.dump

docker compose exec -T db psql -X -U postgres -d yazzy -v ON_ERROR_STOP=1 \
  -c 'ANALYZE;'
```

Run the count, timestamp, role and RLS checks from section 5 using `-d yazzy`. Compare with the frozen source **before** starting the worker. Then edit only the database name in `~/yazzy-oracle/api.env`, from `/yazzy_rehearsal` to `/yazzy`, and recreate the API container so it loads the new environment.

```bash
docker compose up -d --wait --force-recreate api
docker compose logs --tail=80 api
curl -fsS "https://api.your-domain.example/health"
```

Verify the direct API from your allowlisted Mac. Pending PostgreSQL jobs can resume on Oracle. Jobs with an existing lease can take until the lease expires and the worker checks again. Confirm workers do not enter a retry loop and that you opened the expected account from the restored data. [Job ledger and lease behavior](../backend/src/yazzy/workers/runner.py)

### 7.3 Open Oracle and switch clients

1. Replace the rehearsal Caddyfile with the production version below. This opens the authenticated API to phone networks and to Vercel’s proxy. Caddy remains the only public service on these HTTP ports.

```caddyfile
{$API_HOST} {
    header {
        Cache-Control "private, no-store"
        X-Yazzy-Origin "oracle"
    }
    reverse_proxy api:8000
}
```

```bash
# Oracle terminal
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
```

2. Merge or push the **prepared web rewrite** to `main` and wait for Vercel production to report ready. Check the production URL from the Mac. `/health` and `/api/v1/auth/config` should return HTTP 200 and carry `X-Yazzy-Origin: oracle`. Open My Garage in a private browser window to test sign-in with a fresh cookie. Check an existing signed-in browser separately and sign in again if required. Test OBD Finder if you use it, as its web requests also follow the rewrite. [Yazzy Vercel deployment workflow](../.github/workflows/vercel-deploy.yml)

```bash
curl -fsS -D - -o /dev/null https://yazzy-navy.vercel.app/health
curl -fsS -D - -o /dev/null https://yazzy-navy.vercel.app/api/v1/auth/config
```

3. Install or distribute the prepared iOS and Android builds or change the address on devices already at sign-in. Test with Wi‑Fi off on both phones. Confirm the same account, vehicle and historical trips appear. With the queue empty, start recording on the selected car to refresh the native recorder’s endpoint. Verify the adapter connection, then take or simulate a controlled pilot trip. Confirm the queue drains, a new batch appears on Oracle, and the trip is visible on the web. Keep public use paused until those checks pass. If a business vehicle reports an existing recorder assignment, use its owner/manager assignment workflow. Preserve the restored device and assignment data.
4. Rerun the direct and Vercel latency tests and repeat the garage actions. Watch `docker compose logs -f --tail=100 api caddy`, `docker stats --no-stream`, and `df -h` on Oracle. Check trip processing after ignition off or stop as well as the raw upload response. Once the agreed threshold and functional checks pass, resume normal writes. Railway stays frozen as a rollback copy.

## 8. Rollback and first week of operation

**If validation fails before meaningful Oracle writes**, stop Oracle’s API and restore the old Vercel rewrite or roll back to the recorded Vercel deployment. On Railway PostgreSQL, as admin, re-enable the runtime login with `ALTER ROLE yazzy LOGIN;`. Confirm Railway `/health` returns 200, then confirm Vercel’s health route reaches Railway and web login works. Phones already switched to Oracle also need the Railway endpoint again. The migration build only migrates from a retired address in one direction, so a rollback build must deliberately migrate the Oracle URL back while allowing Railway as the new default, or use the sign-in server picker on an appropriate device. Include that phone recovery in the rehearsal.

**If real users have written to Oracle**, pause writes on both sides and back up Oracle first. Railway’s snapshot will be stale. Review the new trips, batches and other edits to decide whether to fix Oracle in place or restore the latest Oracle state into a fresh Railway database and validate it before switching routes. Simply reopening both systems or pointing back at the old Railway snapshot would split or lose history.

Keep the old database frozen through several normal drives and the observation period you budgeted for. Verify a fresh off-VM Oracle backup and a trial restore after cutover, then remove the temporary Railway TCP proxy and retire the old services when you are ready. Keep the final Railway archive according to your data retention needs. OCI may reclaim idle Always Free instances, and the VM is a single point of failure. Keep the Oracle Compose configuration, a private copy of its secrets, the database archive, and a recovery procedure outside the VM. [Oracle idle reclaim conditions](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [Yazzy backup and retention notes](OPERATIONS.md)

Use the active database’s admin role for backups because the runtime role is scoped by tenant. For example, on Oracle:

```bash
# Oracle terminal, in ~/yazzy-oracle. Copy the completed archive to encrypted storage off the VM.
set -o pipefail
umask 077
mkdir -p "$HOME/yazzy-db-backups"
backup="$HOME/yazzy-db-backups/yazzy-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T db pg_dump -U postgres -d yazzy --format=custom > "$backup"
```

Check the command’s exit status and archive list before accepting it as a backup. A backup on the VM alone shares its failure risk. Schedule backups based on how much new trip history you are willing to lose and periodically test restore to a fresh database. Use health checks, disk space and free-tier usage alerts so you can react before service degrades. On one OCI host you control updates, backups and recovery. Railway currently handles more of that maintenance for you. Keeping Railway is a sound choice if Oracle fails the performance comparison or the added reliability work outweighs the bill.
