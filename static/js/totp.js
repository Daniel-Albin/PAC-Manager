// One-time codes (RFC 6238) for accounts that use an authenticator app.

function base32ToBytes(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function parseTotp(value) {
  if (!value) return null;
  let secret = value.trim(), period = 30, digits = 6, algorithm = "SHA-1";
  if (secret.startsWith("otpauth://")) {
    try {
      const url = new URL(secret);
      secret = url.searchParams.get("secret") || "";
      period = Number(url.searchParams.get("period")) || 30;
      digits = Number(url.searchParams.get("digits")) || 6;
      const alg = (url.searchParams.get("algorithm") || "SHA1").toUpperCase();
      algorithm = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" }[alg] || "SHA-1";
    } catch {
      return null;
    }
  }
  const key = base32ToBytes(secret);
  return key.length >= 10 ? { key, period, digits, algorithm } : null;
}

export async function totpCode(config, now = Date.now()) {
  const counter = Math.floor(now / 1000 / config.period);
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setUint32(4, counter);
  new DataView(msg.buffer).setUint32(0, Math.floor(counter / 0x1_0000_0000));
  const key = await crypto.subtle.importKey("raw", config.key, { name: "HMAC", hash: config.algorithm }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = mac[mac.length - 1] & 0xf;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  const code = String(bin % 10 ** config.digits).padStart(config.digits, "0");
  return { code, remaining: config.period - (Math.floor(now / 1000) % config.period), period: config.period };
}
