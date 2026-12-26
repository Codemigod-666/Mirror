import { z } from 'zod';
import type { AiTask } from './provider.js';

// Every reply is checked here before it can touch the board. A reply that fails is treated like a failed call.
export class BadReply extends Error {}

const label = z.string().trim().min(1).max(80);

const clusterReply = z.object({
  groups: z.array(z.object({ label, noteIds: z.array(z.string()).min(1) })).min(1).max(12),
});
const diagramReply = z.object({
  nodes: z
    .array(z.object({ id: z.string().min(1).max(60), label, shape: z.enum(['rect', 'ellipse']).default('rect') }))
    .min(1)
    .max(30),
  edges: z.array(z.object({ from: z.string(), to: z.string(), label: z.string().trim().max(80).optional() })).max(60),
});
const summaryReply = z.object({
  summary: z.string().trim().min(1).max(2000),
  actions: z.array(z.string().trim().min(1).max(200)).max(15),
});

const critiqueReply = z.object({
  comments: z.array(z.object({ id: z.string(), comment: z.string().trim().min(1).max(600) })).min(1).max(10),
});

export type CritiqueReply = z.infer<typeof critiqueReply>;
export type ClusterReply = z.infer<typeof clusterReply>;
export type DiagramReply = z.infer<typeof diagramReply>;
export type SummaryReply = z.infer<typeof summaryReply>;
export type CheckedReply =
  | { kind: 'cluster'; reply: ClusterReply }
  | { kind: 'diagram'; reply: DiagramReply }
  | { kind: 'summary'; reply: SummaryReply }
  | { kind: 'critique'; reply: CritiqueReply };

function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (!r.success) throw new BadReply('the reply does not have the expected shape');
  return r.data;
}

export function checkReply(task: AiTask, raw: unknown): CheckedReply {
  if (task.kind === 'cluster') {
    const reply = parse(clusterReply, raw);
    const asked = new Set(task.notes.map((n) => n.id));
    const used = new Set<string>();
    for (const g of reply.groups) {
      for (const id of g.noteIds) {
        if (!asked.has(id)) throw new BadReply('the reply names a note that was not selected');
        if (used.has(id)) throw new BadReply('the reply puts a note in two groups');
        used.add(id);
      }
    }
    return { kind: 'cluster', reply };
  }
  if (task.kind === 'diagram') {
    const reply = parse(diagramReply, raw);
    const ids = new Set<string>();
    for (const n of reply.nodes) {
      if (ids.has(n.id)) throw new BadReply('the reply has two shapes with the same id');
      ids.add(n.id);
    }
    for (const e of reply.edges) {
      if (!ids.has(e.from) || !ids.has(e.to)) throw new BadReply('the reply connects a shape that does not exist');
      if (e.from === e.to) throw new BadReply('the reply connects a shape to itself');
    }
    return { kind: 'diagram', reply };
  }
  if (task.kind === 'critique') {
    const reply = parse(critiqueReply, raw);
    const known = new Set(task.items.map((i) => i.id));
    if (reply.comments.some((c) => !known.has(c.id))) throw new BadReply('the reply comments on a shape that does not exist');
    return { kind: 'critique', reply };
  }
  return { kind: 'summary', reply: parse(summaryReply, raw) };
}
