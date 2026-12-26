import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BackupProvider, OutOfLimit } from './backup.js';
import { MockProvider, createProvider, type AiProvider } from './provider.js';

const task = { kind: 'diagram', prompt: 'A -> B' } as const;
const none = new AbortController().signal;
const fake = (name: string, run: AiProvider['run']): AiProvider => ({ name, run });

test('the backup answers when the main provider fails, is too slow or gives an unusable reply', async () => {
  const good = await new MockProvider().run(task);
  const mains = [
    fake('down', async () => { throw new Error('HTTP 429'); }),
    fake('slow', () => new Promise(() => {})),
    fake('odd', async () => ({ nodes: [], edges: [] })),
  ];
  for (const main of mains) assert.deepEqual(await new BackupProvider([main, new MockProvider()], 50).run(task, none), good, main.name);
});

test('the backup is not asked when the main provider answers, and the last error is reported when both fail', async () => {
  let asked = 0;
  const backup = fake('backup', async () => { asked++; throw new Error('backup is down'); });
  await new BackupProvider([new MockProvider(), backup], 1000).run(task, none);
  assert.equal(asked, 0);
  await assert.rejects(new BackupProvider([fake('down', async () => { throw new Error('main is down'); }), backup], 1000).run(task, none), /backup is down/);
});

test('when every provider is out of its limit, that is what is reported', async () => {
  const limited = (name: string) => fake(name, async () => { throw Object.assign(new Error('HTTP 429'), { status: 429 }); });
  await assert.rejects(new BackupProvider([limited('a'), limited('b')], 1000).run(task, none), OutOfLimit);
  const down = fake('down', async () => { throw new Error('down'); });
  await assert.rejects(new BackupProvider([limited('a'), down], 1000).run(task, none), (e) => !(e instanceof OutOfLimit));
});

test('real providers need their key, and unknown names are refused', () => {
  assert.throws(() => createProvider('groq', {}), /GROQ_API_KEY/);
  assert.throws(() => createProvider('groq,gemini', { GROQ_API_KEY: 'x' }), /GEMINI_API_KEY/);
  assert.throws(() => createProvider('nobody', {}), /unknown AI provider/);
  assert.match(createProvider('groq,gemini', { GROQ_API_KEY: 'x', GEMINI_API_KEY: 'y' }).name, /^groq:.*, then gemini:/);
});
