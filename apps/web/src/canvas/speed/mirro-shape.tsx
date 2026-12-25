// one light shape class for stickies, rects, ellipses and text.
// tldraw's own note, geo and text shapes measure their label in the DOM to get their size (about
// 2.5 ms per label on load). This shape is sized only by the stored w and h, so loading a board
// measures no text. The label is tldraw's PlainTextLabel, so double-click editing still works.
// Frames and connectors stay tldraw's frame and arrow (they need children and bindings).
import { useEffect, useRef } from 'react';
import {
  BaseBoxShapeUtil,
  DefaultColorStyle,
  Ellipse2d,
  Geometry2d,
  HTMLContainer,
  PlainTextLabel,
  RecordProps,
  Rectangle2d,
  T,
  TLDefaultColorStyle,
  TLResizeInfo,
  TLShape,
  getColorValue,
  resizeBox,
  useValue,
} from 'tldraw';
import { farTitle } from './far-view';

export const MIRRO_SHAPE = 'mirro';
export const MIRRO_KINDS = ['sticky', 'rect', 'ellipse', 'text'] as const;
export type MirroKind = (typeof MIRRO_KINDS)[number];

export type MirroShapeProps = { kind: MirroKind; w: number; h: number; text: string; color: TLDefaultColorStyle };

declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    [MIRRO_SHAPE]: MirroShapeProps;
  }
}

export type MirroShape = TLShape<typeof MIRRO_SHAPE>;

export class MirroShapeUtil extends BaseBoxShapeUtil<MirroShape> {
  static override type = MIRRO_SHAPE;
  static override props: RecordProps<MirroShape> = {
    kind: T.literalEnum(...MIRRO_KINDS),
    w: T.nonZeroNumber,
    h: T.nonZeroNumber,
    text: T.string,
    color: DefaultColorStyle,
  };

  getDefaultProps(): MirroShapeProps {
    return { kind: 'rect', w: 200, h: 200, text: '', color: 'black' };
  }

  override getGeometry(shape: MirroShape): Geometry2d {
    const { w, h, kind } = shape.props;
    return kind === 'ellipse'
      ? new Ellipse2d({ width: w, height: h, isFilled: true })
      : new Rectangle2d({ width: w, height: h, isFilled: true });
  }

  override getIndicatorPath(shape: MirroShape) {
    const { w, h, kind } = shape.props;
    const p = new Path2D();
    if (kind === 'ellipse') p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else p.rect(0, 0, w, h);
    return p;
  }

  override canEdit() {
    return true;
  }

  override getText(shape: MirroShape) {
    return shape.props.text;
  }

  override getFontFaces() {
    return [];
  }

  override onResize(shape: MirroShape, info: TLResizeInfo<MirroShape>) {
    return resizeBox(shape, info);
  }

  override component(shape: MirroShape) {
    return <MirroShapeView shape={shape} util={this} />;
  }
}

function MirroShapeView({ shape, util }: { shape: MirroShape; util: MirroShapeUtil }) {
  const { editor } = util;
  const { kind, w, h, text, color } = shape.props;
  const colors = useValue('mirro colors', () => editor.getCurrentTheme().colors[editor.getColorMode()], [editor]);
  const isSelected = useValue('mirro selected', () => editor.getOnlySelectedShapeId() === shape.id, [editor, shape.id]);
  const isEditing = useValue('mirro editing', () => editor.getEditingShapeId() === shape.id, [editor, shape.id]);
  const root = useRef<HTMLDivElement>(null);
  // PlainTextLabel does not move the focus into its text box by itself here, so typing would do nothing.
  // Done on the next frame: a double click beside the letters gives the focus to the canvas right after
  // editing starts.
  useEffect(() => {
    if (!isEditing) return;
    const frame = requestAnimationFrame(() => {
      const input = root.current?.querySelector('textarea');
      if (!input || document.activeElement === input) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [isEditing]);
  const solid = getColorValue(colors, color, 'solid');
  const sticky = kind === 'sticky';
  const labelColor = sticky ? getColorValue(colors, color, 'noteText') : solid;
  const title = farTitle(text);
  return (
    <HTMLContainer
      className={`mirro-shape mirro-${kind}`}
      data-title={title || undefined}
      style={{
        width: w,
        height: h,
        borderColor: solid,
        background: sticky ? getColorValue(colors, color, 'noteFill') : undefined,
        // used by the zoomed-out title in speed.css
        ['--mirro-label' as string]: labelColor,
        ['--mirro-h' as string]: `${h}px`,
      }}
    >
      <div ref={root} style={{ display: 'contents' }}>
        <PlainTextLabel
          shapeId={shape.id}
          type={MIRRO_SHAPE}
          text={text}
          labelColor={labelColor}
          fontFamily="var(--tl-font-draw)"
          fontSize={kind === 'text' ? 24 : 22}
          lineHeight={1.35}
          textAlign={kind === 'text' ? 'start' : 'center'}
          verticalAlign={kind === 'text' ? 'start' : 'middle'}
          wrap
          isSelected={isSelected}
          padding={kind === 'text' ? 0 : 12}
          textWidth={Math.max(1, w - (kind === 'text' ? 0 : 24))}
        />
      </div>
    </HTMLContainer>
  );
}

export const mirroShapeUtils = [MirroShapeUtil];
