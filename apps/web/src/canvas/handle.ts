// What the rest of the page may ask of the canvas, without loading the canvas library itself.
import type { ExportFormat } from './export';
import type { TemplateName } from './templates';
export type { ExportFormat, TemplateName };

export type CanvasHandle = {
  // selects one object and moves it into view; false when it is not on the board
  show(objectId: string): Promise<boolean>;
  clearSelection(): void;
  // adds a ready-made board as one edit; false when this user may not edit
  addTemplate(name: TemplateName): boolean;
  exportAs(format: ExportFormat): Promise<Blob>;
};
export type CanvasPins = { counts: Map<string, number>; onOpen: (objectId: string) => void };
