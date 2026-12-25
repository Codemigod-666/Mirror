import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Avatar } from '../ui';
import { mentionedIds, type Person } from './model';

// Unsent text per place (object or thread), so selecting something else does not lose it.
const drafts = new Map<string, string>();

type Props = {
  draftKey: string;
  label: string;
  submitLabel: string;
  people: Person[]; // who can be mentioned
  onNeedPeople: () => void; // the list opens: load the newest members
  onSubmit: (body: string, mentions: string[]) => Promise<unknown>;
  onCancel?: () => void;
  autoFocus?: boolean;
};

// A comment box with an @ list. Enter sends, Shift+Enter makes a new line.
export function Composer({ draftKey, label, submitLabel, people, onNeedPeople, onSubmit, onCancel, autoFocus }: Props) {
  const [text, setText] = useState(drafts.get(draftKey) ?? '');
  const [query, setQuery] = useState<{ at: number; q: string } | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = useRef(new Set<string>());
  const input = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const id = useId();

  const change = (value: string) => {
    setText(value);
    if (value) drafts.set(draftKey, value);
    else drafts.delete(draftKey);
  };
  // after a pick, the caret goes behind the inserted name
  useLayoutEffect(() => {
    if (caret.current === null) return;
    input.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text]);

  const matches = query ? people.filter((p) => p.name.toLowerCase().includes(query.q.toLowerCase())).slice(0, 6) : [];
  const listOpen = matches.length > 0;

  const lookForMention = (value: string, pos: number) => {
    // "@" at the start or after a space, then up to 40 characters of a name
    const m = /(?:^|\s)@([^@\n]{0,40})$/.exec(value.slice(0, pos));
    const next = m ? { at: pos - m[1].length - 1, q: m[1] } : null;
    if (next && !query) onNeedPeople();
    setQuery(next);
    setActive(0);
  };
  const pick = (p: Person) => {
    if (!query) return;
    picked.current.add(p.id);
    const before = `${text.slice(0, query.at)}@${p.name} `;
    caret.current = before.length;
    change(before + text.slice(query.at + 1 + query.q.length));
    setQuery(null);
    input.current?.focus();
  };
  const submit = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(body, mentionedIds(body, people, picked.current));
      picked.current.clear();
      change('');
      setQuery(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (listOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        return setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return pick(matches[active]);
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        return setQuery(null);
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'Escape' && onCancel) onCancel();
  };

  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <label htmlFor={`${id}-t`} className="small">{label}</label>
      <div className="composer-box">
        <textarea
          id={`${id}-t`}
          ref={input}
          value={text}
          maxLength={5000}
          readOnly={busy}
          autoFocus={autoFocus}
          placeholder="Write a comment. Type @ to mention someone."
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={`${id}-l`}
          aria-autocomplete="list"
          aria-activedescendant={listOpen ? `${id}-${active}` : undefined}
          onChange={(e) => {
            change(e.target.value);
            lookForMention(e.target.value, e.target.selectionStart);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setQuery(null)}
        />
        {listOpen && (
          <ul id={`${id}-l`} role="listbox" aria-label="People on this board" className="mention-list">
            {matches.map((p, i) => (
              // mousedown, not click: the text box must keep the focus
              <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseEnter={() => setActive(i)}>
                <Avatar name={p.name} id={p.id} />
                {p.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p role="alert" className="error small">{error}</p>}
      <div className="row composer-actions">
        {onCancel && <button type="button" className="sm ghost" onClick={onCancel}>Cancel</button>}
        <button className="sm primary" disabled={busy || !text.trim()}>{busy ? 'Sending…' : submitLabel}</button>
      </div>
    </form>
  );
}
