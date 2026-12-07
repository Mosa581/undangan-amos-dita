// Hash an admin token for the Script Property ADMIN_TOKEN_HASHES (same format as Code.gs hashKey_).
// The token is read from env ADMIN_TOKEN_PLAIN or stdin, never from argv (shell history).
// Usage:
//   node tools/hash-admin-token.mjs generate          prints a new random 40-char token ONCE
//   ADMIN_TOKEN_PLAIN=... node tools/hash-admin-token.mjs   prints only the hash + sample JSON line
//   echo token | node tools/hash-admin-token.mjs
// Unsalted SHA-256 is acceptable only because tokens are random with >= 32 chars.
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

// Same as Utilities.base64EncodeWebSafe(Utilities.computeDigest(SHA_256, s)): web-safe base64 WITH '=' padding.
export function hashToken(token) {
  return crypto.createHash('sha256').update(token, 'utf8').digest('base64').replace(/\+/g, '-').replace(/\//g, '_');
}

export function generateToken() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(40);
  let out = '';
  for (let i = 0; i < 40; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

async function main() {
  if (process.argv[2] === 'generate') {
    process.stdout.write(generateToken() + '\n');
    return;
  }
  const token = process.env.ADMIN_TOKEN_PLAIN || (process.stdin.isTTY ? '' : await readStdin());
  if (!token) {
    process.stderr.write('Set ADMIN_TOKEN_PLAIN or pipe the token via stdin.\n');
    process.exit(1);
  }
  if (token.length < 32) {
    process.stderr.write('Token must be at least 32 characters.\n');
    process.exit(1);
  }
  const h = hashToken(token);
  process.stdout.write(h + '\n');
  process.stdout.write('ADMIN_TOKEN_HASHES={"nama-admin":"' + h + '"}\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
