import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildServer } from './server.js';
import { config } from './config.js';
import { pool } from './db.js';
import { COMMENTS_CHANNEL } from './routes/comments.js';

process.env.NODE_ENV = 'test';
const app = buildServer();

const uniq = () => randomBytes(5).toString('hex');
type Json = any;

async function call(method: string, url: string, token?: string, payload?: unknown) {
    const res = await app.inject({
        method: method as any,
        url,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        payload: payload as any,
    });
    const body: Json = res.body ? safeJson(res.body) : null;
    return { status: res.statusCode, body };
}
const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return s; } };

async function newUser(label = 'u') {
    const email = `${label}-${uniq()}@test.invalid`;
    const r = await call('POST', '/api/auth/register', undefined, { email, name: label, password: 'password123' });
    assert.equal(r.status, 201);
    return { email, token: r.body.token as string, id: r.body.user.id as string };
}

async function session() {
    const r = await call('POST', '/api/eval/session');
    assert.equal(r.status, 200);
    return r.body as { board_id: string; owner_token: string; editor_token: string; commenter_token: string; viewer_token: string };
}

before(async () => { await app.ready(); config.evalMode = true; });
after(async () => { await app.close(); await pool.end(); });

describe('auth', () => {
    test('register, duplicate, login, me', async () => {
        const email = `a-${uniq()}@test.invalid`;
        const reg = await call('POST', '/api/auth/register', undefined, { email, name: 'A', password: 'password123' });
        assert.equal(reg.status, 201);
        assert.ok(reg.body.token);
        assert.equal((await call('POST', '/api/auth/register', undefined, { email, name: 'A', password: 'password123' })).status, 409);
        assert.equal((await call('POST', '/api/auth/register', undefined, { email: 'nope', name: 'A', password: 'x' })).status, 400);

        const login = await call('POST', '/api/auth/login', undefined, { email, password: 'password123' });
        assert.equal(login.status, 200);
        assert.equal((await call('POST', '/api/auth/login', undefined, { email, password: 'wrong-password' })).status, 401);

        const me = await call('GET', '/api/me', login.body.token);
        assert.equal(me.body.user.email, email);
    });

    test('missing or bad token is 401', async () => {
        assert.equal((await call('GET', '/api/me')).status, 401);
        assert.equal((await call('GET', '/api/me', 'not.a.jwt')).status, 401);
    });
});

describe('board roles', () => {
    test('read: every role allowed, a stranger gets 404', async () => {
        const s = await session();
        for (const t of [s.owner_token, s.editor_token, s.commenter_token, s.viewer_token]) {
            assert.equal((await call('GET', `/api/boards/${s.board_id}`, t)).status, 200);
        }
        const stranger = await newUser('stranger');
        assert.equal((await call('GET', `/api/boards/${s.board_id}`, stranger.token)).status, 404);
        assert.equal((await call('GET', `/api/boards/${s.board_id}`)).status, 401);
    });

    test('rename: owner and editor allowed, commenter and viewer refused', async () => {
        const s = await session();
        const rename = (t: string) => call('PATCH', `/api/boards/${s.board_id}`, t, { title: 'New title' });
        assert.equal((await rename(s.owner_token)).status, 200);
        assert.equal((await rename(s.editor_token)).status, 200);
        assert.equal((await rename(s.commenter_token)).status, 403);
        assert.equal((await rename(s.viewer_token)).status, 403);
        const after = await call('GET', `/api/boards/${s.board_id}`, s.viewer_token);
        assert.equal(after.body.board.title, 'New title');
        assert.equal(after.body.board.role, 'viewer');
    });
});

describe('workspaces and boards', () => {
    test('create workspace and board, list boards with roles', async () => {
        const owner = await newUser('owner');
        const ws = await call('POST', '/api/workspaces', owner.token, { name: 'Team' });
        assert.equal(ws.status, 201);
        const wsId = ws.body.workspace.id;
        assert.equal((await call('GET', '/api/workspaces', owner.token)).body.workspaces.length, 1);

        const b = await call('POST', `/api/workspaces/${wsId}/boards`, owner.token, { title: 'Retro' });
        assert.equal(b.status, 201);

        const list = await call('GET', `/api/workspaces/${wsId}/boards`, owner.token);
        assert.deepEqual(list.body.boards.map((x: Json) => [x.title, x.role]), [['Retro', 'owner']]);

        const viewer = await newUser('viewer');
        assert.equal((await call('GET', `/api/workspaces/${wsId}/boards`, viewer.token)).status, 404);
        await call('POST', `/api/workspaces/${wsId}/members`, owner.token, { email: viewer.email, role: 'viewer' });
        assert.equal((await call('GET', `/api/workspaces/${wsId}/boards`, viewer.token)).body.boards[0].role, 'viewer');
        assert.equal((await call('POST', `/api/workspaces/${wsId}/boards`, viewer.token, { title: 'X' })).status, 403);
    });
});

describe('share links', () => {
    test('only the owner can create; join raises a role and never lowers one', async () => {
        const s = await session();
        const create = (t: string, role: string, extra = {}) =>
            call('POST', `/api/boards/${s.board_id}/share`, t, { role, ...extra });

        assert.equal((await create(s.editor_token, 'viewer')).status, 403);
        assert.equal((await create(s.commenter_token, 'viewer')).status, 403);
        assert.equal((await create(s.viewer_token, 'viewer')).status, 403);
        assert.equal((await create(s.owner_token, 'owner')).status, 400);

        const editorLink = (await create(s.owner_token, 'editor')).body.token;
        const viewerLink = (await create(s.owner_token, 'viewer')).body.token;

        const guest = await newUser('guest');
        const first = await call('POST', `/api/share/${viewerLink}/join`, guest.token);
        assert.deepEqual([first.body.role, first.body.changed], ['viewer', true]);
        assert.equal((await call('GET', `/api/boards/${s.board_id}`, guest.token)).status, 200);
        assert.equal((await call('PATCH', `/api/boards/${s.board_id}`, guest.token, { title: 'x' })).status, 403);

        const up = await call('POST', `/api/share/${editorLink}/join`, guest.token);
        assert.deepEqual([up.body.role, up.body.changed], ['editor', true]);
        assert.equal((await call('PATCH', `/api/boards/${s.board_id}`, guest.token, { title: 'x' })).status, 200);

        const down = await call('POST', `/api/share/${viewerLink}/join`, guest.token);
        assert.deepEqual([down.body.role, down.body.changed], ['editor', false]);

        const ownerJoin = await call('POST', `/api/share/${viewerLink}/join`, s.owner_token);
        assert.deepEqual([ownerJoin.body.role, ownerJoin.body.changed], ['owner', false]);
    });

    test('opening an editor link and a viewer link at the same time never ends as viewer', async () => {
        const s = await session();
        const mk = async (role: string) =>
            (await call('POST', `/api/boards/${s.board_id}/share`, s.owner_token, { role })).body.token;
        const editorLink = await mk('editor');
        const viewerLink = await mk('viewer');

        const guests = await Promise.all(Array.from({ length: 40 }, () => newUser('race')));
        const results = await Promise.all(guests.map(async (g) => {
            const [a, b] = await Promise.all([
                call('POST', `/api/share/${viewerLink}/join`, g.token),
                call('POST', `/api/share/${editorLink}/join`, g.token),
            ]);
            const stored = await pool.query(
                `select role from board_members where board_id = $1 and user_id = $2`, [s.board_id, g.id]);
            return [a.status, b.status, stored.rows[0].role];
        }));
        for (const r of results) assert.deepEqual(r, [200, 200, 'editor']);
    });

    test('unknown and expired links are 404, joining needs login', async () => {
        const s = await session();
        const guest = await newUser('guest');
        assert.equal((await call('POST', '/api/share/doesnotexist1234/join', guest.token)).status, 404);

        const link = (await call('POST', `/api/boards/${s.board_id}/share`, s.owner_token, { role: 'viewer', expiresInHours: 1 })).body;
        assert.ok(link.expiresAt);
        await pool.query(`update share_links set expires_at = now() - interval '1 minute' where token = $1`, [link.token]);
        assert.equal((await call('POST', `/api/share/${link.token}/join`, guest.token)).status, 404);
        assert.equal((await call('POST', `/api/share/${link.token}/join`)).status, 401);
    });
});

describe('shared boards', () => {
    test('lists boards joined by link, not boards reached through a workspace', async () => {
        const owner = await newUser('owner');
        const wsId = (await call('POST', '/api/workspaces', owner.token, { name: 'Shared WS' })).body.workspace.id as string;
        const board = (await call('POST', `/api/workspaces/${wsId}/boards`, owner.token, { title: 'Joined board' })).body.board.id as string;
        const link = (await call('POST', `/api/boards/${board}/share`, owner.token, { role: 'commenter' })).body.token;

        const guest = await newUser('guest');
        assert.deepEqual((await call('GET', '/api/boards/shared', guest.token)).body, { boards: [] });
        await call('POST', `/api/share/${link}/join`, guest.token);
        assert.deepEqual((await call('GET', '/api/boards/shared', guest.token)).body.boards,
            [{ id: board, title: 'Joined board', role: 'commenter', workspaceName: 'Shared WS' }]);

        // the owner reaches the board through the workspace, so it is not "shared with me" for them
        assert.deepEqual((await call('GET', '/api/boards/shared', owner.token)).body.boards, []);

        // once the guest becomes a workspace member, the board shows under the workspace instead
        await call('POST', `/api/workspaces/${wsId}/members`, owner.token, { email: guest.email, role: 'viewer' });
        assert.deepEqual((await call('GET', '/api/boards/shared', guest.token)).body.boards, []);

        assert.equal((await call('GET', '/api/boards/shared')).status, 401);
    });
});

describe('workspace members', () => {
    async function setup() {
        const owner = await newUser('owner');
        const wsId = (await call('POST', '/api/workspaces', owner.token, { name: 'WS' })).body.workspace.id as string;
        const board = (await call('POST', `/api/workspaces/${wsId}/boards`, owner.token, { title: 'B' })).body.board.id as string;
        return { owner, wsId, board };
    }

    test('owner invites, lists, changes role and removes; others are refused', async () => {
        const { owner, wsId } = await setup();
        const editor = await newUser('editor');
        const other = await newUser('other');
        const base = `/api/workspaces/${wsId}/members`;

        assert.equal((await call('POST', base, owner.token, { email: 'nobody-here@test.invalid', role: 'editor' })).status, 404);
        assert.equal((await call('POST', base, owner.token, { email: editor.email, role: 'editor' })).status, 201);
        assert.equal((await call('POST', base, owner.token, { email: editor.email, role: 'viewer' })).status, 409);
        assert.equal((await call('POST', base, owner.token, { email: editor.email, role: 'admin' })).status, 400);

        assert.equal((await call('GET', base, editor.token)).body.members.length, 2);
        assert.equal((await call('GET', base, other.token)).status, 404);

        assert.equal((await call('POST', base, editor.token, { email: other.email, role: 'viewer' })).status, 403);
        assert.equal((await call('PATCH', `${base}/${owner.id}`, editor.token, { role: 'viewer' })).status, 403);
        assert.equal((await call('DELETE', `${base}/${owner.id}`, editor.token)).status, 403);

        assert.equal((await call('PATCH', `${base}/${editor.id}`, owner.token, { role: 'viewer' })).status, 200);
        assert.equal((await call('PATCH', `${base}/${other.id}`, owner.token, { role: 'viewer' })).status, 404);
        assert.equal((await call('DELETE', `${base}/${editor.id}`, owner.token)).status, 204);
        assert.equal((await call('GET', base, editor.token)).status, 404);
    });

    test('a role change applies on the next request, on an existing board', async () => {
        const { owner, wsId, board } = await setup();
        const member = await newUser('member');
        await call('POST', `/api/workspaces/${wsId}/members`, owner.token, { email: member.email, role: 'editor' });
        const rename = () => call('PATCH', `/api/boards/${board}`, member.token, { title: 'Changed' });

        assert.equal((await rename()).status, 200);
        await call('PATCH', `/api/workspaces/${wsId}/members/${member.id}`, owner.token, { role: 'viewer' });
        assert.equal((await rename()).status, 403);
        await call('DELETE', `/api/workspaces/${wsId}/members/${member.id}`, owner.token);
        assert.equal((await rename()).status, 404);
    });

    test('the last owner cannot be demoted or removed; a second owner can', async () => {
        const { owner, wsId } = await setup();
        const second = await newUser('second');
        const base = `/api/workspaces/${wsId}/members`;
        assert.equal((await call('PATCH', `${base}/${owner.id}`, owner.token, { role: 'editor' })).status, 409);
        assert.equal((await call('DELETE', `${base}/${owner.id}`, owner.token)).status, 409);

        await call('POST', base, owner.token, { email: second.email, role: 'owner' });
        assert.equal((await call('PATCH', `${base}/${owner.id}`, second.token, { role: 'editor' })).status, 200);
        assert.equal((await call('DELETE', `${base}/${second.id}`, second.token)).status, 409);
    });

    test('removing a member also removes their share-link access in that workspace', async () => {
        const { owner, wsId, board } = await setup();
        const guest = await newUser('guest');
        await call('POST', `/api/workspaces/${wsId}/members`, owner.token, { email: guest.email, role: 'viewer' });
        const link = (await call('POST', `/api/boards/${board}/share`, owner.token, { role: 'editor' })).body.token;
        await call('POST', `/api/share/${link}/join`, guest.token);
        assert.equal((await call('GET', `/api/boards/${board}`, guest.token)).body.board.role, 'editor');

        await call('DELETE', `/api/workspaces/${wsId}/members/${guest.id}`, owner.token);
        assert.equal((await call('GET', `/api/boards/${board}`, guest.token)).status, 404);
    });
});

describe('board access', () => {
    // a workspace owner, a workspace editor, and a guest who joined by an editor link
    async function setup() {
        const owner = await newUser('owner');
        const member = await newUser('member');
        const guest = await newUser('guest');
        const wsId = (await call('POST', '/api/workspaces', owner.token, { name: 'WS' })).body.workspace.id as string;
        await call('POST', `/api/workspaces/${wsId}/members`, owner.token, { email: member.email, role: 'editor' });
        const board = (await call('POST', `/api/workspaces/${wsId}/boards`, owner.token, { title: 'B' })).body.board.id as string;
        const link = (await call('POST', `/api/boards/${board}/share`, owner.token, { role: 'editor' })).body;
        assert.equal((await call('POST', `/api/share/${link.token}/join`, guest.token)).status, 200);
        return { owner, member, guest, wsId, board, link };
    }
    const people = `/api/boards`;

    test('everyone who can open the board is listed with their role; emails only for owners', async () => {
        const { owner, member, guest, board } = await setup();
        const stranger = await newUser('stranger');
        const list = await call('GET', `${people}/${board}/members`, guest.token);
        assert.equal(list.status, 200);
        const byId = Object.fromEntries(list.body.members.map((m: Json) => [m.userId, m]));
        assert.deepEqual(Object.keys(byId).sort(), [owner.id, member.id, guest.id].sort());
        assert.equal(byId[owner.id].role, 'owner');
        assert.equal(byId[member.id].role, 'editor');
        assert.deepEqual([byId[guest.id].role, byId[guest.id].guest], ['editor', true]);
        assert.equal(byId[member.id].guest, false);
        assert.equal(byId[owner.id].email, undefined);

        const asOwner = await call('GET', `${people}/${board}/members`, owner.token);
        assert.ok(asOwner.body.members.every((m: Json) => typeof m.email === 'string'));
        assert.equal((await call('GET', `${people}/${board}/members`, stranger.token)).status, 404);
        assert.equal((await call('GET', `${people}/${board}/members`)).status, 401);
        assert.equal((await call('GET', `${people}/not-a-uuid/members`, owner.token)).status, 400);
    });

    test('only the owner changes or removes a role; a removed guest loses access at once', async () => {
        const { owner, member, guest, board } = await setup();
        const url = (id: string) => `${people}/${board}/members/${id}`;

        for (const t of [member.token, guest.token]) {
            assert.equal((await call('PATCH', url(guest.id), t, { role: 'viewer' })).status, 403);
            assert.equal((await call('DELETE', url(guest.id), t)).status, 403);
        }
        assert.equal((await call('PATCH', url(guest.id), owner.token, { role: 'admin' })).status, 400);
        assert.equal((await call('PATCH', url(guest.id), owner.token, {})).status, 400);
        const stranger = await newUser('stranger');
        assert.equal((await call('PATCH', url(stranger.id), owner.token, { role: 'viewer' })).status, 404);
        assert.equal((await call('DELETE', url(stranger.id), owner.token)).status, 404);

        const lowered = await call('PATCH', url(guest.id), owner.token, { role: 'viewer' });
        assert.deepEqual([lowered.status, lowered.body.member.role], [200, 'viewer']);
        assert.equal((await call('PATCH', `/api/boards/${board}`, guest.token, { title: 'x' })).status, 403);

        assert.equal((await call('DELETE', url(guest.id), owner.token)).status, 204);
        assert.equal((await call('GET', `/api/boards/${board}`, guest.token)).status, 404);
        assert.equal((await call('GET', `${people}/${board}/members`, guest.token)).status, 404);
        assert.equal((await call('DELETE', url(guest.id), owner.token)).status, 404);
    });

    test('a workspace member gets a board role, and removing it falls back to the workspace role', async () => {
        const { owner, member, board } = await setup();
        const url = `${people}/${board}/members/${member.id}`;
        assert.equal((await call('PATCH', url, owner.token, { role: 'viewer' })).status, 200);
        assert.equal((await call('GET', `/api/boards/${board}`, member.token)).body.board.role, 'viewer');

        const reset = await call('DELETE', url, owner.token);
        assert.deepEqual([reset.status, reset.body.member.role], [200, 'editor']);
        assert.equal((await call('GET', `/api/boards/${board}`, member.token)).body.board.role, 'editor');
        // nothing left to remove: their access comes from the workspace
        assert.equal((await call('DELETE', url, owner.token)).status, 409);
    });

    test('a board always keeps an owner, even when two owners demote each other at once', async () => {
        const { owner, guest, board } = await setup();
        const url = (id: string) => `${people}/${board}/members/${id}`;
        assert.equal((await call('PATCH', url(owner.id), owner.token, { role: 'editor' })).status, 409);

        assert.equal((await call('PATCH', url(guest.id), owner.token, { role: 'owner' })).status, 200);
        const [a, b] = await Promise.all([
            call('PATCH', url(owner.id), guest.token, { role: 'editor' }),
            call('PATCH', url(guest.id), owner.token, { role: 'editor' }),
        ]);
        // the loser is already demoted when its turn comes, so it is refused
        assert.deepEqual([a.status, b.status].sort(), [200, 403]);
        const owners = (await call('GET', `${people}/${board}/members`, guest.token)).body.members
            .filter((m: Json) => m.role === 'owner');
        assert.equal(owners.length, 1);
    });

    test('only the owner lists and deletes links; a deleted link stops working at once', async () => {
        const { owner, member, guest, board, link } = await setup();
        const base = `/api/boards/${board}/share`;
        assert.ok(link.id);
        const second = (await call('POST', base, owner.token, { role: 'viewer', expiresInHours: 2 })).body;

        for (const t of [member.token, guest.token]) {
            assert.equal((await call('GET', base, t)).status, 403);
            assert.equal((await call('DELETE', `${base}/${second.id}`, t)).status, 403);
        }
        const list = await call('GET', base, owner.token);
        assert.equal(list.status, 200);
        assert.deepEqual(list.body.links.map((l: Json) => [l.id, l.role]).sort(), [[link.id, 'editor'], [second.id, 'viewer']].sort());
        assert.ok(list.body.links.every((l: Json) => l.token && l.createdAt && 'expiresAt' in l));

        assert.equal((await call('DELETE', `${base}/${second.id}`, owner.token)).status, 204);
        const late = await newUser('late');
        assert.equal((await call('POST', `/api/share/${second.token}/join`, late.token)).status, 404);
        assert.equal((await call('GET', `/api/boards/${board}`, late.token)).status, 404);
        assert.equal((await call('DELETE', `${base}/${second.id}`, owner.token)).status, 404);
        assert.equal((await call('DELETE', `${base}/not-a-uuid`, owner.token)).status, 400);
        assert.deepEqual((await call('GET', base, owner.token)).body.links.map((l: Json) => l.id), [link.id]);

        // a link id from another board cannot be deleted through this one
        const s = await session();
        const foreign = (await call('POST', `/api/boards/${s.board_id}/share`, s.owner_token, { role: 'viewer' })).body;
        assert.equal((await call('DELETE', `${base}/${foreign.id}`, owner.token)).status, 404);
        assert.equal((await call('POST', `/api/share/${foreign.token}/join`, late.token)).status, 200);
    });
});

describe('comments and notifications', () => {
    // the eval session gives a board with one person per role; we also need their user ids
    async function board() {
        const s = await session();
        const t = { owner: s.owner_token, editor: s.editor_token, commenter: s.commenter_token, viewer: s.viewer_token };
        const ids: Record<string, string> = {};
        for (const [role, token] of Object.entries(t)) ids[role] = (await call('GET', '/api/me', token)).body.user.id;
        return { id: s.board_id, t, ids, url: `/api/boards/${s.board_id}/comments` };
    }
    const inbox = async (token: string) => (await call('GET', '/api/notifications', token)).body;

    test('every role reads, commenters and above write, viewers and strangers cannot', async () => {
        const b = await board();
        const stranger = await newUser('stranger');
        for (const role of ['owner', 'editor', 'commenter'] as const) {
            const r = await call('POST', b.url, b.t[role], { objectId: 'shape:1', body: `from ${role}` });
            assert.equal(r.status, 201, role);
            assert.equal(r.body.comment.author.id, b.ids[role]);
            assert.deepEqual([r.body.comment.objectId, r.body.comment.parentId, r.body.comment.deleted], ['shape:1', null, false]);
        }
        assert.equal((await call('POST', b.url, b.t.viewer, { objectId: 'shape:1', body: 'no' })).status, 403);
        assert.equal((await call('POST', b.url, stranger.token, { objectId: 'shape:1', body: 'no' })).status, 404);
        assert.equal((await call('POST', b.url, undefined, { objectId: 'shape:1', body: 'no' })).status, 401);

        for (const role of ['owner', 'editor', 'commenter', 'viewer'] as const) {
            const list = await call('GET', b.url, b.t[role]);
            assert.equal(list.status, 200, role);
            assert.deepEqual(list.body.comments.map((c: Json) => c.body), ['from owner', 'from editor', 'from commenter']);
        }
        assert.equal((await call('GET', b.url, stranger.token)).status, 404);
        assert.equal((await call('GET', b.url)).status, 401);
        assert.equal((await call('GET', '/api/boards/not-a-uuid/comments', b.t.owner)).status, 400);
        // the object filter
        await call('POST', b.url, b.t.editor, { objectId: 'shape:2', body: 'other object' });
        assert.deepEqual((await call('GET', `${b.url}?objectId=shape:2`, b.t.viewer)).body.comments.map((c: Json) => c.body), ['other object']);
    });

    test('bad input is refused and nothing is saved', async () => {
        const b = await board();
        for (const bad of [
            {},
            { objectId: 'shape:1' },
            { objectId: 'shape:1', body: '   ' },
            { objectId: 'shape:1', body: 'x'.repeat(5001) },
            { objectId: '', body: 'x' },
            { objectId: 'x'.repeat(65), body: 'x' },
            { objectId: 5, body: 'x' },
            { objectId: 'shape:1', body: 'a\u0000b' },
            { objectId: 'o\u0000', body: 'x' },
            { body: 'no object or parent' },
            { objectId: 'shape:1', body: 'x', parentId: 'nope' },
            { objectId: 'shape:1', body: 'x', mentions: ['not-a-uuid'] },
            { objectId: 'shape:1', body: 'x', mentions: 'someone' },
            { objectId: 'shape:1', body: 'x', mentions: Array.from({ length: 21 }, () => randomUUID()) },
        ]) assert.equal((await call('POST', b.url, b.t.editor, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
        assert.equal((await call('GET', `${b.url}?objectId=${'x'.repeat(65)}`, b.t.editor)).status, 400);
        assert.equal((await call('GET', `${b.url}?objectId=a%00b`, b.t.viewer)).status, 400);
        assert.equal((await call('GET', b.url, b.t.editor)).body.comments.length, 0);
    });

    test('replies join the thread of their comment and stay on its object', async () => {
        const b = await board();
        const other = await board();
        const root = (await call('POST', b.url, b.t.owner, { objectId: 'shape:1', body: 'root' })).body.comment;
        const reply = await call('POST', b.url, b.t.commenter, { parentId: root.id, body: 'reply' });
        assert.equal(reply.status, 201);
        assert.deepEqual([reply.body.comment.parentId, reply.body.comment.objectId], [root.id, 'shape:1']);
        // a reply to a reply is attached to the first comment, so threads stay one level deep
        const nested = await call('POST', b.url, b.t.editor, { parentId: reply.body.comment.id, body: 'nested' });
        assert.equal(nested.body.comment.parentId, root.id);

        assert.equal((await call('POST', b.url, b.t.editor, { parentId: root.id, objectId: 'shape:9', body: 'x' })).status, 400);
        assert.equal((await call('POST', b.url, b.t.editor, { parentId: randomUUID(), body: 'x' })).status, 404);
        // a comment of another board cannot be replied to through this one
        assert.equal((await call('POST', other.url, other.t.owner, { parentId: root.id, body: 'x' })).status, 404);
        assert.equal((await call('POST', b.url, b.t.viewer, { parentId: root.id, body: 'x' })).status, 403);
    });

    test('people delete their own comments; owners can delete any; replies stay readable', async () => {
        const b = await board();
        const mine = (await call('POST', b.url, b.t.commenter, { objectId: 's', body: 'mine' })).body.comment;
        const del = (id: string, token: string) => call('DELETE', `${b.url}/${id}`, token);

        assert.equal((await del(mine.id, b.t.editor)).status, 403);
        assert.equal((await del(mine.id, b.t.viewer)).status, 403);
        assert.equal((await del(mine.id, (await newUser('x')).token)).status, 404);
        assert.equal((await del('bad', b.t.commenter)).status, 400);
        assert.equal((await del(mine.id, b.t.commenter)).status, 204);
        assert.equal((await del(mine.id, b.t.commenter)).status, 404);
        assert.equal((await call('GET', b.url, b.t.viewer)).body.comments.length, 0);

        const root = (await call('POST', b.url, b.t.editor, { objectId: 's', body: 'root' })).body.comment;
        await call('POST', b.url, b.t.commenter, { parentId: root.id, body: 'answer' });
        assert.equal((await del(root.id, b.t.owner)).status, 204, 'owner deletes another person\'s comment');
        const list = (await call('GET', b.url, b.t.viewer)).body.comments;
        assert.deepEqual(list.map((c: Json) => [c.body, c.deleted]), [['', true], ['answer', false]]);
        assert.equal((await call('POST', b.url, b.t.editor, { parentId: root.id, body: 'late' })).status, 404);

        // a commenter who becomes a viewer can no longer delete
        const own = (await call('POST', b.url, b.t.commenter, { objectId: 's', body: 'keep' })).body.comment;
        assert.equal((await call('PATCH', `/api/boards/${b.id}/members/${b.ids.commenter}`, b.t.owner, { role: 'viewer' })).status, 200);
        assert.equal((await del(own.id, b.t.commenter)).status, 403);
        // a comment on another board is not found here
        const other = await board();
        const foreign = (await call('POST', other.url, other.t.owner, { objectId: 's', body: 'f' })).body.comment;
        assert.equal((await del(foreign.id, b.t.owner)).status, 404);
    });

    test('a mention notifies only that person; read, unread count and read-all', async () => {
        const b = await board();
        const c = await call('POST', b.url, b.t.editor, {
            objectId: 'shape:1', body: 'hey @viewer and @commenter',
            mentions: [b.ids.viewer, b.ids.commenter, b.ids.viewer, b.ids.editor],
        });
        assert.equal(c.status, 201);
        // duplicates and the author themself are dropped
        assert.deepEqual(c.body.comment.mentions.map((m: Json) => m.userId).sort(), [b.ids.viewer, b.ids.commenter].sort());

        const v = await inbox(b.t.viewer);
        assert.equal(v.unread, 1);
        assert.equal(v.notifications.length, 1);
        const n = v.notifications[0];
        assert.deepEqual(
            [n.boardId, n.commentId, n.objectId, n.author.id, n.read, n.excerpt],
            [b.id, c.body.comment.id, 'shape:1', b.ids.editor, false, 'hey @viewer and @commenter'],
        );
        assert.equal((await inbox(b.t.owner)).notifications.length, 0);
        assert.equal((await inbox(b.t.editor)).notifications.length, 0);

        // only the owner of a notification can mark it
        assert.equal((await call('POST', `/api/notifications/${n.id}/read`, b.t.commenter)).status, 404);
        assert.equal((await call('POST', `/api/notifications/${n.id}/read`, b.t.viewer)).status, 204);
        assert.equal((await call('POST', `/api/notifications/${n.id}/read`, b.t.viewer)).status, 204, 'twice is fine');
        assert.equal((await call('POST', '/api/notifications/bad/read', b.t.viewer)).status, 400);
        assert.deepEqual((await call('GET', '/api/notifications/unread-count', b.t.viewer)).body, { unread: 0 });
        assert.equal((await inbox(b.t.viewer)).notifications[0].read, true);
        assert.equal((await call('GET', '/api/notifications?unread=true', b.t.viewer)).body.notifications.length, 0);
        assert.equal((await call('GET', '/api/notifications?limit=0', b.t.viewer)).status, 400);
        assert.equal((await call('GET', '/api/notifications')).status, 401);

        assert.equal((await call('GET', '/api/notifications/unread-count', b.t.commenter)).body.unread, 1);
        assert.deepEqual((await call('POST', '/api/notifications/read-all', b.t.commenter)).body, { updated: 1 });
        assert.equal((await call('GET', '/api/notifications/unread-count', b.t.commenter)).body.unread, 0);

        // deleting the comment removes its notifications
        await call('POST', b.url, b.t.editor, { objectId: 's', body: 'again', mentions: [b.ids.owner] });
        const ownerInbox = await inbox(b.t.owner);
        assert.equal(ownerInbox.unread, 1);
        assert.equal((await call('DELETE', `${b.url}/${ownerInbox.notifications[0].commentId}`, b.t.editor)).status, 204);
        assert.deepEqual([(await inbox(b.t.owner)).unread, (await inbox(b.t.owner)).notifications.length], [0, 0]);
    });

    test('a mention of someone without access is dropped, and the comment is still saved', async () => {
        const b = await board();
        const stranger = await newUser('stranger');
        const r = await call('POST', b.url, b.t.commenter, {
            objectId: 's', body: '@stranger look', mentions: [stranger.id, randomUUID(), b.ids.owner],
        });
        assert.equal(r.status, 201);
        assert.deepEqual(r.body.comment.mentions.map((m: Json) => m.userId), [b.ids.owner]);
        assert.deepEqual(await inbox(stranger.token), { notifications: [], unread: 0 });
        assert.equal((await call('GET', b.url, stranger.token)).status, 404);
    });

    test('someone who loses access after being mentioned no longer sees the notification', async () => {
        const b = await board();
        await call('POST', b.url, b.t.owner, { objectId: 's', body: 'for the viewer', mentions: [b.ids.viewer] });
        const n = (await inbox(b.t.viewer)).notifications[0];
        assert.ok(n);

        // the viewer is a guest (board role only), so removing the role removes all access
        assert.equal((await call('DELETE', `/api/boards/${b.id}/members/${b.ids.viewer}`, b.t.owner)).status, 204);
        assert.deepEqual(await inbox(b.t.viewer), { notifications: [], unread: 0 });
        assert.equal((await call('POST', `/api/notifications/${n.id}/read`, b.t.viewer)).status, 404);
        assert.deepEqual((await call('POST', '/api/notifications/read-all', b.t.viewer)).body, { updated: 0 });
        assert.equal((await call('GET', `${b.url}`, b.t.viewer)).status, 404);
        // and cannot be mentioned any more
        await call('POST', b.url, b.t.owner, { objectId: 's', body: 'again', mentions: [b.ids.viewer] });
        assert.equal((await inbox(b.t.viewer)).unread, 0);

        // access given back by a link: the old notification is visible again, still unread
        const link = (await call('POST', `/api/boards/${b.id}/share`, b.t.owner, { role: 'viewer' })).body;
        assert.equal((await call('POST', `/api/share/${link.token}/join`, b.t.viewer)).status, 200);
        assert.deepEqual((await inbox(b.t.viewer)).notifications.map((x: Json) => x.id), [n.id]);
    });

    test('saving or deleting a comment sends one live event, after the commit', async () => {
        const b = await board();
        const listener = new (await import('pg')).default.Client({ connectionString: config.databaseUrl });
        const events: Json[] = [];
        listener.on('notification', (m) => { if (m.channel === COMMENTS_CHANNEL) events.push(JSON.parse(m.payload!)); });
        await listener.connect();
        await listener.query(`listen ${COMMENTS_CHANNEL}`);
        try {
            const c = (await call('POST', b.url, b.t.commenter, { objectId: 's', body: 'live' })).body.comment;
            await call('POST', b.url, b.t.viewer, { objectId: 's', body: 'refused' });
            await call('DELETE', `${b.url}/${c.id}`, b.t.commenter);
            const until = Date.now() + 3000;
            while (events.filter((e) => e.boardId === b.id).length < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
            await new Promise((r) => setTimeout(r, 100));
            assert.deepEqual(events.filter((e) => e.boardId === b.id), [
                { type: 'comment.created', boardId: b.id, commentId: c.id },
                { type: 'comment.deleted', boardId: b.id, commentId: c.id },
            ]);
        } finally {
            await listener.end();
        }
    });
});

describe('eval hook', () => {
    test('returns the four tokens, each with the right role', async () => {
        const s = await session();
        assert.deepEqual(Object.keys(s).sort(), ['board_id', 'commenter_token', 'editor_token', 'owner_token', 'viewer_token']);
        const roles: [string, string][] = [
            [s.owner_token, 'owner'], [s.editor_token, 'editor'], [s.commenter_token, 'commenter'], [s.viewer_token, 'viewer'],
        ];
        for (const [token, role] of roles) {
            assert.equal((await call('GET', `/api/boards/${s.board_id}`, token)).body.board.role, role);
        }
    });

    test('is 404 when EVAL_MODE is off', async () => {
        config.evalMode = false;
        try {
            assert.equal((await call('POST', '/api/eval/session')).status, 404);
        } finally {
            config.evalMode = true;
        }
    });
});

describe('database restart', () => {
    test('the process survives lost database connections and answers the next request', async () => {
        const pids = new Set<number>();
        await Promise.all(Array.from({ length: 5 }, async () => {
            const r = await pool.query('select pg_backend_pid() as pid, pg_sleep(0.2)');
            pids.add(r.rows[0].pid);
        }));
        // end exactly the backends of this pool, from a separate connection
        const killer = new (await import('pg')).default.Client({ connectionString: config.databaseUrl });
        await killer.connect();
        await killer.query('select pg_terminate_backend(pid) from unnest($1::int[]) as pid', [[...pids]]);
        await killer.end();
        await new Promise((r) => setTimeout(r, 300));

        assert.equal((await call('GET', '/api/health')).status, 200);
        // the first query may hit a dead connection; the pool must recover without a restart
        let status = 0;
        for (let i = 0; i < 5 && status !== 201; i++) {
            status = (await call('POST', '/api/auth/register', undefined, { email: `r-${uniq()}@test.invalid`, name: 'r', password: 'password123' })).status;
        }
        assert.equal(status, 201);
    });
});
describe('AI jobs', () => {
    const boards: string[] = [];
    const jobs = (id: string) => `/api/boards/${id}/ai/jobs`;
    const limits = { user: config.aiUserDailyLimit, site: config.aiSiteDailyLimit };
    after(async () => {
        config.aiUserDailyLimit = limits.user;
        config.aiSiteDailyLimit = limits.site;
        // the worker tests must not find these queued jobs
        await pool.query('delete from ai_jobs where board_id = any($1::uuid[])', [boards]);
    });
    async function board() {
        const s = await session();
        boards.push(s.board_id);
        return s;
    }

    test('a critique can be taken back once; comments that people answered stay', async () => {
        const s = await board();
        const run = await app.inject({ method: 'POST', url: jobs(s.board_id), headers: { authorization: `Bearer ${s.editor_token}` }, payload: { kind: 'critique' } });
        assert.equal(run.statusCode, 202);
        const job = run.json().job;
        const undo = (token: string) => app.inject({ method: 'POST', url: `${jobs(s.board_id)}/${job.id}/undo`, headers: { authorization: `Bearer ${token}` } });
        assert.equal((await undo(s.owner_token)).statusCode, 404, 'not finished yet');
        const ids: string[] = [];
        for (const body of ['one', 'two']) {
            const { rows } = await pool.query(
                `insert into comments (board_id, object_id, author_id, body, by_ai, ai_job_id) values ($1, 'x', $2, $3, true, $4) returning id`,
                [s.board_id, job.userId, body, job.id],
            );
            ids.push(rows[0].id);
        }
        await pool.query(`update ai_jobs set status = 'done', result = '{"comments": 2}' where id = $1`, [job.id]);
        const list = async () => (await app.inject({ method: 'GET', url: `/api/boards/${s.board_id}/comments`, headers: { authorization: `Bearer ${s.viewer_token}` } })).json().comments;
        assert.deepEqual((await list()).map((c: { ai: boolean }) => c.ai), [true, true]);
        const reply = await app.inject({ method: 'POST', url: `/api/boards/${s.board_id}/comments`, headers: { authorization: `Bearer ${s.commenter_token}` }, payload: { parentId: ids[0], body: 'good point' } });
        assert.equal(reply.json().comment.ai, false);
        assert.equal((await undo(s.commenter_token)).statusCode, 403);
        const done = await undo(s.owner_token);
        assert.deepEqual([done.statusCode, done.json()], [200, { removed: 1, kept: 1 }]);
        assert.deepEqual((await list()).map((c: { body: string }) => c.body), ['one', 'good point']);
        assert.equal((await undo(s.owner_token)).statusCode, 409);
    });

    test('editors and owners start each kind; commenters, viewers and strangers cannot; members see progress', async () => {
        const s = await board();
        const url = jobs(s.board_id);
        const created = [];
        for (const [t, body] of [
            [s.owner_token, { kind: 'cluster', noteIds: ['a', 'b', 'a'] }],
            [s.editor_token, { kind: 'diagram', prompt: 'draw the architecture of a URL shortener' }],
            [s.editor_token, { kind: 'summary' }],
        ] as const) {
            const r = await call('POST', url, t, body);
            assert.equal(r.status, 202, JSON.stringify(body));
            assert.deepEqual([r.body.job.kind, r.body.job.status, r.body.job.progress], [body.kind, 'queued', 0]);
            created.push(r.body.job);
        }
        assert.deepEqual(created[0].input, { noteIds: ['a', 'b'] }, 'duplicate note ids are dropped');

        for (const t of [s.commenter_token, s.viewer_token]) {
            assert.equal((await call('POST', url, t, { kind: 'summary' })).status, 403);
        }
        const stranger = await newUser('stranger');
        assert.equal((await call('POST', url, stranger.token, { kind: 'summary' })).status, 404);
        assert.equal((await call('POST', url, undefined, { kind: 'summary' })).status, 401);

        const one = await call('GET', `${url}/${created[1].id}`, s.viewer_token);
        assert.equal(one.status, 200);
        assert.equal(one.body.job.input.prompt, 'draw the architecture of a URL shortener');
        assert.equal((await call('GET', url, s.commenter_token)).body.jobs.length, 3);
        assert.equal((await call('GET', `${url}/${created[1].id}`, stranger.token)).status, 404);
        assert.equal((await call('GET', `${url}/not-a-uuid`, s.viewer_token)).status, 404);
        // a job id from another board is not found here
        const other = await board();
        assert.equal((await call('GET', `${jobs(other.board_id)}/${created[1].id}`, other.owner_token)).status, 404);
    });

    test('bad input is refused', async () => {
        const s = await board();
        for (const bad of [
            {},
            { kind: 'poem' },
            { kind: 'cluster', noteIds: ['only-one'] },
            { kind: 'cluster', noteIds: 'a,b' },
            { kind: 'cluster', noteIds: Array.from({ length: 201 }, (_, i) => `n${i}`) },
            { kind: 'diagram' },
            { kind: 'diagram', prompt: '  ' },
            { kind: 'diagram', prompt: 'x'.repeat(1001) },
        ]) assert.equal((await call('POST', jobs(s.board_id), s.editor_token, bad)).status, 400, JSON.stringify(bad).slice(0, 60));
        assert.equal((await call('GET', jobs(s.board_id), s.editor_token)).body.jobs.length, 0);
    });

    test('per-person daily limit, also when many requests arrive at once', async () => {
        const s = await board();
        config.aiUserDailyLimit = 3;
        const results = await Promise.all(Array.from({ length: 8 }, () => call('POST', jobs(s.board_id), s.editor_token, { kind: 'summary' })));
        assert.deepEqual(results.map((r) => r.status).sort(), [202, 202, 202, 429, 429, 429, 429, 429]);
        const refused = results.find((r) => r.status === 429)!;
        assert.equal(refused.body.limit, 'user');
        assert.match(refused.body.error, /3 AI runs for today/);
        assert.equal((await call('GET', jobs(s.board_id), s.editor_token)).body.left, 0);
        assert.equal((await call('GET', jobs(s.board_id), s.owner_token)).body.left, 3);
        // someone else still can
        assert.equal((await call('POST', jobs(s.board_id), s.owner_token, { kind: 'summary' })).status, 202);
        config.aiUserDailyLimit = limits.user;
    });

    test('deleting a board does not give runs back', async () => {
        const s = await board();
        config.aiUserDailyLimit = 2;
        for (let i = 0; i < 2; i++) assert.equal((await call('POST', jobs(s.board_id), s.editor_token, { kind: 'summary' })).status, 202);
        // a second board the same editor can use, so they can try again after the first board is gone
        const editorId = (await pool.query(`select user_id from ai_jobs where board_id = $1 limit 1`, [s.board_id])).rows[0].user_id;
        const again = await board();
        await pool.query(`insert into board_members (board_id, user_id, role) values ($1, $2, 'editor')`, [again.board_id, editorId]);
        await pool.query('delete from boards where id = $1', [s.board_id]);
        assert.equal((await pool.query('select count(*)::int as n from ai_jobs where board_id = $1', [s.board_id])).rows[0].n, 0, 'the jobs went with the board');
        const r = await call('POST', jobs(again.board_id), s.editor_token, { kind: 'summary' });
        assert.equal(r.status, 429);
        assert.equal(r.body.limit, 'user');
        config.aiUserDailyLimit = limits.user;
    });

    test('daily limit for the whole site', async () => {
        const s = await board();
        const { rows } = await pool.query(`select coalesce(sum(runs), 0)::int as n from ai_usage where day = (now() at time zone 'UTC')::date`);
        config.aiSiteDailyLimit = rows[0].n + 1;
        assert.equal((await call('POST', jobs(s.board_id), s.editor_token, { kind: 'summary' })).status, 202);
        const r = await call('POST', jobs(s.board_id), s.owner_token, { kind: 'summary' });
        assert.equal(r.status, 429);
        assert.equal(r.body.limit, 'site');
        config.aiSiteDailyLimit = limits.site;
        assert.equal((await call('POST', jobs(s.board_id), s.owner_token, { kind: 'summary' })).status, 202);
    });
});
