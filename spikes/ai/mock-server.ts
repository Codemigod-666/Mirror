// A local stand-in for the Gemini and Groq APIs, so the harness can be tested with no network and no key.
// Replies come from the ai-worker's MockProvider. It also copies the parts of the real APIs the harness relies on:
// the first request to each API gets a 429 with a retry time, Groq-style rate-limit headers, and one case gets a non-JSON reply.
import { createServer, type Server } from 'node:http';
import { MockProvider, type AiTask } from '../../apps/ai-worker/src/provider.ts';

export interface MockServer {
  url: string;
  // what the harness sent, for the self-test to check
  seen: { path: string; auth: string }[];
  close(): Promise<void>;
}

function taskOf(data: any): AiTask {
  if (Array.isArray(data.notes)) return { kind: 'cluster', notes: data.notes };
  if (typeof data.prompt === 'string') return { kind: 'diagram', prompt: data.prompt };
  return { kind: 'summary', items: data.items };
}

export async function startMock(opts: { badPrompt?: string } = {}): Promise<MockServer> {
  const mock = new MockProvider();
  const seen: MockServer['seen'] = [];
  let count = 0;
  const limited = new Set<string>();
  const server: Server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const gemini = req.url?.startsWith('/v1beta/models/') ?? false;
    seen.push({ path: req.url ?? '', auth: String(gemini ? req.headers['x-goog-api-key'] : req.headers.authorization) });
    count++;
    const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(json));
    };
    const groqLimits = {
      'x-ratelimit-limit-requests': '100',
      'x-ratelimit-remaining-requests': String(100 - count),
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '7000',
    };
    // the first request to each API is rate limited, so the harness's wait-and-retry path runs
    if (!limited.has(String(gemini))) {
      limited.add(String(gemini));
      if (gemini) return send(429, { error: { message: 'quota', details: [{ retryDelay: '0s' }, { violations: [{ quotaId: 'mock-rpm' }] }] } });
      return send(429, { error: { message: 'rate limited' } }, { 'retry-after': '0', ...groqLimits });
    }
    const parsed = JSON.parse(body);
    const userText: string = gemini ? parsed.contents[0].parts[0].text : parsed.messages[1].content;
    const data = JSON.parse(userText);
    const task = taskOf(data);
    // MockProvider groups by first word, which gives too many groups for 20 varied notes; use 4 fixed groups
    const answer = task.kind === 'cluster'
      ? { groups: [0, 1, 2, 3].map((g) => ({ label: `Theme ${g + 1}`, noteIds: task.notes.filter((_, i) => i % 4 === g).map((n) => n.id) })) }
      : await mock.run(task);
    const reply = data.prompt && data.prompt === opts.badPrompt ? 'not json at all' : JSON.stringify(answer);
    if (gemini) {
      return send(200, { candidates: [{ content: { parts: [{ text: reply }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } });
    }
    send(200, { choices: [{ message: { content: reply } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }, groqLimits);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise((r) => server.close(() => r())) };
}
