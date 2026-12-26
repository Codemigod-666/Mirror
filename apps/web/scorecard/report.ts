// A one-page result for people: scorecard-report.html, one line per scoring row.
import { writeFileSync } from 'node:fs';
import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

const CHECKS: Record<string, string> = {
  Permissions: 'All four roles, allowed and refused, through the test hooks and in the browser. No login and people from other boards are refused.',
  Canvas: 'A person makes all six object types, types, moves, resizes, deletes, undoes, redoes, pans and zooms. A second person sees it.',
  Realtime: '180 objects from the API, 60 of them while six browsers draw together. Every browser ends with the same 210 objects.',
  'Offline and history': 'Two people work without a connection and both keep their work. An older version is restored for everyone.',
  Comments: 'A mention rings the bell of the other person, opens the comment, and gets a reply.',
  AI: 'Themes, a diagram and a summary by the real AI. Each one is undone by a second editor and leaves nothing behind.',
  Speed: 'A board with 2,000 objects, opened with an empty cache, then panned. Depends on the computer and the distance to the server.',
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export default class ScorecardReport implements Reporter {
  private rows = new Map<string, { result: TestResult; line: number }>();
  private url = '';

  onBegin(config: FullConfig) {
    this.url = config.projects[0]?.use.baseURL ?? '';
  }

  onTestEnd(test: TestCase, result: TestResult) {
    this.rows.set(test.title, { result, line: test.location.line });
  }

  onEnd(_result: FullResult) {
    const rows = [...this.rows].sort((a, b) => a[1].line - b[1].line);
    const passed = rows.filter(([, r]) => r.result.status === 'passed').length;
    const body = rows.map(([title, { result }]) => {
      const [, name = title, points = ''] = /^(.+?) \((\d+)\)/.exec(title) ?? [];
      const ok = result.status === 'passed';
      const measured = result.annotations.filter((a) => a.type === 'measured').map((a) => `<br><b>${esc(a.description ?? '')}</b>`).join('');
      const problem = ok ? '' : `<br><span class="bad">${esc((result.error?.message ?? result.status).replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0]!)}</span>`;
      return `<tr><td><b>${esc(name)}</b></td><td>${points}</td><td>${esc(CHECKS[name] ?? title)}${measured}${problem}</td><td class="${ok ? 'good' : 'bad'}">${ok ? 'Pass' : 'Fail'}</td><td>${Math.round(result.duration / 1000)} s</td></tr>`;
    });
    const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mirro scorecard</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1f2937}table{border-collapse:collapse;width:100%}td,th{text-align:left;vertical-align:top;padding:.7rem .6rem;border-bottom:1px solid #d1d5db}.good{color:#166534;font-weight:700}.bad{color:#b91c1c;font-weight:600}</style>
<h1>Mirro scorecard: ${passed} of ${rows.length} pass</h1><p>${esc(this.url)}, ${new Date().toUTCString()}</p>
<table><tr><th>Area</th><th>Points</th><th>What was checked</th><th>Result</th><th>Time</th></tr>${body.join('\n')}</table></html>`;
    writeFileSync('scorecard-report.html', page);
    console.log('\nReport: apps/web/scorecard-report.html');
  }
}
