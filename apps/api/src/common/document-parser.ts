import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

export async function extractDocumentText(params: {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
}): Promise<{ text: string; sourceType: 'PDF' | 'DOCX' | 'CSV' | 'TEXT'; rows?: Array<Record<string, unknown>> }> {
  const mime = params.mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  const lowerName = params.fileName.toLowerCase();

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    // Support both pdf-parse v1 default export and v2 PDFParse class gracefully
    const mod = (await import('pdf-parse')) as unknown as {
      default?: (b: Buffer) => Promise<{ text: string }>;
      PDFParse?: new (opts: { data: Buffer }) => { getText: () => Promise<{ text: string }> };
    };
    if (typeof mod.default === 'function') {
      const parsed = await mod.default(params.buffer);
      return { text: (parsed.text ?? '').trim(), sourceType: 'PDF' };
    }
    if (typeof mod.PDFParse === 'function') {
      const parser = new mod.PDFParse({ data: params.buffer });
      const parsed = await parser.getText();
      return { text: (parsed.text ?? '').trim(), sourceType: 'PDF' };
    }
    return { text: params.buffer.toString('utf8').replace(/[^\x20-\x7E\n]/g, ' ').trim(), sourceType: 'PDF' };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx')
  ) {
    const res = await mammoth.extractRawText({ buffer: params.buffer });
    return { text: res.value.trim(), sourceType: 'DOCX' };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'text/csv' ||
    lowerName.endsWith('.xlsx') ||
    lowerName.endsWith('.csv')
  ) {
    const workbook = XLSX.read(params.buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return { text: '', sourceType: 'CSV', rows: [] };
    const sheet = workbook.Sheets[firstSheetName]!;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
    const csvText = XLSX.utils.sheet_to_csv(sheet);
    return { text: csvText.trim(), sourceType: 'CSV', rows };
  }

  return { text: params.buffer.toString('utf8').trim(), sourceType: 'TEXT' };
}
