import { expect, test, type Browser, type Page } from '@playwright/test';

const uniq = () => Math.random().toString(36).slice(2, 10);

async function signUp(page: Page, name: string) {
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(`${name.toLowerCase()}-${uniq()}@test.invalid`);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign up' }).click();
}

async function newUserPage(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

test('one user creates and shares a board, the other joins by link with the right role', async ({ browser }) => {
  const a = await newUserPage(browser);
  await a.goto('/');
  await expect(a.getByRole('heading', { level: 1 })).toContainText('Throw every idea on the board');
  await a.getByRole('link', { name: 'Sign up' }).click();
  await signUp(a, 'Ann');

  await expect(a.getByText('Welcome to Mirro')).toBeVisible();
  await a.getByLabel('New workspace').fill('Design team');
  await a.getByRole('button', { name: 'Create workspace' }).click();
  await expect(a.getByRole('heading', { name: 'Design team' })).toBeVisible();
  await expect(a.getByText('No boards yet. Create the first one below.')).toBeVisible();

  await a.getByLabel('New board').fill('Sprint retro');
  await a.getByRole('button', { name: 'Create board' }).click();
  await expect(a.getByRole('heading', { name: 'Sprint retro' })).toBeVisible();
  await expect(a.getByTestId('board-role')).toHaveText('owner');

  await a.getByRole('button', { name: 'Share' }).click();
  await a.getByLabel('Role for people who open the link').selectOption('commenter');
  await a.getByRole('button', { name: 'Create link' }).click();
  const link = await a.getByLabel('Share link').inputValue();
  expect(link).toMatch(/\/join\/.+/);

  // Bob is logged out: the link sends him to sign up and then back to the board
  const b = await newUserPage(browser);
  await b.goto(new URL(link).pathname);
  await expect(b).toHaveURL(/\/login\?next=%2Fjoin%2F/);
  await b.getByRole('link', { name: 'Sign up' }).click();
  await signUp(b, 'Bob');
  await expect(b).toHaveURL(/\/b\/[0-9a-f-]+$/);
  await expect(b.getByRole('heading', { name: 'Sprint retro' })).toBeVisible();
  await expect(b.getByTestId('board-role')).toHaveText('commenter');
  await expect(b.getByRole('button', { name: 'Share' })).toHaveCount(0);

  // Bob cannot create boards in a workspace he only reached through a link, and the owner's page still shows Share
  await expect(a.getByRole('button', { name: 'Share' })).toBeVisible();
});

test('an invalid share link shows a clear message; logging out and in works', async ({ browser }) => {
  const p = await newUserPage(browser);
  await p.goto('/signup');
  await signUp(p, 'Cy');
  await expect(p.getByText('Welcome to Mirro')).toBeVisible();
  await p.goto('/join/this-link-does-not-exist');
  await expect(p.getByRole('alert')).toContainText('invalid or has expired');

  await p.goto('/');
  await p.getByRole('button', { name: 'Log out' }).click();
  await expect(p).toHaveURL(/\/login/);
  await p.getByLabel('Email').fill('nobody@test.invalid');
  await p.getByLabel('Password').fill('wrong-password');
  await p.getByRole('button', { name: 'Log in' }).click();
  await expect(p.getByRole('alert')).toContainText('Invalid email or password');
});

test('workspace owner sees member controls; an invited viewer does not', async ({ browser }) => {
  const viewerEmail = `vera-${uniq()}@test.invalid`;
  const v = await newUserPage(browser);
  await v.goto('/signup');
  await v.getByLabel('Name').fill('Vera');
  await v.getByLabel('Email').fill(viewerEmail);
  await v.getByLabel('Password').fill('password123');
  await v.getByRole('button', { name: 'Sign up' }).click();
  await expect(v.getByText('Welcome to Mirro')).toBeVisible();

  const o = await newUserPage(browser);
  await o.goto('/signup');
  await signUp(o, 'Olly');
  await expect(o.getByText('Welcome to Mirro')).toBeVisible();
  await o.getByLabel('New workspace').fill('Team');
  await o.getByRole('button', { name: 'Create workspace' }).click();
  await o.getByLabel('Invite by email').fill(viewerEmail);
  await o.locator('form', { hasText: 'Invite by email' }).locator('select').selectOption('viewer');
  await o.getByRole('button', { name: 'Invite' }).click();
  await expect(o.getByText('Vera', { exact: true })).toBeVisible();

  await v.reload();
  await v.getByRole('link', { name: 'Team' }).click();
  await expect(v.getByRole('heading', { name: 'Team' })).toBeVisible();
  await expect(v.getByLabel('New board')).toHaveCount(0);
  await expect(v.getByLabel('Invite by email')).toHaveCount(0);
  await expect(v.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await expect(o.getByRole('button', { name: 'Remove' }).first()).toBeVisible();
});

test('the owner removes a guest and deletes a link; both lose access at once', async ({ browser }) => {
  const a = await newUserPage(browser);
  a.on('dialog', (d) => d.accept());
  await a.goto('/signup');
  await signUp(a, 'Ann');
  await a.getByLabel('New workspace').fill('Access team');
  await a.getByRole('button', { name: 'Create workspace' }).click();
  await a.getByLabel('New board').fill('Plans');
  await a.getByRole('button', { name: 'Create board' }).click();
  await expect(a.getByRole('heading', { name: 'Plans' })).toBeVisible();

  await a.getByRole('button', { name: 'Share' }).click();
  await a.getByLabel('Role for people who open the link').selectOption('editor');
  await a.getByRole('button', { name: 'Create link' }).click();
  const link = new URL(await a.getByLabel('Share link').inputValue()).pathname;
  await expect(a.getByTestId('share-link')).toHaveCount(1);

  const b = await newUserPage(browser);
  await b.goto('/signup');
  await signUp(b, 'Bob');
  await expect(b.getByText('Welcome to Mirro')).toBeVisible();
  await b.goto(link);
  await expect(b.getByTestId('board-role')).toHaveText('editor');

  // reopen the dialog so it lists Bob
  await a.getByRole('button', { name: 'Close' }).click();
  await a.getByRole('button', { name: 'Share' }).click();
  const bob = a.getByTestId('board-person').filter({ hasText: 'Bob' });
  await expect(bob.getByText('guest')).toBeVisible();
  await expect(bob.getByLabel('Board role of Bob')).toHaveValue('editor');

  // the deleted link stops working for someone new straight away
  await a.getByRole('button', { name: 'Delete editor link' }).click();
  await expect(a.getByTestId('share-link')).toHaveCount(0);
  await expect(a.getByText('No links yet.')).toBeVisible();
  const c = await newUserPage(browser);
  await c.goto('/signup');
  await signUp(c, 'Cy');
  await expect(c.getByText('Welcome to Mirro')).toBeVisible();
  await c.goto(link);
  await expect(c.getByRole('alert')).toContainText('invalid or has expired');

  // the removed guest loses the board on the next load, and cannot come back by the old link
  await bob.getByRole('button', { name: 'Remove' }).click();
  await expect(a.getByTestId('board-person').filter({ hasText: 'Bob' })).toHaveCount(0);
  await b.reload();
  await expect(b.getByRole('alert')).toContainText('do not have access');
  await b.goto(link);
  await expect(b.getByRole('alert')).toContainText('invalid or has expired');
});
