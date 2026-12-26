import { GeoShapeUtil, NoteShapeUtil, TextShapeUtil, type Geometry2d, type Group2d, type TLGeoShape } from 'tldraw';

// tldraw lets clicks pass through a shape without a fill, so the person who drew a rectangle could
// only move it by its edge or its text, while everybody else (light shapes) could take it anywhere.
export class SolidGeoShapeUtil extends GeoShapeUtil {
  // the board stores no angle
  override hideRotateHandle() {
    return true;
  }

  override getGeometry(shape: TLGeoShape): Group2d {
    const group = super.getGeometry(shape) as Group2d;
    const body = group.children[0] as Geometry2d | undefined;
    if (body?.isClosed) body.isFilled = true;
    return group;
  }
}

class StraightNoteShapeUtil extends NoteShapeUtil {
  override hideRotateHandle() {
    return true;
  }
}
class StraightTextShapeUtil extends TextShapeUtil {
  override hideRotateHandle() {
    return true;
  }
}
export const ownShapeUtils = [SolidGeoShapeUtil, StraightNoteShapeUtil, StraightTextShapeUtil];
