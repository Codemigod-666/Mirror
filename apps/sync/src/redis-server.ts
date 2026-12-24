// A local Redis for development and tests, without Docker (task 22).
//   npm run redis          starts one on REDIS_PORT (or the port in REDIS_URL, else 6379) until Ctrl+C
// It uses REDIS_SERVER_BIN, else `redis-server` on the PATH (Linux: apt install redis-server, macOS: brew install redis).
// On Windows, where Redis has no official build, it downloads Microsoft's old Windows port (Redis 3.0.503,
// enough for pub/sub) from nuget.org once into .redis/, and checks its SHA-256 first.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const cacheDir = join(root, '.redis');
const windowsBin = join(cacheDir, 'tools', 'redis-server.exe');
const NUGET_URL = 'https://www.nuget.org/api/v2/package/redis-64/3.0.503';
const NUGET_SHA256 = '0a8b9a4966ac1486089ff9706f4d3ad92f7e841fbb96f213fe7b45c5db066233';

function onPath(name: string): string | null {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
  const first = r.status === 0 ? r.stdout.split(/\r?\n/)[0]?.trim() : '';
  return first ? first : null;
}

async function downloadWindowsBin(): Promise<string> {
  const res = await fetch(NUGET_URL);
  if (!res.ok) throw new Error(`could not download Redis for Windows: HTTP ${res.status}`);
  const zip = Buffer.from(await res.arrayBuffer());
  const sha = createHash('sha256').update(zip).digest('hex');
  if (sha !== NUGET_SHA256) throw new Error(`the Redis download has an unexpected SHA-256 (${sha})`);
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, 'redis-64.zip');
  writeFileSync(file, zip);
  // tar.exe ships with Windows 10 and later, and reads zip files
  const r = spawnSync('tar', ['-xf', file, '-C', cacheDir, 'tools/redis-server.exe'], { stdio: 'inherit' });
  rmSync(file, { force: true });
  if (r.status !== 0 || !existsSync(windowsBin)) throw new Error('could not unpack Redis for Windows');
  return windowsBin;
}

// the redis-server binary, or null when there is none and `download` is off
export async function findRedisServer(download = false): Promise<string | null> {
  if (process.env.REDIS_SERVER_BIN) return process.env.REDIS_SERVER_BIN;
  const found = onPath('redis-server');
  if (found) return found;
  if (process.platform !== 'win32') return null;
  if (existsSync(windowsBin)) return windowsBin;
  return download ? downloadWindowsBin() : null;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

function answersPing(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(500, () => done(false));
    s.once('error', () => done(false));
    s.once('connect', () => s.write('PING\r\n'));
    s.once('data', (d) => done(d.toString().startsWith('+PONG')));
  });
}

export interface LocalRedis {
  port: number;
  url: string;
  process: ChildProcess;
  // ends the process at once, like a crash; nothing is saved (Redis keeps nothing we need)
  kill(): Promise<void>;
}

export async function startRedis(bin: string, port: number): Promise<LocalRedis> {
  // nothing is written to disk: Redis only carries messages here
  const args = ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'];
  const child = spawn(bin, args, { stdio: 'ignore', cwd: dirname(bin) });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const end = Date.now() + 10_000;
  while (!(await answersPing(port))) {
    if (child.exitCode !== null || Date.now() > end) {
      child.kill('SIGKILL');
      throw new Error(`redis-server did not start on port ${port}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    port,
    url: `redis://127.0.0.1:${port}`,
    process: child,
    async kill() {
      if (child.exitCode === null) child.kill('SIGKILL');
      await exited;
    },
  };
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('src/redis-server.ts')) {
  const port = Number(process.env.REDIS_PORT ?? (process.env.REDIS_URL ? new URL(process.env.REDIS_URL).port : '') ?? 6379) || 6379;
  const bin = await findRedisServer(true);
  if (!bin) {
    console.error('No redis-server found. Install it (Linux: apt install redis-server, macOS: brew install redis) or set REDIS_SERVER_BIN.');
    process.exit(1);
  }
  const r = await startRedis(bin, port);
  console.log(`Redis ready: redis://127.0.0.1:${port} (Ctrl+C to stop)`);
  const stop = async () => {
    await r.kill();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
