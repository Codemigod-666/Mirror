// What counts as one step for undo, and input the board cannot keep.
import type { Editor } from 'tldraw';
import type { SyncedBoard } from './board';

export function watchGestures(editor: Editor, board: SyncedBoard, onNotice: (text: string) => void): () => void {
  const container = editor.getContainer();
  const down = () => board.beginStep(true);
  const up = () => board.endPointer();
  const key = (e: KeyboardEvent) => {
    const typing = !!editor.getEditingShapeId() || (e.target as HTMLElement).matches?.('input, textarea, [contenteditable="true"]');
    if (typing) {
      // only plain text is stored: bold, italic, underline and code would show on this screen only
      if (editor.getEditingShapeId() && (e.ctrlKey || e.metaKey) && !e.altKey && /^[biue]$/i.test(e.key)) {
        e.preventDefault();
        e.stopPropagation();
      }
    } else if (!e.repeat && !/^(Control|Shift|Alt|Meta)$/.test(e.key)) board.beginStep(false);
  };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  container.addEventListener('keydown', key, true);

  // a pasted address becomes text; pictures and other files are refused with a message
  editor.registerExternalContentHandler('url', ({ url, point }) => editor.putExternalContent({ type: 'text', text: url, point }));
  editor.registerExternalContentHandler('files', () => onNotice('Pictures and files cannot be added to a board.'));
  return () => {
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    container.removeEventListener('keydown', key, true);
  };
}
