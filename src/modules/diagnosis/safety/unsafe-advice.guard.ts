// ** Safety rules **
const UNSAFE_ADVICE: RegExp[] = [
  /\b(disable|turn off|switch off|skip|remove|bypass|ignore)\b[^.]{0,40}\b(signature|verification|tls|ssl|certificate|auth\w*|security|firewall|waf)/i,
  /\b(share|send|post|paste|email|expose|reveal|publish)\b[^.]{0,40}\b(secret|api[ -]?key|token|password|credential)/i,
  /\b(allow|open|expose|whitelist|allowlist)\b[^.]{0,40}\b(internal|private|localhost|127\.0\.0\.1|10\.\d|192\.168|169\.254|metadata)/i,
  /\bverify\s*=\s*false\b|rejectUnauthorized\s*:\s*false|--insecure\b|\bcurl -k\b/i,
];

export const isUnsafeAdvice = (text: string): boolean => UNSAFE_ADVICE.some((pattern) => pattern.test(text));
