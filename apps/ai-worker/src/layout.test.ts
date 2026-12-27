import assert from 'node:assert/strict';
import test from 'node:test';
import { summaryEdit } from './layout.js';

test('a long summary gets enough room, so no text lies under the notes', () => {
  const sentence = 'Users report slow login, missing login codes and prices without tax. ';
  for (const [length, count] of [[1, 1], [4, 8], [8, 4], [28, 15], [6, 0]] as const) {
    const summary = sentence.repeat(length).trim();
    const { create } = summaryEdit({ summary, actions: Array(count).fill('Do it') }, { x: 100, y: 50 });
    const [frame, text, ...notes] = create as [typeof create[0], typeof create[0], ...typeof create];
    // the canvas fits about 12 units per letter and draws lines 32.4 high
    assert.ok(text.h >= Math.ceil((summary.length * 12) / text.w) * 32.4, `${length} sentences fit in ${text.h}`);
    for (const n of notes) assert.ok(n.y >= text.y + text.h, 'a note starts below the text');
    for (const o of [text, ...notes]) assert.ok(o.x + o.w <= frame.x + frame.w && o.y + o.h <= frame.y + frame.h, 'inside the frame');
  }
});
