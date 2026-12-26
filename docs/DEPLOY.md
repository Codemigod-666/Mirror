# Running the live setup

The same files run on the laptop and on the server. Owned by the integration machine.

1. Copy `.env.prod.example` to `.env.prod` and fill in the three secrets (`openssl rand -hex 32` for each).
2. Set `SITE_ADDRESS`: `localhost` on the laptop, the real host name on the server.
3. Start or update:
   `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build --wait`
4. Check `https://<SITE_ADDRESS>/api/health`. On the laptop the browser warns about the local certificate, which is expected.
5. Run the release check from a development checkout: `npm run check:live -- https://<SITE_ADDRESS>` (add `--insecure` on the laptop for the local certificate). It needs `EVAL_MODE=1` on the site and must end with `PASS`. Each run leaves a new test board with four test users and about 280 objects in the site's database.

Keep `POSTGRES_PASSWORD` the same after the first start, because the database remembers it.
`down` keeps the data. **`down -v` deletes it. Never use `-v` on the server.**

## On the server
Log in as root with the SSH key, then:

```
git clone https://github.com/Codemigod-666/Mirror.git /opt/mirro && cd /opt/mirro
bash deploy/server-setup.sh <host-name>   # once: Docker, firewall, spare memory, secrets, daily backup
bash deploy/update.sh                     # first start, and every update after that
```

`update.sh` saves the database, takes the newest `main`, rebuilds, and checks both health addresses. Put `TLDRAW_LICENSE_KEY` in `.env.prod` before running it.

## Backups
`deploy/backup.sh` runs every day at 02:30 IST and before every update. It keeps the newest 7 in `/var/backups/mirro`. To restore, stop everything except Postgres first:

```
C="docker compose -f docker-compose.prod.yml --env-file .env.prod"
$C stop caddy api sync ai-worker
$C exec -T postgres pg_restore -U mirro -d mirro --clean --if-exists --single-transaction < <file>
$C up -d --wait
```

## Tested on the laptop, 24 Dec
- A backup restored into an empty database has the same users, boards, edits, snapshots and comments.
- The API and the database each come back by themselves after a crash, with the data kept.
- Data is kept when all containers are removed and created again.
- The database cannot be reached from outside.

## Tested on the live server, 27 Dec
- `server-setup.sh` and `update.sh` on a fresh Ubuntu 24.04 with 1 CPU and 2 GB, a public certificate, and `check:live` from outside.

## Adding a service
A Node service in `apps/<name>` uses the shared `Dockerfile` with `APP=<name>` and must start with `src/server.ts`. In the pull request, list its port, settings and a health address.
