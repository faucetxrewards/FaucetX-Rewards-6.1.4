const INTERNAL_SECRET_HEADER = "x-faucetx-internal-secret";

export async function hasValidInternalServiceSecret(
  request: Request,
  expectedSecret: string | undefined,
): Promise<boolean> {
  const suppliedSecret = request.headers.get(INTERNAL_SECRET_HEADER);
  if (
    !expectedSecret?.trim() ||
    !suppliedSecret?.trim() ||
    expectedSecret.length > 4096 ||
    suppliedSecret.length > 4096
  ) return false;

  const encoder = new TextEncoder();
  const [expectedDigest, suppliedDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expectedSecret)),
    crypto.subtle.digest("SHA-256", encoder.encode(suppliedSecret)),
  ]);
  const expectedBytes = new Uint8Array(expectedDigest);
  const suppliedBytes = new Uint8Array(suppliedDigest);
  let difference = 0;
  for (let index = 0; index < expectedBytes.length; index += 1) {
    difference |= expectedBytes[index]! ^ suppliedBytes[index]!;
  }
  return difference === 0;
}
