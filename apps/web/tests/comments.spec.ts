import { expect, test, type Page } from '@playwright/test';
import { evalSession, hooks, openBoard, pageErrors, screenPoint } from './canvas-helpers';
import { applyEvent, mentionedIds, splitMentions, threadsOf, type Comment } from '../src/comments/model';

const panel = (p: Page) => p.getByTestId('comments-panel');
const openPanel = (p: Page) => p.getByRole('button', { name: /^Comments/ }).click();
const select = async (p: Page, id: string) => {
  const at = await screenPoint(p, id);
  await p.mouse.click(at.x, at.y);
};

test('one user mentions another, who sees it live, opens the comment and replies', async ({ browser, request }) => {
  const s = await evalSession(request);
  const h = hooks(request, s);
  const id = await h.create({ type: 'rect', x: 300, y: 200, w: 200, h: 120, text: 'Launch plan' });
  const other = await h.create({ type: 'rect', x: 600, y: 200, w: 200, h: 120, text: 'Budget' });
  const [owner, commenter] = await Promise.all([openBoard(browser, s, s.owner_token), openBoard(browser, s, s.commenter_token)]);

  await openPanel(owner);
  await expect(panel(owner)).toContainText('Select something on the board');
  await select(owner, id);
  await expect(panel(owner)).toContainText('Rectangle: Launch plan');
  const box = owner.getByLabel('New comment');
  // typing keys that are canvas shortcuts must only change the text
  await box.pressSequentially('rv Please check @eval com');
  await owner.getByRole('option', { name: /commenter/i }).click();
  await box.pressSequentially('today');
  await box.press('Enter');
  await expect(panel(owner).getByTestId('comment')).toHaveCount(1);
  await expect(panel(owner).locator('.mention')).toHaveText(/@Eval commenter/i);
  await expect(box).toHaveValue('');
  expect((await h.list()).length).toBe(2);

  // the other person: live count on the bell and on the object, without a reload
  await expect(commenter.getByTestId('unread-count')).toHaveText('1', { timeout: 5000 });
  await expect(commenter.getByTestId('comment-pin')).toHaveText('1');
  await commenter.getByRole('button', { name: /^Notifications, 1 unread/ }).click();
  await expect(commenter.getByTestId('notification')).toContainText('Please check');
  await commenter.getByTestId('notification').click();
  const shown = panel(commenter).getByTestId('comment');
  await expect(shown).toHaveAttribute('data-highlight', 'true');
  await expect(panel(commenter)).toContainText('Rectangle: Launch plan');
  await expect(commenter.getByTestId('unread-count')).toHaveCount(0);
  await expect(commenter).not.toHaveURL(/comment=/);

  await panel(commenter).getByRole('button', { name: 'Reply' }).click();
  await commenter.getByLabel(/^Reply to/).fill('Looks good');
  await commenter.getByLabel(/^Reply to/).press('Enter');
  await expect(panel(owner).locator('.replies').getByTestId('comment')).toContainText('Looks good');

  // the panel follows the selection, and unsent text is kept per object
  await box.fill('half written');
  await select(owner, other);
  await expect(panel(owner)).toContainText('No comments on this object yet.');
  await expect(owner.getByLabel('New comment')).toHaveValue('');
  await select(owner, id);
  await expect(owner.getByLabel('New comment')).toHaveValue('half written');

  // comments stay readable when their object is deleted
  await select(owner, other);
  await select(owner, id);
  await owner.keyboard.press('Delete');
  await expect(panel(owner)).toContainText('On a deleted object');
  await expect(panel(owner)).toContainText('Please check');
  await expect(owner.getByTestId('comment-pin')).toHaveCount(0);
  expect([...pageErrors(owner), ...pageErrors(commenter)]).toEqual([]);
});

test('a notification opens its board from another page; viewers read only; deleting is live', async ({ browser, request }) => {
  const s = await evalSession(request);
  const id = await hooks(request, s).create({ type: 'sticky', x: 3000, y: 2500, w: 200, h: 200, text: 'Far away' });
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const members = (await (await request.get(`/api/boards/${s.board_id}/members`, { headers: auth(s.owner_token) })).json()).members as { userId: string; role: string }[];
  const [viewer, editor] = await Promise.all([openBoard(browser, s, s.viewer_token), openBoard(browser, s, s.editor_token)]);
  await Promise.all([openPanel(viewer), openPanel(editor)]);
  await expect(panel(viewer)).toContainText('No comments yet.');
  await editor.goto('/');

  const post = (data: object) => request.post(`/api/boards/${s.board_id}/comments`, { headers: auth(s.owner_token), data });
  const { comment } = await (await post({ objectId: id, body: 'Look here', mentions: members.filter((m) => m.role === 'editor').map((m) => m.userId) })).json();
  await expect(panel(viewer).getByTestId('comment')).toContainText('Look here');
  await expect(panel(viewer).getByRole('button', { name: /Reply|Delete/ })).toHaveCount(0);
  await expect(viewer.getByLabel('New comment')).toHaveCount(0);

  // not on the board: the regular check finds it, and the click moves the far away object into view
  await expect(editor.getByTestId('unread-count')).toHaveText('1', { timeout: 15_000 });
  await editor.getByRole('button', { name: /^Notifications/ }).click();
  await editor.getByTestId('notification').click();
  await expect(panel(editor).getByTestId('comment')).toHaveAttribute('data-highlight', 'true');
  await expect(editor.getByTestId('comment-pin')).toBeInViewport();
  await expect(panel(editor).getByRole('button', { name: 'Delete' })).toHaveCount(0); // someone else's comment

  await request.delete(`/api/boards/${s.board_id}/comments/${comment.id}`, { headers: auth(s.owner_token) });
  await expect(panel(viewer).getByTestId('comment')).toHaveCount(0);
  await expect(panel(editor).getByTestId('comment')).toHaveCount(0);
  expect([...pageErrors(viewer), ...pageErrors(editor)]).toEqual([]);
});

test('comment rules: mentions, threads and deletes', () => {
  expect(splitMentions('hi @Ann Lee, @ann and @Annabel a@Ann', ['Ann', 'Ann Lee']).filter((p) => p.mention).map((p) => p.text)).toEqual(['@Ann Lee', '@ann', '@Ann']);
  const people = [{ id: '1', name: 'Ann' }, { id: '2', name: 'Sam' }, { id: '3', name: 'Sam' }];
  expect(mentionedIds('@ann @Sam', people, new Set())).toEqual(['1']); // two people called Sam and none picked
  expect(mentionedIds('@ann @Sam', people, new Set(['3']))).toEqual(['1', '3']);
  const c = (id: string, parentId: string | null, n: number): Comment => ({ id, parentId, boardId: 'b', objectId: 'o', author: { id: 'u', name: 'U' }, body: id, deleted: false, createdAt: `2026-01-01T00:00:0${n}Z`, mentions: [] });
  let list = [c('a', null, 1), c('b', 'a', 2), c('d', null, 3)];
  expect(threadsOf(list).map((t) => t.root.id)).toEqual(['d', 'a']);
  list = applyEvent(list, { type: 'comment.deleted', boardId: 'b', commentId: 'a' });
  expect(list.map((x) => [x.id, x.deleted])).toEqual([['a', true], ['b', false], ['d', false]]); // kept: it has a reply
  list = applyEvent(list, { type: 'comment.deleted', boardId: 'b', commentId: 'b' });
  expect(list.map((x) => x.id)).toEqual(['d']);
});
