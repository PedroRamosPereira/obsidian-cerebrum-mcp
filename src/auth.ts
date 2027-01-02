export type AuthRole = "rw" | "ro" | null;

export const READ_ONLY_ERROR = "Acesso negado: token somente leitura (MCP_TOKEN_RO) não permite escrita.";

type TimingSafeSubtle = SubtleCrypto & {
  timingSafeEqual?: (a: ArrayBufferView | ArrayBuffer, b: ArrayBufferView | ArrayBuffer) => boolean;
};

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.byteLength !== y.byteLength) return false;
  const subtle = crypto.subtle as TimingSafeSubtle;
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(x, y);
  }
  let diff = 0;
  for (let i = 0; i < x.byteLength; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export function authenticate(
  authHeader: string | null,
  tokens: { MCP_TOKEN?: string; MCP_TOKEN_RO?: string },
): AuthRole {
  if (!authHeader) return null;
  // sem o secret cadastrado, "Bearer undefined" passaria: um token ausente nunca vale
  const isRW = Boolean(tokens.MCP_TOKEN) && constantTimeEqual(authHeader, `Bearer ${tokens.MCP_TOKEN}`);
  const isRO = Boolean(tokens.MCP_TOKEN_RO) && constantTimeEqual(authHeader, `Bearer ${tokens.MCP_TOKEN_RO}`);
  if (isRW) return "rw";
  if (isRO) return "ro";
  return null;
}
