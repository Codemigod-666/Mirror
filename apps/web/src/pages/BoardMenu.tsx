import { useEffect, useRef, useState } from 'react';
import type { CanvasHandle, ExportFormat, TemplateName } from '../canvas/handle';

// Things used now and then: templates (for people who can edit) and exports (for everybody).
export function BoardMenu({ title, canvas, canEdit, onNotice }: { title: string; canvas: CanvasHandle | null; canEdit: boolean; onNotice: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  const add = (name: TemplateName) => {
    setOpen(false);
    if (canvas?.addTemplate(name)) onNotice('Template added. Ctrl+Z removes it.');
  };
  const save = async (format: ExportFormat) => {
    setOpen(false);
    setBusy(true);
    try {
      const url = URL.createObjectURL(await canvas!.exportAs(format));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${title.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'board'}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      onNotice(e instanceof Error && e.message ? e.message : 'The board could not be exported.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="board-menu" ref={root}>
      <button ref={button} aria-expanded={open} aria-controls="board-menu" disabled={!canvas || busy} onClick={() => setOpen((o) => !o)}>{busy ? 'Exporting…' : 'Tools'}</button>
      {open && (
        <div id="board-menu" className="board-menu-list" role="group" aria-label="Templates and export">
          {canEdit && (
            <>
              <p className="small muted">Add a template</p>
              <button className="ghost" onClick={() => add('retro')}>Retrospective</button>
              <button className="ghost" onClick={() => add('journey')}>User journey</button>
            </>
          )}
          <p className="small muted">Export the board</p>
          <button className="ghost" onClick={() => void save('png')}>Picture (PNG)</button>
          <button className="ghost" onClick={() => void save('svg')}>Drawing (SVG)</button>
          <button className="ghost" onClick={() => void save('pdf')}>Document (PDF)</button>
        </div>
      )}
    </div>
  );
}
