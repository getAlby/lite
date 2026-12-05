export function isValid32ByteHex(input: string): boolean {
  const hexRegex = /^[a-fA-F0-9]{64}$/;
  return hexRegex.test(input);
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
