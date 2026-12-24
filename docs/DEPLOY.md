# Running the live setup

The same files run on the laptop and on the server. Owned by the integration machine.

1. Copy `.env.prod.example` to `.env.prod` and fill in both secrets (`openssl rand -hex 32` for each).
2. Set `SITE_ADDRESS`: `localhost` on the laptop, the real host name on the server.
3. Start or update:
   `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build --wait`
4. Check `https://<SITE_ADDRESS>/api/health`. On the laptop the browser warns about the local certificate, which is expected.
5. Run the release check from a development checkout: `npm run check:live -- https://<SITE_ADDRESS>` (add `--insecure` on the laptop for the local certificate). It needs `EVAL_MODE=1` on the site and must end with `PASS`. Each run leaves a new test board with four test users and about 280 objects in the site's database.

Keep `POSTGRES_PASSWORD` the same after the first start, because the database remembers it.
`down` keeps the data. **`down -v` deletes it. Never use `-v` on the server.**

## Tested on the laptop, 24 Dec
- The API and the database each come back by themselves after a crash, with the data kept.
- Data is kept when all containers are removed and created again.
- The database cannot be reached from outside.

## Not tested yet
- A real server, a public certificate and a full machine reboot.

## Adding a service
A Node service in `apps/<name>` uses the shared `Dockerfile` with `APP=<name>` and must start with `src/server.ts`. In the pull request, list its port, settings and a health address.
