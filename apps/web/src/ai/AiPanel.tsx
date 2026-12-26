import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { SyncedBoard } from '../canvas/board';
import type { CanvasHandle } from '../canvas/handle';
import { useAction } from '../hooks';
import { CloseIcon } from '../icons';
import { ErrorNotice } from '../ui';

type Kind = 'cluster' | 'diagram' | 'summary' | 'critique';
type Job = {
  id: string; kind: Kind; input: { prompt?: string; noteIds?: string[] }; status: 'queued' | 'running' | 'done' | 'failed';
  progress: number; stage: string | null; error: string | null; userId: string; createdAt: string;
  // a critique adds comments instead of objects
  result?: { comments?: number; undone?: boolean } | null;
};
// what the sync server keeps about a finished run, inside the board itself
type Run = { created: Record<string, { type?: string }>; changed: Record<string, unknown>; undone: boolean; undoResult?: { kept: number } };

const NAME: Record<Kind, string> = { cluster: 'Group notes', diagram: 'Diagram', summary: 'Summary', critique: 'Design review' };
const active = (j: Job) => j.status === 'queued' || j.status === 'running';
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

// The AI facilitator. A job runs on the server, so it finishes even when this page is closed; the result
// arrives on the board as one edit that any editor can undo.
export function AiPanel({ boardId, me, board, canvas, selected, onComments, onClose }: {
  boardId: string; me: string; board: SyncedBoard | null; canvas: CanvasHandle | null; selected: string[]; onComments: () => void; onClose: () => void;
}) {
  const base = `/api/boards/${boardId}`;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [prompt, setPrompt] = useState('');
  const [note, setNote] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const action = useAction();

  const load = useCallback(async () => {
    try {
      const r = await api<{ jobs: Job[]; left: number }>('GET', `${base}/ai/jobs`);
      setJobs(r.jobs);
      setLeft(r.left);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [base]);

  const working = jobs.some(active);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), working ? 1000 : 5000);
    return () => clearInterval(t);
  }, [load, working]);

  // results and undos arrive with the board, live for everyone
  useEffect(() => {
    if (!board) return;
    const map = board.doc.getMap<Run>('ai_runs');
    const read = () => {
      setRuns(map.toJSON() as Record<string, Run>);
      void load();
    };
    setRuns(map.toJSON() as Record<string, Run>);
    map.observe(read);
    return () => map.unobserve(read);
  }, [board, load]);

  // the sticky notes on the board, for the "Group notes" button
  useEffect(() => {
    if (!board) return;
    const objects = board.doc.getMap<{ get(k: string): unknown }>('objects');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      timer = undefined;
      const ids: string[] = [];
      objects.forEach((o, id) => o.get('type') === 'sticky' && ids.push(id));
      setNotes(ids);
    };
    const later = () => (timer ??= setTimeout(read, 300));
    read();
    objects.observeDeep(later);
    return () => {
      clearTimeout(timer);
      objects.unobserveDeep(later);
    };
  }, [board]);

  const chosen = useMemo(() => {
    const all = new Set(notes);
    return selected.filter((id) => all.has(id));
  }, [notes, selected]);
  // nothing selected means every note on the board
  const toGroup = chosen.length ? chosen : notes;

  const start = (body: { kind: Kind; prompt?: string; noteIds?: string[] }) =>
    action.run(async () => {
      setNote('');
      const { job } = await api<{ job: Job }>('POST', `${base}/ai/jobs`, body);
      setJobs((list) => [job, ...list.filter((j) => j.id !== job.id)]);
      if (body.kind === 'diagram') setPrompt('');
    });
  const undo = (job: Job) =>
    action.run(async () => {
      if (job.kind === 'critique') {
        const { kept } = await api<{ kept: number }>('POST', `${base}/ai/jobs/${job.id}/undo`);
        setNote(kept ? `Undone. ${kept} ${kept === 1 ? 'comment' : 'comments'} with replies stayed.` : 'The AI comments were removed.');
        return load();
      }
      const r = await api<{ kept: string[] }>('POST', `${base}/ai-runs/${job.id}/undo`);
      setNote(r.kept.length ? `Undone. ${r.kept.length} ${r.kept.length === 1 ? 'object' : 'objects'} that people changed since then stayed.` : 'The AI result was undone.');
    });
  const show = (run: Run) => {
    const created = Object.entries(run.created);
    const id = (created.find(([, o]) => o.type === 'frame') ?? created[0])?.[0];
    if (id) void canvas?.show(id);
  };

  const mine = jobs.some((j) => active(j) && j.userId === me);
  const blocked = action.busy || mine || left === 0;
  const cannotGroup = toGroup.length < 2 || toGroup.length > 200;

  return (
    <aside className="side-panel" aria-label="AI facilitator" data-testid="ai-panel">
      <header>
        <h2 className="grow">AI facilitator</h2>
        <button className="ghost sm" aria-label="Close AI" onClick={onClose}><CloseIcon /></button>
      </header>
      <div className="panel-body">
        <section className="ai-tool">
          <h3>Group sticky notes</h3>
          <p className="small muted" data-testid="ai-notes">
            {toGroup.length > 200 ? 'Select up to 200 sticky notes.'
              : notes.length < 2 ? 'Add at least two sticky notes first.'
              : chosen.length === 1 ? 'Select one more sticky note, or none to use them all.'
              : chosen.length ? `Uses the ${chosen.length} selected notes.`
              : `Uses all ${notes.length} notes. Select some to use only those.`}
          </p>
          <button disabled={blocked || cannotGroup} onClick={() => void start({ kind: 'cluster', noteIds: toGroup })}>Group by theme</button>
        </section>
        <form
          className="ai-tool"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked && prompt.trim().length >= 3) void start({ kind: 'diagram', prompt: prompt.trim() });
          }}
        >
          <h3><label htmlFor="ai-prompt">Draw a diagram</label></h3>
          <textarea id="ai-prompt" rows={3} maxLength={1000} value={prompt} placeholder="For example: how a user logs in to a web app" onChange={(e) => setPrompt(e.target.value)} />
          <button disabled={blocked || prompt.trim().length < 3}>Draw diagram</button>
        </form>
        <section className="ai-tool">
          <h3>Summarise the board</h3>
          <p className="small muted">Adds a short summary and action items to the board.</p>
          <button disabled={blocked} onClick={() => void start({ kind: 'summary' })}>Summarise</button>
        </section>
        <section className="ai-tool">
          <h3>Critique my design</h3>
          <p className="small muted">The AI reviews your diagram and leaves comments on the shapes.</p>
          <button disabled={blocked} onClick={() => void start({ kind: 'critique' })}>Review the design</button>
        </section>
        {left !== null && (
          <p className={`small ${left ? 'muted' : 'error'}`} role="status" data-testid="ai-left">
            {left ? `${left} AI ${left === 1 ? 'run' : 'runs'} left today.` : 'No AI runs left today. You can use the AI again tomorrow.'}
          </p>
        )}
        <p className="small" role="status" data-testid="ai-note">{note}</p>
        {action.error && <ErrorNotice message={action.error} />}
        {loadError && <ErrorNotice message={loadError} onRetry={() => void load()} />}
        {jobs.length > 0 && (
          <section>
            <h3>Recent</h3>
            <ol className="ai-jobs">
              {jobs.map((j) => {
                const run = runs[j.id];
                return (
                  <li key={j.id} data-testid="ai-job" data-status={run?.undone || j.result?.undone ? 'undone' : j.status}>
                    <div className="row">
                      <strong className="grow">{NAME[j.kind]}</strong>
                      <span className="muted small">{j.userId === me ? 'You' : 'Someone else'}, {time(j.createdAt)}</span>
                    </div>
                    {j.input?.prompt && <p className="small ai-prompt-text">{j.input.prompt}</p>}
                    {active(j) && (
                      <>
                        <progress max={100} value={j.progress} aria-label={`${NAME[j.kind]} progress`} />
                        <span className="small muted">{j.status === 'queued' && !j.stage ? 'Waiting to start' : j.stage}…</span>
                      </>
                    )}
                    {j.status === 'failed' && <p className="error small" role="alert">{j.error}</p>}
                    {(run?.undone || j.result?.undone) && <p className="small muted">Undone</p>}
                    {j.kind === 'critique' && j.status === 'done' && !j.result?.undone && (
                      <div className="row">
                        <span className="small grow">{j.result?.comments} {j.result?.comments === 1 ? 'comment' : 'comments'} added</span>
                        <button className="sm" onClick={onComments}>Show</button>
                        <button className="sm" disabled={action.busy} onClick={() => void undo(j)}>Undo</button>
                      </div>
                    )}
                    {run && !run.undone && (
                      <div className="row">
                        <button className="sm" onClick={() => show(run)}>Show</button>
                        <button className="sm" disabled={action.busy} onClick={() => void undo(j)}>Undo</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </div>
    </aside>
  );
}
