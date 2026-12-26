import {
  DefaultDashStyle, DefaultFillStyle, DefaultStylePanel, DefaultVerticalAlignStyle, GeoShapeGeoStyle, ReadonlySharedStyleMap,
  useEditor, useRelevantStyles, useValue, type StyleProp, type TLUiStylePanelProps,
} from 'tldraw';
import type { MirroShape } from './speed/mirro-shape';

// One light shape class stands for sticky notes, boxes and text, so tldraw would offer a dashed line for
// a sticky note. This leaves out the settings that no selected shape can show. Other forms than
// rectangle and ellipse are left out as well, because the board cannot store them.
export function StylePanel(props: TLUiStylePanelProps) {
  const editor = useEditor();
  const styles = useRelevantStyles();
  const hidden = useValue('styles without effect', () => {
    const kinds = editor.getSelectedShapes().map((s) => (s.type === 'mirro' ? (s as MirroShape).props.kind : s.type));
    const out: StyleProp<unknown>[] = [GeoShapeGeoStyle];
    if (kinds.length && kinds.every((k) => k === 'sticky' || k === 'text' || k === 'note')) out.push(DefaultDashStyle, DefaultFillStyle);
    if (kinds.length && kinds.every((k) => k === 'text')) out.push(DefaultVerticalAlignStyle);
    return out;
  }, [editor]);
  const shown = styles && new ReadonlySharedStyleMap([...styles.entries()].filter(([s]) => !hidden.includes(s)));
  return <DefaultStylePanel {...props} styles={shown} />;
}
