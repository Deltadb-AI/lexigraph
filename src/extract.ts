import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const TEXT_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.csv', '.json', '.jsonl', '.xml', '.html', '.htm', '.yaml', '.yml', '.ts', '.js', '.tsx', '.jsx', '.py', '.go', '.rs', '.java', '.sql']);

export const SUPPORTED_EXTENSIONS = new Set([...TEXT_EXTENSIONS, '.pdf', '.docx']);

function decodeHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function contentTypeFor(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.md' || ext === '.markdown') return 'text/markdown';
  if (ext === '.html' || ext === '.htm') return 'text/html';
  if (ext === '.json') return 'application/json';
  if (ext === '.csv') return 'text/csv';
  return 'text/plain';
}

export async function extractText(filePath: string): Promise<string> {
  const ext = extname(filePath).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported file type: ${ext || '(none)'}. Supported: ${[...SUPPORTED_EXTENSIONS].join(', ')}`);
  }
  if (ext === '.pdf') {
    const { extractText: extractPdfText } = await import('unpdf');
    const buffer = await readFile(filePath);
    const result = await extractPdfText(new Uint8Array(buffer), { mergePages: true });
    return String(result.text || '');
  }
  if (ext === '.docx') {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value || '';
  }
  const raw = await readFile(filePath, 'utf8');
  if (ext === '.html' || ext === '.htm') return decodeHtml(raw);
  return raw;
}

export interface TextChunk {
  heading: string;
  text: string;
  tokens: string;
}

const MAX_CHUNK_CHARS = 1_200;
const CHUNK_OVERLAP_CHARS = 120;

export function chunkText(text: string, tokenize: (value: string) => string): TextChunk[] {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const chunks: TextChunk[] = [];
  const headings: string[] = [];
  let buffer: string[] = [];
  let bufferLength = 0;

  const headingOf = () => headings.filter(Boolean).join(' / ');

  const flush = () => {
    const body = buffer.join('\n').trim();
    if (!body) {
      buffer = [];
      bufferLength = 0;
      return;
    }
    let start = 0;
    while (start < body.length) {
      const end = Math.min(body.length, start + MAX_CHUNK_CHARS);
      const slice = body.slice(start, end).trim();
      if (slice) {
        chunks.push({ heading: headingOf(), text: slice, tokens: tokenize(slice) });
      }
      if (end >= body.length) break;
      start = Math.max(end - CHUNK_OVERLAP_CHARS, start + 1);
    }
    buffer = [];
    bufferLength = 0;
  };

  for (const line of lines) {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (match) {
      flush();
      const level = match[1].length;
      headings.length = Math.max(0, level - 1);
      headings[level - 1] = match[2].trim();
      continue;
    }
    if (!line.trim()) {
      if (bufferLength > 0) {
        buffer.push('');
        bufferLength += 1;
      }
      continue;
    }
    if (bufferLength + line.length + 1 > MAX_CHUNK_CHARS) flush();
    buffer.push(line);
    bufferLength += line.length + 1;
  }
  flush();
  return chunks;
}
