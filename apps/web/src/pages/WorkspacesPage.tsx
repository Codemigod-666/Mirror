import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ROLES, type BoardItem, type Member, type Role, type SharedBoard, type Workspace } from '../api';
import { useAuth } from '../auth';
import { useAction, useLoad } from '../hooks';
import { Shell } from './Shell';
import { ShareDialog } from './ShareDialog';
import { loadCanvas } from '../canvas/speed/preload';

export function WorkspacesPage() {
  const { workspaceId } = useParams();
  const navigate = useNavigate();
  const list = useLoad(() => api<{ workspaces: Workspace[] }>('GET', '/api/workspaces'), []);
  const create = useAction();
  const [name, setName] = useState('');
  // the next page is usually a board: load the canvas code while the user is choosing one
  useEffect(() => loadCanvas.whenIdle(), []);

  const workspaces = list.data?.workspaces ?? [];
  const current = workspaces.find((w) => w.id === workspaceId) ?? (workspaceId ? undefined : workspaces[0]);

  const createWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    const r = await create.run(() => api<{ workspace: Workspace }>('POST', '/api/workspaces', { name }));
    if (r) {
      setName('');
      list.reload();
      navigate(`/w/${r.workspace.id}`);
    }
  };

  return (
    <Shell>
      <div className="layout">
        <nav className="sidebar stack" aria-label="Workspaces">
          <h2>Workspaces</h2>
          {list.loading && <p className="muted">Loading…</p>}
          {list.error && <p role="alert" className="error">{list.error} <button onClick={list.reload}>Retry</button></p>}
          <ul className="plain">
            {workspaces.map((w) => (
              <li key={w.id}>
                <Link to={`/w/${w.id}`} className={`navlink ${current?.id === w.id ? 'active' : ''}`}>{w.name}</Link>
              </li>
            ))}
          </ul>
          <form onSubmit={createWorkspace} className="stack">
            <label>New workspace<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} placeholder="e.g. Design team" /></label>
            <button className="primary" disabled={create.busy}>Create workspace</button>
            {create.error && <p role="alert" className="error">{create.error}</p>}
          </form>
          <SharedBoards />
        </nav>
        <main className="page">
          {!list.loading && !list.error && workspaces.length === 0 && (
            <div className="card empty"><h2>Welcome to Mirro</h2><p className="muted">Create your first workspace on the left to start adding boards.</p></div>
          )}
          {workspaceId && !list.loading && !current && !list.error && (
            <div className="card empty"><p>This workspace does not exist or you are not a member.</p><Link to="/">Go to my workspaces</Link></div>
          )}
          {current && <WorkspaceView key={current.id} workspace={current} />}
        </main>
      </div>
    </Shell>
  );
}

// boards the user reached through a share link, without being a workspace member
function SharedBoards() {
  const shared = useLoad(() => api<{ boards: SharedBoard[] }>('GET', '/api/boards/shared'), []);
  return (
    <section className="stack" aria-labelledby="shared-heading">
      <h2 id="shared-heading">Shared with me</h2>
      {shared.loading && <p className="muted">Loading…</p>}
      {shared.error && <p role="alert" className="error">{shared.error} <button onClick={shared.reload}>Retry</button></p>}
      {shared.data && shared.data.boards.length === 0 && <p className="muted">Boards you open from a share link appear here.</p>}
      <ul className="plain">
        {shared.data?.boards.map((b) => (
          <li key={b.id}>
            <Link to={`/b/${b.id}`} className="navlink">{b.title}</Link>
            <span className="muted"> {b.workspaceName} · {b.role}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WorkspaceView({ workspace }: { workspace: Workspace }) {
  const canCreate = workspace.role === 'owner' || workspace.role === 'editor';
  return (
    <div className="stack">
      <div className="row"><h1 className="grow">{workspace.name}</h1><span className="badge">{workspace.role}</span></div>
      <Boards workspace={workspace} canCreate={canCreate} />
      <Members workspace={workspace} />
    </div>
  );
}

function Boards({ workspace, canCreate }: { workspace: Workspace; canCreate: boolean }) {
  const boards = useLoad(() => api<{ boards: BoardItem[] }>('GET', `/api/workspaces/${workspace.id}/boards`), [workspace.id]);
  const create = useAction();
  const [title, setTitle] = useState('');
  const [sharing, setSharing] = useState<string | null>(null);
  const navigate = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await create.run(() => api<{ board: BoardItem }>('POST', `/api/workspaces/${workspace.id}/boards`, { title }));
    if (r) {
      setTitle('');
      navigate(`/b/${r.board.id}`);
    }
  };

  return (
    <section className="card stack">
      <h2>Boards</h2>
      {boards.loading && <p className="muted">Loading boards…</p>}
      {boards.error && <p role="alert" className="error">{boards.error} <button onClick={boards.reload}>Retry</button></p>}
      {boards.data && boards.data.boards.length === 0 && (
        <p className="muted">{canCreate ? 'No boards yet. Create the first one below.' : 'No boards yet.'}</p>
      )}
      <ul className="plain grid">
        {boards.data?.boards.map((b) => (
          <li key={b.id} className="card board-card">
            <Link to={`/b/${b.id}`} className="board-title">{b.title}</Link>
            <div className="row">
              <span className="badge">{b.role}</span>
              <span className="grow" />
              {b.role === 'owner' && <button onClick={() => setSharing(b.id)}>Share</button>}
            </div>
          </li>
        ))}
      </ul>
      {canCreate && (
        <form onSubmit={submit} className="row wrap">
          <label className="grow">New board<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={100} placeholder="e.g. Sprint retro" /></label>
          <button className="primary" disabled={create.busy}>Create board</button>
        </form>
      )}
      {create.error && <p role="alert" className="error">{create.error}</p>}
      {sharing && <ShareDialog boardId={sharing} onClose={() => setSharing(null)} />}
    </section>
  );
}

function Members({ workspace }: { workspace: Workspace }) {
  const { user } = useAuth();
  const isOwner = workspace.role === 'owner';
  const members = useLoad(() => api<{ members: Member[] }>('GET', `/api/workspaces/${workspace.id}/members`), [workspace.id]);
  const action = useAction();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('editor');
  const base = `/api/workspaces/${workspace.id}/members`;

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    const r = await action.run(() => api('POST', base, { email, role }));
    if (r) {
      setEmail('');
      members.reload();
    }
  };
  const change = async (m: Member, next: Role) => {
    await action.run(() => api('PATCH', `${base}/${m.userId}`, { role: next }));
    members.reload();
  };
  const remove = async (m: Member) => {
    if (!confirm(`Remove ${m.name} from this workspace?`)) return;
    await action.run(() => api('DELETE', `${base}/${m.userId}`));
    members.reload();
  };

  return (
    <section className="card stack">
      <h2>Members</h2>
      {members.loading && <p className="muted">Loading members…</p>}
      {members.error && <p role="alert" className="error">{members.error} <button onClick={members.reload}>Retry</button></p>}
      <ul className="plain">
        {members.data?.members.map((m) => (
          <li key={m.userId} className="row wrap member">
            <span className="grow"><strong>{m.name}</strong> <span className="muted">{m.email}{m.userId === user?.id ? ' (you)' : ''}</span></span>
            {isOwner ? (
              <>
                <select aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => change(m, e.target.value as Role)} disabled={action.busy}>
                  {ROLES.map((r) => <option key={r}>{r}</option>)}
                </select>
                <button onClick={() => remove(m)} disabled={action.busy}>Remove</button>
              </>
            ) : <span className="badge">{m.role}</span>}
          </li>
        ))}
      </ul>
      {isOwner && (
        <form onSubmit={invite} className="row wrap">
          <label className="grow">Invite by email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="They must already have an account" /></label>
          <label>Role<select value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
          <button className="primary" disabled={action.busy}>Invite</button>
        </form>
      )}
      {action.error && <p role="alert" className="error">{action.error}</p>}
    </section>
  );
}
