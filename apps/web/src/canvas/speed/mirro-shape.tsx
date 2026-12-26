// one light shape class for stickies, rects, ellipses and text.
// tldraw's own note, geo and text shapes measure their label in the DOM to get their size (about
// 2.5 ms per label on load). This shape is sized only by the stored w and h, so loading a board
// measures no text. The label is tldraw's PlainTextLabel, so double-click editing still works.
// Frames and connectors stay tldraw's frame and arrow (they need children and bindings).
import { useLayoutEffect, useRef } from 'react';
import {
  BaseBoxShapeUtil,
  DefaultColorStyle,
  DefaultDashStyle,
  DefaultFillStyle,
  DefaultFontStyle,
  DefaultHorizontalAlignStyle,
  DefaultSizeStyle,
  DefaultVerticalAlignStyle,
  Ellipse2d,
  Geometry2d,
  HTMLContainer,
  PlainTextLabel,
  RecordProps,
  Rectangle2d,
  T,
  TLDefaultColorStyle,
  TLDefaultDashStyle,
  TLDefaultFillStyle,
  TLDefaultFontStyle,
  TLDefaultHorizontalAlignStyle,
  TLDefaultSizeStyle,
  TLDefaultVerticalAlignStyle,
  TLResizeInfo,
  SvgExportContext,
  TLShape,
  getColorValue,
  DefaultFontFaces,
  resizeBox,
  resizeScaled,
  useValue,
} from 'tldraw';
import { ignoreWhileTyping, typistOf } from '../typing';
import { farTitle } from './far-view';

export const MIRRO_SHAPE = 'mirro';
export const MIRRO_KINDS = ['sticky', 'rect', 'ellipse', 'text'] as const;
export type MirroKind = (typeof MIRRO_KINDS)[number];

export type MirroShapeProps = { kind: MirroKind; w: number; h: number; text: string; color: TLDefaultColorStyle;
  dash: TLDefaultDashStyle; fill: TLDefaultFillStyle; size: TLDefaultSizeStyle; font: TLDefaultFontStyle;
  align: TLDefaultHorizontalAlignStyle; verticalAlign: TLDefaultVerticalAlignStyle; scale: number;
};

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
    // the same style settings as tldraw's own shapes, so the style panel offers them here too
    dash: DefaultDashStyle,
    fill: DefaultFillStyle,
    size: DefaultSizeStyle,
    font: DefaultFontStyle,
    align: DefaultHorizontalAlignStyle,
    verticalAlign: DefaultVerticalAlignStyle,
    scale: T.nonZeroNumber, // text only
  };

  getDefaultProps(): MirroShapeProps {
    return { kind: 'rect', w: 200, h: 200, text: '', color: 'black', dash: 'draw', fill: 'none', size: 'm', font: 'draw', align: 'middle', verticalAlign: 'middle', scale: 1 };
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

  override hideRotateHandle() {
    return true;
  }

  override canEdit(shape: MirroShape) {
    return !typistOf(this.editor, shape.id);
  }

  override onDoubleClick(shape: MirroShape) {
    return ignoreWhileTyping(this.editor, shape);
  }

  override getText(shape: MirroShape) {
    return shape.props.text;
  }

  // the hand-drawn font is always loaded; the others only when a shape uses them
  override getFontFaces(shape: MirroShape) {
    const { font } = shape.props;
    return font === 'draw' ? [] : [DefaultFontFaces[`tldraw_${font}`].normal.normal];
  }

  override onResize(shape: MirroShape, info: TLResizeInfo<MirroShape>) {
    if (shape.props.kind !== 'text' || info.handle === 'left' || info.handle === 'right') return resizeBox(shape, info);
    // like tldraw's own text: any other handle makes the letters bigger or smaller
    const first = info.initialShape.props;
    const next = resizeScaled(shape, info);
    const ratio = next.props.scale / first.scale;
    return { ...next, props: { scale: next.props.scale, w: first.w * ratio, h: first.h * ratio } };
  }

  override async toSvg(shape: MirroShape, ctx: SvgExportContext) {
    return (await import('./to-svg')).mirroToSvg(this.editor, shape, ctx);
  }

  override component(shape: MirroShape) {
    return <DrawWhenSeen shape={shape} util={this} />;
  }
}

// the same sizes as tldraw's own shapes, in px
export const BORDER = { s: 2, m: 3.5, l: 5, xl: 10 };
export const LABEL_SIZE = { s: 18, m: 22, l: 26, xl: 32 };
export const PADDING = 12;
export const TEXT_SIZE = { s: 18, m: 24, l: 36, xl: 44 };

function background(fill: TLDefaultFillStyle, tint: string, solid: string): string | undefined {
  if (fill === 'none') return undefined;
  if (fill === 'semi') return 'var(--tl-color-panel, #fff)';
  if (fill === 'solid') return tint;
  if (fill === 'fill') return solid;
  return `repeating-linear-gradient(-45deg, ${solid} 0 1.5px, ${tint} 1.5px 7px)`;
}

// A big board has thousands of objects and a few on the screen. The others hold only their text until they
// come into view for the first time; from then on they stay drawn.
function DrawWhenSeen({ shape, util }: { shape: MirroShape; util: MirroShapeUtil }) {
  const { editor } = util;
  const seen = useRef(false);
  const near = useValue('mirro seen', () => seen.current || !editor.getCulledShapes().has(shape.id), [editor, shape.id]);
  if (near) seen.current = true;
  return near ? <MirroShapeView shape={shape} util={util} /> : <span hidden>{shape.props.text}</span>;
}

function MirroShapeView({ shape, util }: { shape: MirroShape; util: MirroShapeUtil }) {
  const { editor } = util;
  const { kind, w, h, text, color, dash, fill, size, font, align, verticalAlign, scale } = shape.props;
  const colors = useValue('mirro colors', () => editor.getCurrentTheme().colors[editor.getColorMode()], [editor]);
  const isSelected = useValue('mirro selected', () => editor.getOnlySelectedShapeId() === shape.id, [editor, shape.id]);
  const isEditing = useValue('mirro editing', () => editor.getEditingShapeId() === shape.id, [editor, shape.id]);
  const root = useRef<HTMLDivElement>(null);
  // PlainTextLabel does not move the focus into its text box by itself here, so typing would do nothing.
  // Done at once, so that no letter is lost. The canvas takes the focus back during the same double click, so
  // for a moment every such change is answered. A double click on a word also selects it, and typing would
  // then replace it: hence the check on the next frame.
  useLayoutEffect(() => {
    if (!isEditing) return;
    const toText = () => {
      const input = root.current?.querySelector('textarea');
      if (!input || (document.activeElement === input && input.selectionStart === input.selectionEnd)) return;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    };
    toText();
    const frame = requestAnimationFrame(toText);
    const container = editor.getContainer();
    const onFocus = (e: FocusEvent) => {
      if (e.target === container && editor.getEditingShapeId() === shape.id) toText();
    };
    container.addEventListener('focusin', onFocus);
    const stop = setTimeout(() => container.removeEventListener('focusin', onFocus), 500);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(stop);
      container.removeEventListener('focusin', onFocus);
    };
  }, [isEditing, editor, shape.id]);
  const solid = getColorValue(colors, color, 'solid');
  const sticky = kind === 'sticky';
  const labelColor = sticky ? getColorValue(colors, color, 'noteText') : solid;
  const boxed = kind === 'rect' || kind === 'ellipse';
  const side = (v: string) => v.replace('-legacy', '') as 'start' | 'middle' | 'end';
  const title = farTitle(text);
  return (
    <HTMLContainer
      className={`mirro-shape mirro-${kind}`}
      data-title={title || undefined}
      style={{
        width: w,
        height: h,
        borderColor: solid,
        ...(boxed && {
          borderWidth: dash === 'none' ? 0 : BORDER[size],
          borderStyle: dash === 'dashed' || dash === 'dotted' ? dash : 'solid',
        }),
        background: sticky ? getColorValue(colors, color, 'noteFill') : boxed ? background(fill, getColorValue(colors, color, 'semi'), getColorValue(colors, color, 'solid')) : undefined,
        // used by the zoomed-out title in speed.css
        ['--mirro-label' as string]: labelColor,
        ['--mirro-side' as string]: side(align) === 'middle' ? 'center' : `flex-${side(align)}`,
        ['--mirro-h' as string]: `${h}px`,
      }}
    >
      <div ref={root} style={{ display: 'contents' }}>
        <PlainTextLabel
          shapeId={shape.id}
          type={MIRRO_SHAPE}
          text={text}
          labelColor={labelColor}
          fontFamily={`var(--tl-font-${font})`}
          fontSize={kind === 'text' ? TEXT_SIZE[size] * scale : LABEL_SIZE[size]}
          lineHeight={1.35}
          textAlign={side(align) === 'middle' ? 'center' : (side(align) as 'start' | 'end')}
          verticalAlign={kind === 'text' ? 'start' : verticalAlign}
          wrap
          isSelected={isSelected}
          padding={kind === 'text' ? 0 : PADDING}
          textWidth={Math.max(1, w - (kind === 'text' ? 0 : 2 * PADDING))}
        />
      </div>
    </HTMLContainer>
  );
}

export const mirroShapeUtils = [MirroShapeUtil];
