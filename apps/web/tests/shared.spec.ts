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

test('a board joined by link can be opened again from "Shared with me"', async ({ browser }) => {
  const a = await newUserPage(browser);
  await a.goto('/signup');
  await signUp(a, 'Ann');
  await a.getByLabel('New workspace').fill('Design team');
  await a.getByRole('button', { name: 'Create workspace' }).click();
  await a.getByLabel('New board').fill('Roadmap');
  await a.getByRole('button', { name: 'Create board' }).click();
  await expect(a.getByRole('heading', { name: 'Roadmap' })).toBeVisible();
  await a.getByRole('button', { name: 'Share' }).click();
  await a.getByLabel('Role for people who open the link').selectOption('viewer');
  await a.getByRole('button', { name: 'Create link' }).click();
  const link = await a.getByLabel('Share link').inputValue();

  const b = await newUserPage(browser);
  await b.goto('/signup');
  await signUp(b, 'Bob');
  const shared = b.getByRole('region', { name: 'Shared with me' });
  await expect(shared.getByText('Boards you open from a share link appear here.')).toBeVisible();

  await b.goto(new URL(link).pathname);
  await expect(b.getByRole('heading', { name: 'Roadmap' })).toBeVisible();

  // Bob closes the tab and comes back later through the home page
  await b.goto('/');
  await expect(b.getByText('Welcome to Mirro')).toBeVisible();
  await expect(shared).toContainText('Design team · viewer');
  await shared.getByRole('link', { name: 'Roadmap' }).click();
  await expect(b).toHaveURL(/\/b\/[0-9a-f-]+$/);
  await expect(b.getByRole('heading', { name: 'Roadmap' })).toBeVisible();
  await expect(b.getByTestId('board-role')).toHaveText('viewer');
});

test('a failed /api/me keeps the user logged in; only a 401 logs them out', async ({ browser }) => {
  const p = await newUserPage(browser);
  await p.goto('/signup');
  await signUp(p, 'Cy');
  await expect(p.getByText('Welcome to Mirro')).toBeVisible();
  const token = () => p.evaluate(() => localStorage.getItem('mirro_token'));
  const saved = await token();
  expect(saved).toBeTruthy();

  // the API is restarting: the app offers a retry instead of logging out
  await p.route('**/api/me', (route) => route.fulfill({ status: 503, body: '' }));
  await p.reload();
  await expect(p.getByRole('alert')).toContainText('You are still logged in');
  expect(await token()).toBe(saved);
  await p.getByRole('button', { name: 'Retry' }).click();
  await expect(p.getByRole('alert')).toContainText('You are still logged in');

  // the API is back: a reload opens the home page with the same login
  await p.unroute('**/api/me');
  await p.reload();
  await expect(p.getByText('Welcome to Mirro')).toBeVisible();
  expect(await token()).toBe(saved);

  // a 401 still ends the session
  await p.route('**/api/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Unauthorized"}' }));
  await p.reload();
  // logged out visitors see the front page
  await expect(p.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
  expect(await token()).toBeNull();
});
