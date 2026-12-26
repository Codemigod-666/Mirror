// One interface for every AI provider. The real ones are in real-providers.ts; tests and everyday
// development use the mock, so the free daily limit is kept for real use (spec H5a).
//
// Board text is passed as data in the task, never joined into the instructions. A real provider must keep it
// that way (for example inside a JSON field of the request), so a sticky note cannot give the AI orders.

import { BackupProvider } from './backup.js';
import { config } from './config.js';
import { GeminiProvider, GroqProvider } from './real-providers.js';

export interface Note {
  id: string;
  text: string;
}

// a shape of the design under a short id, which costs fewer tokens and is easier to repeat without a mistake
export interface DesignItem {
  id: string;
  type: string;
  text: string;
}

export type AiTask =
  | { kind: 'cluster'; notes: Note[] }
  | { kind: 'diagram'; prompt: string }
  | { kind: 'summary'; items: { type: string; text: string }[] }
  | { kind: 'critique'; items: DesignItem[]; links: { from: string; to: string; text: string }[] };

export interface AiProvider {
  readonly name: string;
  // Returns the provider's reply as plain JSON. It is checked by reply.ts before anything touches the board.
  run(task: AiTask, signal: AbortSignal): Promise<unknown>;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

// Predictable answers, so tests can check exact results.
export class MockProvider implements AiProvider {
  readonly name = 'mock';

  async run(task: AiTask): Promise<unknown> {
    if (task.kind === 'cluster') {
      // theme = the first word of the note
      const groups = new Map<string, string[]>();
      for (const n of task.notes) {
        const word = /[\p{L}\p{N}]{3,}/u.exec(n.text)?.[0];
        const label = word ? capital(word) : 'Other';
        groups.set(label, [...(groups.get(label) ?? []), n.id]);
      }
      return { groups: [...groups].map(([label, noteIds]) => ({ label, noteIds })) };
    }
    if (task.kind === 'diagram') {
      // "A -> B -> C, B -> D" draws exactly that; any other sentence gives a small fixed architecture
      const nodes = new Map<string, { id: string; label: string; shape: 'rect' | 'ellipse' }>();
      const edges: { from: string; to: string }[] = [];
      const node = (label: string) => {
        if (!nodes.has(label)) {
          nodes.set(label, { id: `n${nodes.size + 1}`, label, shape: /data|store|cache|db\b/i.test(label) ? 'ellipse' : 'rect' });
        }
        return nodes.get(label)!.id;
      };
      if (task.prompt.includes('->')) {
        for (const chain of task.prompt.split(/[,;\n]/)) {
          const parts = chain.split('->').map((p) => p.trim()).filter(Boolean);
          parts.forEach((p, i) => {
            const id = node(p);
            if (i > 0) edges.push({ from: node(parts[i - 1]), to: id });
          });
        }
      } else {
        const chain = ['Client', 'API server', 'Database'];
        chain.forEach((p, i) => {
          const id = node(p);
          if (i > 0) edges.push({ from: node(chain[i - 1]), to: id });
        });
      }
      return { nodes: [...nodes.values()], edges };
    }
    if (task.kind === 'critique') {
      const stores = task.items.filter((i) => /data|store|cache|db\b/i.test(i.text));
      return {
        comments: (stores.length ? stores : task.items.slice(0, 1)).slice(0, 5).map((i) => ({
          id: i.id,
          comment: `What happens when "${i.text}" fails? Add a second copy or a backup.`,
        })),
      };
    }
    const actions = task.items
      .map((i) => /^\s*(?:todo|action|next)\b[\s:.-]*(.+)$/i.exec(i.text)?.[1]?.trim())
      .filter((t): t is string => !!t);
    return {
      summary: `The board has ${task.items.length} items. ${actions.length} of them are action items.`,
      actions: actions.length ? actions.slice(0, 10) : ['Review the board together'],
    };
  }
}

// AI_PROVIDER lists the providers in the order they are asked: "mock", "groq" or "groq,gemini".
export function createProvider(names: string, env: Record<string, string | undefined> = process.env): AiProvider {
  const list = names.split(',').map((n) => n.trim()).filter(Boolean).map((name) => {
    if (name === 'mock') return new MockProvider();
    if (name !== 'groq' && name !== 'gemini') throw new Error(`unknown AI provider "${name}"`);
    const key = env[`${name.toUpperCase()}_API_KEY`]?.trim();
    if (!key) throw new Error(`${name.toUpperCase()}_API_KEY is not set`);
    return name === 'groq'
      ? new GroqProvider(key, env.GROQ_MODEL || 'openai/gpt-oss-120b')
      : new GeminiProvider(key, env.GEMINI_MODEL || 'gemini-3.5-flash-lite');
  });
  return list.length === 1 ? list[0]! : new BackupProvider(list, config.eachProviderMs);
}
