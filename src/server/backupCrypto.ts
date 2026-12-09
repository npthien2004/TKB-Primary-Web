import crypto from 'node:crypto';
import fs from 'node:fs';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

/**
 * TKB Primary Web – Backup Cryptography Module (Design v2.0)
 *
 * Pure Node.js AEAD encryption using scrypt + AES-256-GCM (NO `openssl enc`).
 *
 * Binary Envelope Format (`TKB1` – 37-byte authenticated header + ciphertext + 16-byte authTag):
 *   Offset  Size  Field
 *   0       4B    Magic ASCII "TKB1"
 *   4       1B    Envelope Version (0x01)
 *   5       1B    KDF ID (0x01 = scrypt)
 *   6       1B    scrypt log2(N) (default 15 => N = 32768)
 *   7       1B    scrypt r (default 8)
 *   8       1B    scrypt p (default 1)
 *   9       16B   Random Salt
 *   25      12B   Random IV / Nonce (96-bit NIST standard for GCM)
 *   37      var   AES-256-GCM Ciphertext (AAD = bytes 0..36)
 *   EOF-16  16B   AES-256-GCM Authentication Tag
 */

export const ENCRYPTED_MAGIC = Buffer.from('TKB1', 'ascii');
export const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);
export const ENVELOPE_VERSION = 0x01;
export const KDF_ID_SCRYPT = 0x01;
export const DEFAULT_SCRYPT_LOG2_N = 15; // N = 32768
export const DEFAULT_SCRYPT_R = 8;
export const DEFAULT_SCRYPT_P = 1;
export const SALT_SIZE = 16;
export const IV_SIZE = 12;
export const ENVELOPE_HEADER_SIZE = 4 + 1 + 1 + 3 + SALT_SIZE + IV_SIZE; // 37 bytes
export const AUTH_TAG_SIZE = 16;
export const KEY_SIZE = 32; // 256-bit

const MIN_PASSPHRASE_LENGTH = 8;
const MAX_SCRYPT_MEM = 64 * 1024 * 1024; // 64 MB

export interface EnvelopeHeader {
  version: number;
  kdfId: number;
  log2N: number;
  r: number;
  p: number;
  salt: Buffer;
  iv: Buffer;
  rawHeader: Buffer;
}

export function isEncryptedEnvelopeHeader(buf: Buffer): boolean {
  return buf.length >= ENCRYPTED_MAGIC.length && buf.subarray(0, 4).equals(ENCRYPTED_MAGIC);
}

export function isGzipHeader(buf: Buffer): boolean {
  return buf.length >= GZIP_MAGIC.length && buf[0] === GZIP_MAGIC[0] && buf[1] === GZIP_MAGIC[1];
}

export async function detectBackupFileKind(
  filePath: string
): Promise<'encrypted' | 'gzip' | 'unknown'> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(4);
    const { bytesRead } = await fh.read(buf, 0, 4, 0);
    if (bytesRead < 2) return 'unknown';
    if (bytesRead >= 4 && isEncryptedEnvelopeHeader(buf)) return 'encrypted';
    if (isGzipHeader(buf)) return 'gzip';
    return 'unknown';
  } finally {
    await fh.close();
  }
}

export function buildEnvelopeHeader(
  salt: Buffer,
  iv: Buffer,
  log2N = DEFAULT_SCRYPT_LOG2_N,
  r = DEFAULT_SCRYPT_R,
  p = DEFAULT_SCRYPT_P
): Buffer {
  const header = Buffer.alloc(ENVELOPE_HEADER_SIZE);
  ENCRYPTED_MAGIC.copy(header, 0);
  header[4] = ENVELOPE_VERSION;
  header[5] = KDF_ID_SCRYPT;
  header[6] = log2N;
  header[7] = r;
  header[8] = p;
  salt.copy(header, 9);
  iv.copy(header, 25);
  return header;
}

export function parseEnvelopeHeader(header: Buffer): EnvelopeHeader {
  if (header.length < ENVELOPE_HEADER_SIZE) {
    throw new Error('Tệp mã hóa không hợp lệ: phần header bị thiếu.');
  }
  if (!isEncryptedEnvelopeHeader(header)) {
    throw new Error('Tệp không đúng định dạng mã hóa TKB1.');
  }
  const version = header[4];
  if (version !== ENVELOPE_VERSION) {
    throw new Error(`Phiên bản mã hóa không được hỗ trợ (v${version}).`);
  }
  const kdfId = header[5];
  if (kdfId !== KDF_ID_SCRYPT) {
    throw new Error(`Thuật toán dẫn xuất khóa không được hỗ trợ (id=${kdfId}).`);
  }
  const log2N = header[6];
  const r = header[7];
  const p = header[8];
  if (log2N < 12 || log2N > 18 || r < 1 || r > 16 || p < 1 || p > 8) {
    throw new Error('Tham số KDF trong tệp mã hóa nằm ngoài giới hạn an toàn.');
  }
  return {
    version,
    kdfId,
    log2N,
    r,
    p,
    salt: Buffer.from(header.subarray(9, 25)),
    iv: Buffer.from(header.subarray(25, 37)),
    rawHeader: Buffer.from(header.subarray(0, ENVELOPE_HEADER_SIZE)),
  };
}

function deriveKeyScrypt(
  passphrase: string,
  salt: Buffer,
  log2N = DEFAULT_SCRYPT_LOG2_N,
  r = DEFAULT_SCRYPT_R,
  p = DEFAULT_SCRYPT_P
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const N = 1 << log2N;
    crypto.scrypt(
      Buffer.from(passphrase, 'utf8'),
      salt,
      KEY_SIZE,
      { N, r, p, maxmem: MAX_SCRYPT_MEM },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      }
    );
  });
}

export function validatePassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `Mật khẩu mã hóa phải có tối thiểu ${MIN_PASSPHRASE_LENGTH} ký tự.`
    );
  }
}

export function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a.trim().toLowerCase(), 'utf8');
  const bufB = Buffer.from(b.trim().toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function sha256File(filePath: string): Promise<{ sha256: string; sizeBytes: number }> {
  const hash = crypto.createHash('sha256');
  let sizeBytes = 0;
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      sizeBytes += buf.length;
      hash.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve());
  });
  return { sha256: hash.digest('hex'), sizeBytes };
}

/**
 * Streams `inputPath` -> AES-256-GCM encrypted `outputPath` using TKB1 binary envelope.
 * Never logs or persists passphrase; zeros derived key in `finally`.
 */
export async function encryptFileStream(
  inputPath: string,
  outputPath: string,
  passphrase: string
): Promise<{ sizeBytes: number; sha256: string }> {
  validatePassphrase(passphrase);

  const salt = crypto.randomBytes(SALT_SIZE);
  const iv = crypto.randomBytes(IV_SIZE);
  const header = buildEnvelopeHeader(salt, iv);
  const key = await deriveKeyScrypt(passphrase, salt);

  const outHash = crypto.createHash('sha256');
  let sizeBytes = 0;

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(header);

    let headerPushed = false;
    const envelopeTransform = new Transform({
      transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
        try {
          if (!headerPushed) {
            headerPushed = true;
            outHash.update(header);
            sizeBytes += header.length;
            this.push(header);
          }
          const encrypted = cipher.update(chunk);
          if (encrypted.length > 0) {
            outHash.update(encrypted);
            sizeBytes += encrypted.length;
            this.push(encrypted);
          }
          cb();
        } catch (err) {
          cb(err as Error);
        }
      },
      flush(cb: TransformCallback) {
        try {
          if (!headerPushed) {
            headerPushed = true;
            outHash.update(header);
            sizeBytes += header.length;
            this.push(header);
          }
          const finalChunk = cipher.final();
          if (finalChunk.length > 0) {
            outHash.update(finalChunk);
            sizeBytes += finalChunk.length;
            this.push(finalChunk);
          }
          const authTag = cipher.getAuthTag();
          outHash.update(authTag);
          sizeBytes += authTag.length;
          this.push(authTag);
          cb();
        } catch (err) {
          cb(err as Error);
        }
      },
    });

    await pipeline(
      fs.createReadStream(inputPath),
      envelopeTransform,
      fs.createWriteStream(outputPath, { mode: 0o600 })
    );

    return {
      sizeBytes,
      sha256: outHash.digest('hex'),
    };
  } catch (err) {
    await fs.promises.unlink(outputPath).catch(() => {});
    throw err;
  } finally {
    key.fill(0);
  }
}

/**
 * Streams AES-256-GCM decryption from `inputPath` -> `outputPath`.
 * Verifies header AAD + trailing 16-byte AEAD authTag.
 * On authentication failure (wrong passphrase or tampered/truncated file),
 * removes partial `outputPath` and throws a clear error.
 */
export async function decryptFileStream(
  inputPath: string,
  outputPath: string,
  passphrase: string
): Promise<{ sizeBytes: number; sha256: string }> {
  if (!passphrase || typeof passphrase !== 'string') {
    throw new Error('Tệp sao lưu đã được mã hóa. Vui lòng nhập mật khẩu giải mã.');
  }

  const stat = await fs.promises.stat(inputPath);
  const minSize = ENVELOPE_HEADER_SIZE + AUTH_TAG_SIZE;
  if (stat.size < minSize) {
    throw new Error('Tệp mã hóa bị hỏng hoặc bị cắt cụt (dung lượng nhỏ hơn tối thiểu).');
  }

  // Read fixed 37-byte header and trailing 16-byte authTag without loading payload into RAM
  const fh = await fs.promises.open(inputPath, 'r');
  let headerBuf: Buffer;
  let authTagBuf: Buffer;
  try {
    headerBuf = Buffer.alloc(ENVELOPE_HEADER_SIZE);
    const hRead = await fh.read(headerBuf, 0, ENVELOPE_HEADER_SIZE, 0);
    if (hRead.bytesRead < ENVELOPE_HEADER_SIZE) {
      throw new Error('Không thể đọc phần header của tệp mã hóa.');
    }

    authTagBuf = Buffer.alloc(AUTH_TAG_SIZE);
    const tRead = await fh.read(authTagBuf, 0, AUTH_TAG_SIZE, stat.size - AUTH_TAG_SIZE);
    if (tRead.bytesRead < AUTH_TAG_SIZE) {
      throw new Error('Không thể đọc mã xác thực AEAD (authTag) cuối tệp.');
    }
  } finally {
    await fh.close();
  }

  const parsed = parseEnvelopeHeader(headerBuf);
  const key = await deriveKeyScrypt(passphrase, parsed.salt, parsed.log2N, parsed.r, parsed.p);

  const outHash = crypto.createHash('sha256');
  let sizeBytes = 0;

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, parsed.iv);
    decipher.setAAD(parsed.rawHeader);
    decipher.setAuthTag(authTagBuf);

    const ciphertextStart = ENVELOPE_HEADER_SIZE;
    const ciphertextEnd = stat.size - AUTH_TAG_SIZE - 1; // inclusive for fs.createReadStream

    const hashTransform = new Transform({
      transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback) {
        sizeBytes += chunk.length;
        outHash.update(chunk);
        cb(null, chunk);
      },
    });

    if (ciphertextEnd < ciphertextStart) {
      // Empty plaintext case
      const finalChunk = decipher.final();
      await fs.promises.writeFile(outputPath, finalChunk, { mode: 0o600 });
      sizeBytes = finalChunk.length;
      outHash.update(finalChunk);
    } else {
      await pipeline(
        fs.createReadStream(inputPath, { start: ciphertextStart, end: ciphertextEnd }),
        decipher,
        hashTransform,
        fs.createWriteStream(outputPath, { mode: 0o600 })
      );
    }

    return {
      sizeBytes,
      sha256: outHash.digest('hex'),
    };
  } catch (err) {
    await fs.promises.unlink(outputPath).catch(() => {});
    const msg = (err as Error)?.message || '';
    if (
      msg.includes('Unsupported state or unable to authenticate data') ||
      msg.includes('bad decrypt')
    ) {
      throw new Error(
        'Giải mã thất bại: Mật khẩu không đúng hoặc tệp sao lưu đã bị sửa đổi/hỏng (xác thực AEAD AES-256-GCM không khớp).'
      );
    }
    throw err;
  } finally {
    key.fill(0);
  }
}

// =========================================================================
// CLI ENTRYPOINT (Used by scripts/pg-backup.sh and scripts/pg-restore-test.sh)
// Reads passphrase ONLY from process.env.BACKUP_PASSPHRASE (never from argv).
// Usage:
//   BACKUP_PASSPHRASE="..." npx tsx src/server/backupCrypto.ts encrypt <in> <out>
//   BACKUP_PASSPHRASE="..." npx tsx src/server/backupCrypto.ts decrypt <in> <out>
// =========================================================================
const isMainModule =
  process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1]);

if (isMainModule) {
  (async () => {
    const [mode, inputPath, outputPath] = process.argv.slice(2);
    const passphrase = process.env.BACKUP_PASSPHRASE || '';
    if (!mode || !inputPath || !outputPath || !['encrypt', 'decrypt'].includes(mode)) {
      console.error('Usage: BACKUP_PASSPHRASE=... npx tsx src/server/backupCrypto.ts <encrypt|decrypt> <input> <output>');
      process.exit(1);
    }
    if (!passphrase) {
      console.error('Error: BACKUP_PASSPHRASE environment variable is required.');
      process.exit(1);
    }
    try {
      if (mode === 'encrypt') {
        const res = await encryptFileStream(inputPath, outputPath, passphrase);
        console.log(JSON.stringify({ ok: true, mode, sizeBytes: res.sizeBytes, sha256: res.sha256 }));
      } else {
        const res = await decryptFileStream(inputPath, outputPath, passphrase);
        console.log(JSON.stringify({ ok: true, mode, sizeBytes: res.sizeBytes, sha256: res.sha256 }));
      }
      process.exit(0);
    } catch (err) {
      console.error('Crypto operation failed:', (err as Error).message);
      process.exit(2);
    }
  })();
}
