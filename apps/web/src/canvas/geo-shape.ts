import { ignoreWhileTyping, typistOf } from './typing';
import { GeoShapeUtil, NoteShapeUtil, TextShapeUtil, type Geometry2d, type Group2d, type TLGeoShape, type TLNoteShape, type TLTextShape } from 'tldraw';

// tldraw lets clicks pass through a shape without a fill, so the person who drew a rectangle could
// only move it by its edge or its text, while everybody else (light shapes) could take it anywhere.
export class SolidGeoShapeUtil extends GeoShapeUtil {
  // someone else is typing in it
  override canEdit(shape: TLGeoShape) {
    return !typistOf(this.editor, shape.id) && super.canEdit(shape);
  }
  override onDoubleClick(shape: TLGeoShape) {
    return (ignoreWhileTyping(this.editor, shape) as ReturnType<GeoShapeUtil['onDoubleClick']>) ?? super.onDoubleClick(shape);
  }

  // After someone else's change the stored height already includes the room for the label; tldraw would
  // add that room once more.
  override onBeforeUpdate(prev: TLGeoShape, next: TLGeoShape) {
    const out = super.onBeforeUpdate(prev, next) as TLGeoShape | undefined;
    if (!out || out.props.h === prev.props.h) return out;
    const growY = Math.max(0, prev.props.h + out.props.growY - out.props.h);
    return out.props.growY ? { ...out, props: { ...out.props, growY } } : out;
  }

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
  override canEdit(shape: TLNoteShape) {
    return !typistOf(this.editor, shape.id) && super.canEdit(shape);
  }
  override onDoubleClick(shape: TLNoteShape) {
    return ignoreWhileTyping(this.editor, shape);
  }
  override hideRotateHandle() {
    return true;
  }
}
class StraightTextShapeUtil extends TextShapeUtil {
  override canEdit(shape: TLTextShape) {
    return !typistOf(this.editor, shape.id) && super.canEdit(shape);
  }
  override onDoubleClick(shape: TLTextShape) {
    return ignoreWhileTyping(this.editor, shape);
  }
  override hideRotateHandle() {
    return true;
  }
}
export const ownShapeUtils = [SolidGeoShapeUtil, StraightNoteShapeUtil, StraightTextShapeUtil];
