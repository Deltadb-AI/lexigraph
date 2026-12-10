const CJK_RE = /[\u3400-\u9fff]/;

/** Normalize text into Latin words + CJK unigrams/bigrams for FTS5. */
export function tokenize(input: string): string[] {
  const text = String(input || '').normalize('NFKC').toLowerCase();
  const out: string[] = [];
  let latin = '';
  let cjk: string[] = [];

  const flushLatin = () => {
    if (latin) {
      out.push(latin);
      latin = '';
    }
  };
  const flushCjk = () => {
    if (!cjk.length) return;
    if (cjk.length === 1) out.push(cjk[0]);
    else for (let i = 0; i < cjk.length - 1; i++) out.push(cjk[i] + cjk[i + 1]);
    cjk = [];
  };

  for (const ch of text) {
    if (CJK_RE.test(ch)) {
      flushLatin();
      cjk.push(ch);
      continue;
    }
    flushCjk();
    if (/[a-z0-9_]/.test(ch)) latin += ch;
    else flushLatin();
  }
  flushCjk();
  flushLatin();
  return out;
}

export function tokenText(input: string): string {
  return tokenize(input).join(' ');
}

export function ftsQuery(input: string): string {
  const tokens = [...new Set(tokenize(input))];
  if (!tokens.length) return '';
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' AND ');
}
