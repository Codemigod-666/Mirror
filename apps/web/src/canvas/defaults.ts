// The value that a missing field stands for, so that untouched shapes stay small in the document.
// Kept apart from styles.ts because the live connection uses it, and that must not load tldraw.
import type { BoardObject } from './doc';

export const DEFAULTS = {
  dash: 'draw', fill: 'none', size: 'm', font: 'draw', align: 'middle', valign: 'middle', headStart: 'none', headEnd: 'arrow', route: 'arc',
} as const;

export function isDefault(o: BoardObject, field: string, value: unknown): boolean {
  if (field === 'opacity' || field === 'scale') return value === 1;
  if (field === 'bend') return value === 0;
  if (field === 'align' && o.type === 'text') return value === 'start';
  return field in DEFAULTS && DEFAULTS[field as keyof typeof DEFAULTS] === value;
}
