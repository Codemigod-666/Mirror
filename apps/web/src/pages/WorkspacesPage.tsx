import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ROLES, type BoardItem, type Member, type Role, type SharedBoard, type Workspace } from '../api';
import { useAuth } from '../auth';
import { useAction, useLoad } from '../hooks';
import { BoardIcon, FolderIcon, PlusIcon, ShareIcon } from '../icons';
import { Avatar, ErrorNotice, RoleBadge, Skeleton } from '../ui';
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
    if (!name.trim()) return;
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
        <nav className="sidebar" aria-label="Workspaces">
          <div className="side-section">
            <h2 className="side-heading">Workspaces</h2>
            {list.loading && !list.data && <Skeleton label="Loading workspaces…" rows={2} />}
            {list.error && <ErrorNotice message={list.error} onRetry={list.reload} />}
            <ul className="plain">
              {workspaces.map((w) => (
                <li key={w.id}>
                  <Link to={`/w/${w.id}`} className={`navlink ${current?.id === w.id ? 'active' : ''}`} aria-current={current?.id === w.id ? 'page' : undefined}>
                    <FolderIcon />{w.name}
                  </Link>
                </li>
              ))}
            </ul>
            <form onSubmit={createWorkspace} className="stack" style={{ gap: '0.5rem', marginTop: '0.25rem' }}>
              <label>New workspace<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} placeholder="e.g. Design team" /></label>
              <button className="block" disabled={create.busy}><PlusIcon />Create workspace</button>
              {create.error && <p role="alert" className="error small">{create.error}</p>}
            </form>
          </div>
          <SharedBoards />
        </nav>
        <main className="page">
          {list.loading && !list.data && <Skeleton label="Loading…" rows={4} tall />}
          {!list.loading && !list.error && workspaces.length === 0 && (
            <div className="empty-state">
              <h2>Welcome to Mirro</h2>
              <p>Start with a workspace for your team. Every retro, brainstorm and design review you create lives inside it, and you can invite people to it.</p>
              <p className="small">Name it under <strong>New workspace</strong> and press <strong>Create workspace</strong>.</p>
            </div>
          )}
          {workspaceId && !list.loading && !current && !list.error && (
            <div className="empty-state">
              <h2>Workspace not found</h2>
              <p>This workspace does not exist or you are not a member.</p>
              <Link to="/">Go to my workspaces</Link>
            </div>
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
    <section className="side-section" aria-labelledby="shared-heading">
      <h2 id="shared-heading" className="side-heading">Shared with me</h2>
      {shared.loading && !shared.data && <Skeleton label="Loading shared boards…" rows={2} />}
      {shared.error && <ErrorNotice message={shared.error} onRetry={shared.reload} />}
      {shared.data && shared.data.boards.length === 0 && <p className="side-hint">Boards you open from a share link appear here.</p>}
      <ul className="plain">
        {shared.data?.boards.map((b) => (
          <li key={b.id} className="shared-item">
            <Link to={`/b/${b.id}`}>{b.title}</Link>
            <span className="meta">{b.workspaceName} · {b.role}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WorkspaceView({ workspace }: { workspace: Workspace }) {
  const canCreate = workspace.role === 'owner' || workspace.role === 'editor';
  return (
    <>
      <div className="page-head">
        <h1>{workspace.name}</h1>
        <RoleBadge role={workspace.role} />
      </div>
      <Boards workspace={workspace} canCreate={canCreate} />
      <Members workspace={workspace} />
    </>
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

  const count = boards.data?.boards.length;
  return (
    <section className="section" aria-labelledby="boards-heading">
      <div className="section-head">
        <h2 id="boards-heading">Boards</h2>
        {count ? <span className="count">{count}</span> : null}
      </div>
      {boards.loading && !boards.data && <Skeleton label="Loading boards…" rows={3} tall />}
      {boards.error && <ErrorNotice message={boards.error} onRetry={boards.reload} />}
      {boards.data && boards.data.boards.length === 0 && (
        <p className="empty-inline">{canCreate ? 'No boards yet. Create the first one below.' : 'No boards yet.'}</p>
      )}
      {!!count && (
        <ul className="list">
          {boards.data!.boards.map((b) => (
            <li key={b.id} className="list-row board-row">
              <BoardIcon className="board-glyph" />
              <Link to={`/b/${b.id}`} className="board-title grow">{b.title}</Link>
              <RoleBadge role={b.role} />
              {b.role === 'owner' && (
                <button className="ghost sm" onClick={() => setSharing(b.id)} aria-label={`Share ${b.title}`}><ShareIcon />Share</button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canCreate && (
        <form onSubmit={submit} className="panel-form">
          <label>New board<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={100} placeholder="e.g. Sprint retro" /></label>
          <button className="primary" disabled={create.busy}><PlusIcon />Create board</button>
        </form>
      )}
      {create.error && <p role="alert" className="error small">{create.error}</p>}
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

  const count = members.data?.members.length;
  return (
    <section className="section" aria-labelledby="members-heading">
      <div className="section-head">
        <h2 id="members-heading">Members</h2>
        {count ? <span className="count">{count}</span> : null}
      </div>
      {members.loading && !members.data && <Skeleton label="Loading members…" rows={2} tall />}
      {members.error && <ErrorNotice message={members.error} onRetry={members.reload} />}
      {!!count && (
        <ul className="list">
          {members.data!.members.map((m) => (
            <li key={m.userId} className="list-row member-row">
              <Avatar name={m.name} id={m.userId} />
              <span className="member-name">
                <strong>{m.name}</strong>
                <span className="meta">{m.email}{m.userId === user?.id ? ' (you)' : ''}</span>
              </span>
              {isOwner ? (
                <span className="member-controls">
                  <select aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => change(m, e.target.value as Role)} disabled={action.busy}>
                    {ROLES.map((r) => <option key={r}>{r}</option>)}
                  </select>
                  <button className="ghost danger" onClick={() => remove(m)} disabled={action.busy}>Remove</button>
                </span>
              ) : <RoleBadge role={m.role} />}
            </li>
          ))}
        </ul>
      )}
      {isOwner && (
        <form onSubmit={invite} className="panel-form">
          <label>Invite by email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="name@company.com" aria-describedby="invite-hint" /></label>
          <label style={{ flex: '0 0 auto' }}>Role<select value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
          <button className="primary" disabled={action.busy}>Invite</button>
          <p id="invite-hint" className="muted small" style={{ flexBasis: '100%' }}>They need a Mirro account first.</p>
        </form>
      )}
      {action.error && <p role="alert" className="error small">{action.error}</p>}
    </section>
  );
}
