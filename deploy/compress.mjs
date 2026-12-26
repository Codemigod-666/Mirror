// Writes a .br and a .gz file next to every text file of the web build; Caddy sends those (see Caddyfile).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const root = process.argv[2];
for (const name of readdirSync(root, { recursive: true })) {
  if (!/\.(js|css|html|svg)$/.test(name)) continue;
  const file = join(root, name);
  const data = readFileSync(file);
  const br = brotliCompressSync(data);
  writeFileSync(`${file}.br`, br);
  writeFileSync(`${file}.gz`, gzipSync(data, { level: 9 }));
  console.log(`${name}: ${data.length} -> ${br.length}`);
}
