// Checks that the AI keys in .env work. It never prints a key or a provider's reply.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const providers = [
  ['GEMINI_API_KEY', 'https://generativelanguage.googleapis.com/v1beta/models', (key) => ({ 'x-goog-api-key': key })],
  ['GROQ_API_KEY', 'https://api.groq.com/openai/v1/models', (key) => ({ authorization: `Bearer ${key}` })],
];

const results = await Promise.all(providers.map(async ([name, url, headers]) => {
  const key = process.env[name]?.trim();
  if (!key) return [name, false, 'missing in .env'];
  try {
    const res = await fetch(url, { headers: headers(key), signal: AbortSignal.timeout(15_000) });
    return [name, res.ok, `status ${res.status}`];
  } catch {
    return [name, false, 'could not connect, or the key has an invalid character'];
  }
}));

for (const [name, ok, detail] of results) console.log(`${ok ? 'OK    ' : 'FAILED'} ${name} (${detail})`);
process.exitCode = results.every(([, ok]) => ok) ? 0 : 1;
