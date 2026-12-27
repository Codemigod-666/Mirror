import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { AiTask } from './provider.js';
import { GeminiProvider, GroqProvider } from './real-providers.js';
import { checkReply } from './reply.js';

// a stand-in for the AI service: keeps what it was sent and answers with `answer`
async function service(answer: (data: any) => unknown) {
  const seen: any[] = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const j = JSON.parse(body);
    const data = JSON.parse(j.messages ? j.messages[1].content : j.contents[0].parts[0].text);
    seen.push(data);
    const text = JSON.stringify(answer(data));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(j.messages ? { choices: [{ message: { content: text } }] } : { candidates: [{ content: { parts: [{ text }] } }] }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { seen, providers: [new GroqProvider('k', 'openai/gpt-oss-120b', url), new GeminiProvider('k', 'gemini', url)], close: () => server.close() };
}
const soon = () => AbortSignal.timeout(5000);

test('the AI groups notes by short names, and the board gets the real ids', async () => {
  const notes = ['a', 'b', 'c'].map((text) => ({ id: randomUUID(), text }));
  const s = await service((d) => ({ groups: [{ label: 'One', noteIds: [d.notes[2].id, d.notes[0].id] }, { label: 'Two', noteIds: [d.notes[1].id] }] }));
  const task: AiTask = { kind: 'cluster', notes };
  for (const p of s.providers) {
    const { reply } = checkReply(task, await p.run(task, soon())) as any;
    assert.deepEqual(reply.groups.map((g: any) => g.noteIds), [[notes[2]!.id, notes[0]!.id], [notes[1]!.id]]);
  }
  assert.deepEqual(s.seen.map((d) => d.notes.map((n: any) => n.id)), [['n1', 'n2', 'n3'], ['n1', 'n2', 'n3']]);
  assert.deepEqual(notes.map((n) => n.text), ['a', 'b', 'c']);
  s.close();
});

test('a review uses short names for shapes and arrows too', async () => {
  const [a, b] = [randomUUID(), randomUUID()];
  const s = await service((d) => ({ comments: [{ id: d.links[0].to, comment: 'One database is a single point of failure. Add a replica.' }] }));
  const task: AiTask = { kind: 'critique', items: [{ id: a, type: 'rect', text: 'API' }, { id: b, type: 'ellipse', text: 'DB' }], links: [{ from: a, to: b, text: '' }] };
  for (const p of s.providers) assert.equal((checkReply(task, await p.run(task, soon())) as any).reply.comments[0].id, b);
  assert.deepEqual(s.seen[0].links, [{ from: 'n1', to: 'n2', text: '' }]);
  s.close();
});

test('a name the AI made up is still refused, and odd answers do not crash', async () => {
  const task: AiTask = { kind: 'cluster', notes: ['a', 'b'].map((text) => ({ id: randomUUID(), text })) };
  for (const answer of [{ groups: [{ label: 'x', noteIds: ['n1', 'n9'] }] }, { groups: 'no' }, { groups: [null] }, null]) {
    const s = await service(() => answer);
    for (const p of s.providers) { const raw = await p.run(task, soon()); assert.throws(() => checkReply(task, raw)); }
    s.close();
  }
});
