// What the rest of the page may ask of the canvas, without loading the canvas library itself.
export type CanvasHandle = {
  // selects one object and moves it into view; false when it is not on the board
  show(objectId: string): Promise<boolean>;
  clearSelection(): void;
};
export type CanvasPins = { counts: Map<string, number>; onOpen: (objectId: string) => void };
