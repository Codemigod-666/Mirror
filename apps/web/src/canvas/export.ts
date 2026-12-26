// The whole board as a PNG, SVG or PDF file. Loaded only when somebody exports.
import type { Editor } from 'tldraw';

export type ExportFormat = 'png' | 'svg' | 'pdf';

export async function exportBoard(editor: Editor, format: ExportFormat): Promise<Blob> {
  const ids = [...editor.getCurrentPageShapeIds()];
  if (!ids.length) throw new Error('The board is empty, so there is nothing to export.');
  const common = { background: true, padding: 32, darkMode: false };
  if (format === 'svg') {
    const svg = await editor.getSvgString(ids, common);
    if (!svg) throw new Error('The board could not be exported.');
    return new Blob([svg.svg], { type: 'image/svg+xml' });
  }
  const image = await editor.toImage(ids, { ...common, format: format === 'pdf' ? 'jpeg' : 'png', quality: 0.92, pixelRatio: 2 });
  return format === 'pdf' ? pdfOf(image.blob, image.width, image.height) : image.blob;
}

// One page of the board's own shape, holding one JPEG. Small enough to write by hand, so no PDF library is needed.
export async function pdfOf(jpeg: Blob, width: number, height: number): Promise<Blob> {
  const size = await createImageBitmap(jpeg);
  const data = new Uint8Array(await jpeg.arrayBuffer());
  // px to points; a PDF page may be at most 14,400 points long
  const k = Math.min(0.75, 14400 / Math.max(width, height));
  const [w, h] = [(width * k).toFixed(2), (height * k).toFixed(2)];
  const draw = `q ${w} 0 0 ${h} 0 0 cm /Board Do Q`;
  const parts: (string | Uint8Array)[] = [];
  const offsets: number[] = [];
  let at = 0;
  const put = (x: string | Uint8Array) => {
    parts.push(x);
    at += x.length; // every string here is plain ASCII
  };
  const obj = (n: number, body: string, stream?: string | Uint8Array) => {
    offsets[n] = at;
    put(`${n} 0 obj\n${body}\n`);
    if (stream !== undefined) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };
  put('%PDF-1.4\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Board 5 0 R >> >> /Contents 4 0 R >>`);
  obj(4, `<< /Length ${draw.length} >>`, draw);
  obj(5, `<< /Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>`, data);
  const xref = at;
  put(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}
