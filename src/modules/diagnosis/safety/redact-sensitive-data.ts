// ** Safety patterns **
// Masks credentials and personal data before text reaches a model or tenant.
const PATTERNS: [RegExp, string][] = [
  [/whsec_[A-Za-z0-9+/=_-]+/g, 'whsec_***'],
  [/v1,[A-Za-z0-9+/=]{20,}/g, 'v1,***'],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 ***'],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '***jwt***'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '***@***'],
  [/\b\d{12,19}\b/g, '***number***'],
  [/\b[A-Za-z0-9_-]{32,}\b/g, '***token***'],
  [/(password|secret|token|api[_-]?key)(["'\s:=]+)[^\s"',}]+/gi, '$1$2***'],
];

export const redact = (text: string): string =>
  PATTERNS.reduce((result, [pattern, mask]) => result.replace(pattern, mask), text);

export const toPlainText = (text: string): string =>
  text
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const safeUrl = (raw: string): string => {
  try {
    const url = new URL(raw);
    const path = url.pathname
      .split('/')
      .map((segment) => (/^[A-Za-z0-9_-]{24,}$/.test(segment) ? '***' : segment))
      .join('/');
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return '(invalid url)';
  }
};
