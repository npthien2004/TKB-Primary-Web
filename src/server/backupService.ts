import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { Pool, PoolClient } from 'pg';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  isBootstrapAdminEmail,
} from '../middleware/auth.ts';
import {
  decryptFileStream,
  detectBackupFileKind,
  encryptFileStream,
  sha256File,
  timingSafeHexEqual,
  validatePassphrase,
} from './backupCrypto.ts';

const execFileAsync = promisify(execFile);

/**
 * Exact 15-table topological order (Tier 0 -> Tier 3) matching src/db/schema.ts.
 * Every table name is strictly validated against this hardcoded allowlist before any SQL query.
 */
export const BACKUP_TABLES_ORDER = [
  // Tier 0 (No foreign keys)
  'school_years',
  'users',
  // Tier 1 (FK -> school_years)
  'teachers',
  'rooms',
  'subjects',
  'time_slots',
  'constraints_config',
  'timetable_runs',
  'audit_logs',
  // Tier 2 (FK -> Tier 0..1)
  'classes',
  'subject_requirements',
  'teacher_other_duties',
  // Tier 3 (FK -> Tier 0..2)
  'teaching_assignments',
  'locked_slots',
  'timetable_entries',
] as const;

export type BackupTableName = (typeof BACKUP_TABLES_ORDER)[number];

const BACKUP_TABLE_SET = new Set<string>(BACKUP_TABLES_ORDER);

/**
 * Business tables that must have 0 rows for a target database to be considered "empty"
 * before running Web or CLI Portable Restore.
 */
export const BUSINESS_TABLES: readonly BackupTableName[] = BACKUP_TABLES_ORDER.filter(
  (t) => t !== 'users' && t !== 'audit_logs'
);

export const SCHEMA_VERSION = 'tkb-primary-v1-15tables';
export const PORTABLE_FORMAT = 'portable_ndjson_v1';
export const RESTORE_CONFIRMATION_PHRASE = 'XAC-NHAN-KHOI-PHUC';
export const BACKUP_AUDIT_ENTITY_TYPE = 'database_backup';
export const BACKUP_AUDIT_ACTIONS = [
  'BACKUP_EXPORT',
  'BACKUP_VERIFY',
  'BACKUP_RESTORE',
] as const;

const EXPORT_BATCH_SIZE = 500;
const RESTORE_BATCH_SIZE = 200;

// In-process concurrency locks to prevent overlapping heavy exports or restores
let exportInProgress = false;
let restoreInProgress = false;

export function getMaxUploadMb(): number {
  const raw = Number(process.env.BACKUP_MAX_UPLOAD_MB);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 2048) {
    return Math.floor(raw);
  }
  return 256;
}

export function getMaxUploadBytes(): number {
  return getMaxUploadMb() * 1024 * 1024;
}

export function isWebRestoreEnabled(): boolean {
  return process.env.ALLOW_WEB_RESTORE === 'true';
}

export interface SequenceSnapshot {
  table: BackupTableName;
  sequenceName: string | null;
  lastValue: number;
  isCalled: boolean;
  maxId: number;
}

export interface SchemaConstraintMeta {
  tableName: string;
  constraintName: string;
  constraintType: string;
}

export interface SchemaIndexMeta {
  tableName: string;
  indexName: string;
}

export interface BackupManifest {
  backupId: string;
  format: typeof PORTABLE_FORMAT;
  formatNotice: string;
  schemaVersion: string;
  createdAt: string;
  postgresVersion: string;
  tableCount: number;
  tableOrder: readonly BackupTableName[];
  rowCounts: Record<BackupTableName, number>;
  totalRows: number;
  sequences: SequenceSnapshot[];
  payloadSha256: string;
  fileSha256: string;
  fileSizeBytes: number;
  encrypted: boolean;
  encryptionAlgorithm: 'AES-256-GCM+scrypt' | null;
}

export interface BackupCapabilities {
  pgDumpAvailable: boolean;
  pgRestoreAvailable: boolean;
  pgDumpVersion: string | null;
  portableSnapshotAvailable: boolean;
  schemaVersion: string;
  expectedTableCount: number;
  allowWebRestore: boolean;
  maxUploadMb: number;
  databaseConnected: boolean;
  postgresVersion: string | null;
  detectedTableCount: number;
  missingTables: string[];
  exportInProgress: boolean;
  restoreInProgress: boolean;
}

export interface VerifyBackupResult {
  valid: boolean;
  format: string;
  formatNotice: string;
  encrypted: boolean;
  schemaVersion: string;
  postgresVersion: string;
  createdAt: string;
  tableCount: number;
  rowCounts: Record<string, number>;
  totalRows: number;
  sequencesCount: number;
  payloadSha256: string;
  fileSha256: string;
  fileSizeBytes: number;
  sha256Matched: boolean;
  rootAdminInBackup: {
    found: boolean;
    email: string;
    role: string | null;
    isActive: boolean | null;
  };
  targetDbCheck: {
    checked: boolean;
    all15TablesPresent: boolean;
    missingTables: string[];
    isTargetEmpty: boolean;
    existingBusinessRows: number;
  };
  errors: string[];
  warnings: string[];
}

export interface RestoreBackupResult {
  success: boolean;
  restoredTables: number;
  rowCounts: Record<string, number>;
  totalRows: number;
  sequencesVerified: number;
  foreignKeysCount: number;
  indexesCount: number;
  rootAdminVerified: boolean;
  payloadSha256: string;
  fileSha256: string;
  warnings: string[];
}

function assertValidTableName(name: string): asserts name is BackupTableName {
  if (!BACKUP_TABLE_SET.has(name)) {
    throw new Error(`Tên bảng không nằm trong danh mục 15 bảng cho phép: ${name}`);
  }
}

function assertValidSqlIdentifier(ident: string): void {
  if (!/^[a-z_][a-z0-9_]*$/i.test(ident)) {
    throw new Error(`Tên cột/định danh SQL không hợp lệ: ${ident}`);
  }
}

function makeTempPath(prefix: string, ext: string): string {
  const id = crypto.randomBytes(8).toString('hex');
  return path.join(os.tmpdir(), `${prefix}_${Date.now()}_${id}${ext}`);
}

async function checkBinaryVersion(bin: string): Promise<{ available: boolean; version: string | null }> {
  try {
    const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 3000 });
    return { available: true, version: stdout.trim() || null };
  } catch {
    return { available: false, version: null };
  }
}

async function getExistingTablesInPublic(client: PoolClient | Pool): Promise<Set<string>> {
  const res = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  );
  return new Set(res.rows.map((r) => r.table_name));
}

async function getTableColumnsMap(
  client: PoolClient
): Promise<Map<BackupTableName, Map<string, string>>> {
  const res = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
  }>(
    `SELECT table_name, column_name, data_type
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`
  );
  const map = new Map<BackupTableName, Map<string, string>>();
  for (const t of BACKUP_TABLES_ORDER) {
    map.set(t, new Map());
  }
  for (const row of res.rows) {
    if (BACKUP_TABLE_SET.has(row.table_name)) {
      map.get(row.table_name as BackupTableName)!.set(row.column_name, row.data_type);
    }
  }
  return map;
}

async function readAllSequences(
  client: PoolClient,
  snapshotMaxIds: Map<BackupTableName, number>
): Promise<SequenceSnapshot[]> {
  const results: SequenceSnapshot[] = [];
  for (const table of BACKUP_TABLES_ORDER) {
    assertValidTableName(table);
    const seqRes = await client.query<{ seq: string | null }>(
      `SELECT pg_get_serial_sequence($1, 'id') AS seq`,
      [`public.${table}`]
    );
    const seqName = seqRes.rows[0]?.seq || null;
    const maxId = snapshotMaxIds.get(table) || 0;
    if (!seqName) {
      results.push({ table, sequenceName: null, lastValue: maxId || 1, isCalled: maxId > 0, maxId });
      continue;
    }
    // Validate sequence identifier returned by pg_get_serial_sequence (schema.seq_name)
    const parts = seqName.split('.').map((p) => p.replace(/^"|"$/g, ''));
    if (parts.length !== 2) {
      throw new Error(`Không thể đọc định danh sequence hợp lệ cho bảng ${table}.`);
    }
    assertValidSqlIdentifier(parts[0]);
    assertValidSqlIdentifier(parts[1]);
    const valRes = await client.query<{ last_value: string; is_called: boolean }>(
      `SELECT last_value::text AS last_value, is_called FROM "${parts[0]}"."${parts[1]}"`
    );
    const lastVal = Number(valRes.rows[0]?.last_value ?? 1);
    const isCalled = Boolean(valRes.rows[0]?.is_called);
    results.push({
      table,
      sequenceName: `${parts[0]}.${parts[1]}`,
      lastValue: Number.isFinite(lastVal) ? lastVal : Math.max(maxId, 1),
      isCalled,
      maxId,
    });
  }
  return results;
}

export async function detectBackupCapabilities(pool: Pool): Promise<BackupCapabilities> {
  const [pgDump, pgRestore] = await Promise.all([
    checkBinaryVersion('pg_dump'),
    checkBinaryVersion('pg_restore'),
  ]);

  let databaseConnected = false;
  let postgresVersion: string | null = null;
  let detectedTableCount = 0;
  let missingTables: string[] = [...BACKUP_TABLES_ORDER];

  try {
    const verRes = await pool.query<{ version: string }>('SELECT version() AS version');
    postgresVersion = verRes.rows[0]?.version || null;
    const existing = await getExistingTablesInPublic(pool);
    missingTables = BACKUP_TABLES_ORDER.filter((t) => !existing.has(t));
    detectedTableCount = BACKUP_TABLES_ORDER.length - missingTables.length;
    databaseConnected = true;
  } catch {
    databaseConnected = false;
  }

  return {
    pgDumpAvailable: pgDump.available,
    pgRestoreAvailable: pgRestore.available,
    pgDumpVersion: pgDump.version,
    portableSnapshotAvailable: true,
    schemaVersion: SCHEMA_VERSION,
    expectedTableCount: BACKUP_TABLES_ORDER.length,
    allowWebRestore: isWebRestoreEnabled(),
    maxUploadMb: getMaxUploadMb(),
    databaseConnected,
    postgresVersion,
    detectedTableCount,
    missingTables,
    exportInProgress,
    restoreInProgress,
  };
}

/**
 * Exports all 15 tables in a single REPEATABLE READ READ ONLY transaction
 * as a streaming gzipped NDJSON Portable Snapshot (optionally AES-256-GCM encrypted).
 *
 * IMPORTANT: Portable Snapshot is an application-level data backup; the target database
 * must already have the compatible 15-table schema migrated before restoring.
 */
export async function exportPortableBackupToFile(params: {
  pool: Pool;
  passphrase?: string;
}): Promise<{
  filePath: string;
  filename: string;
  mimeType: string;
  manifest: BackupManifest;
  cleanup: () => Promise<void>;
}> {
  if (exportInProgress) {
    throw new Error('Đang có một tiến trình sao lưu khác đang chạy. Vui lòng chờ hoàn tất.');
  }

  const passphrase = params.passphrase ? params.passphrase.trim() : '';
  if (passphrase) {
    validatePassphrase(passphrase);
  }

  exportInProgress = true;
  const gzPath = makeTempPath('tkb_export', '.ndjson.gz');
  const encPath = makeTempPath('tkb_export', '.tkb.enc');
  let client: PoolClient | null = null;
  let inTx = false;

  try {
    client = await params.pool.connect();
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    inTx = true;

    const existingTables = await getExistingTablesInPublic(client);
    const missingTables = BACKUP_TABLES_ORDER.filter((t) => !existingTables.has(t));
    if (missingTables.length > 0) {
      throw new Error(
        `Cơ sở dữ liệu nguồn chưa đủ 15 bảng (thiếu: ${missingTables.join(', ')}).`
      );
    }

    const verRes = await client.query<{ version: string }>('SELECT version() AS version');
    const postgresVersion = verRes.rows[0]?.version || 'PostgreSQL (unknown)';
    const createdAt = new Date().toISOString();
    const backupId = `tkb-${createdAt.replace(/[:.]/g, '-').slice(0, 19)}-${crypto.randomBytes(3).toString('hex')}`;

    const gzip = zlib.createGzip({ level: 9 });
    const fileOut = fs.createWriteStream(gzPath, { mode: 0o600 });
    const payloadHash = crypto.createHash('sha256');

    const streamDone = new Promise<void>((resolve, reject) => {
      fileOut.on('finish', resolve);
      fileOut.on('error', reject);
      gzip.on('error', reject);
    });
    gzip.pipe(fileOut);

    const writeNdjsonLine = async (obj: unknown, includeInPayloadHash: boolean) => {
      const line = JSON.stringify(obj) + '\n';
      if (includeInPayloadHash) {
        payloadHash.update(line, 'utf8');
      }
      if (!gzip.write(line, 'utf8')) {
        await new Promise<void>((resolve) => gzip.once('drain', resolve));
      }
    };

    const formatNotice =
      'Portable Snapshot (dữ liệu ứng dụng 15 bảng, KHÔNG chứa DDL). Cơ sở dữ liệu đích phải được khởi tạo sẵn schema 15 bảng tương thích trước khi khôi phục.';

    // Line 1: Header (zero secrets, zero connection info, zero Applet ID)
    await writeNdjsonLine(
      {
        type: 'header',
        backupId,
        format: PORTABLE_FORMAT,
        formatNotice,
        schemaVersion: SCHEMA_VERSION,
        createdAt,
        postgresVersion,
        tableCount: BACKUP_TABLES_ORDER.length,
        tableOrder: BACKUP_TABLES_ORDER,
      },
      true
    );

    const rowCounts = {} as Record<BackupTableName, number>;
    const snapshotMaxIds = new Map<BackupTableName, number>();
    let totalRows = 0;

    // Stream each of the 15 tables in keyset-paginated batches (constant low RAM)
    for (const table of BACKUP_TABLES_ORDER) {
      assertValidTableName(table);
      let lastId = 0;
      let countForTable = 0;
      let maxIdForTable = 0;

      while (true) {
        const batch = await client.query<Record<string, unknown>>(
          `SELECT * FROM "public"."${table}" WHERE id > $1 ORDER BY id ASC LIMIT $2`,
          [lastId, EXPORT_BATCH_SIZE]
        );
        if (batch.rows.length === 0) break;

        for (const row of batch.rows) {
          const rowId = Number(row.id);
          if (Number.isFinite(rowId) && rowId > maxIdForTable) {
            maxIdForTable = rowId;
          }
          await writeNdjsonLine({ type: 'row', table, data: row }, true);
          countForTable++;
          totalRows++;
        }

        lastId = maxIdForTable;
        if (batch.rows.length < EXPORT_BATCH_SIZE) break;
      }

      rowCounts[table] = countForTable;
      snapshotMaxIds.set(table, maxIdForTable);
    }

    // Read all 15 serial sequences (last_value, is_called) + snapshot maxId
    const sequences = await readAllSequences(client, snapshotMaxIds);
    await writeNdjsonLine({ type: 'sequences', items: sequences }, true);

    // Read schema verification metadata (constraints & indexes on 15 tables)
    const [constraintsRes, indexesRes] = await Promise.all([
      client.query<{ table_name: string; constraint_name: string; constraint_type: string }>(
        `SELECT table_name, constraint_name, constraint_type
         FROM information_schema.table_constraints
         WHERE table_schema = 'public'
           AND table_name = ANY($1::text[])
         ORDER BY table_name, constraint_name`,
        [[...BACKUP_TABLES_ORDER]]
      ),
      client.query<{ tablename: string; indexname: string }>(
        `SELECT tablename, indexname
         FROM pg_indexes
         WHERE schemaname = 'public'
           AND tablename = ANY($1::text[])
         ORDER BY tablename, indexname`,
        [[...BACKUP_TABLES_ORDER]]
      ),
    ]);

    const constraints: SchemaConstraintMeta[] = constraintsRes.rows.map((r) => ({
      tableName: r.table_name,
      constraintName: r.constraint_name,
      constraintType: r.constraint_type,
    }));
    const indexes: SchemaIndexMeta[] = indexesRes.rows.map((r) => ({
      tableName: r.tablename,
      indexName: r.indexname,
    }));

    await writeNdjsonLine({ type: 'schema_meta', constraints, indexes }, true);

    // Finalize payload SHA-256 across all lines before trailer
    const payloadSha256 = payloadHash.digest('hex');
    await writeNdjsonLine(
      {
        type: 'trailer',
        rowCounts,
        totalRows,
        payloadSha256,
      },
      false
    );

    gzip.end();
    await streamDone;

    await client.query('COMMIT');
    inTx = false;

    const timestampSlug = createdAt.slice(0, 19).replace(/[-:T]/g, '');
    let finalPath = gzPath;
    let filename = `tkb_primary_backup_${timestampSlug}.ndjson.gz`;
    let mimeType = 'application/gzip';
    let encrypted = false;
    let encryptionAlgorithm: 'AES-256-GCM+scrypt' | null = null;
    let fileSha256 = '';
    let fileSizeBytes = 0;

    if (passphrase) {
      const encInfo = await encryptFileStream(gzPath, encPath, passphrase);
      await fs.promises.unlink(gzPath).catch(() => {});
      finalPath = encPath;
      filename = `tkb_primary_backup_${timestampSlug}.tkb.enc`;
      mimeType = 'application/octet-stream';
      encrypted = true;
      encryptionAlgorithm = 'AES-256-GCM+scrypt';
      fileSha256 = encInfo.sha256;
      fileSizeBytes = encInfo.sizeBytes;
    } else {
      const info = await sha256File(gzPath);
      fileSha256 = info.sha256;
      fileSizeBytes = info.sizeBytes;
    }

    const manifest: BackupManifest = {
      backupId,
      format: PORTABLE_FORMAT,
      formatNotice,
      schemaVersion: SCHEMA_VERSION,
      createdAt,
      postgresVersion,
      tableCount: BACKUP_TABLES_ORDER.length,
      tableOrder: BACKUP_TABLES_ORDER,
      rowCounts,
      totalRows,
      sequences,
      payloadSha256,
      fileSha256,
      fileSizeBytes,
      encrypted,
      encryptionAlgorithm,
    };

    const cleanup = async () => {
      await fs.promises.unlink(finalPath).catch(() => {});
    };

    return { filePath: finalPath, filename, mimeType, manifest, cleanup };
  } catch (err) {
    if (client && inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    await fs.promises.unlink(gzPath).catch(() => {});
    await fs.promises.unlink(encPath).catch(() => {});
    throw err;
  } finally {
    if (client) client.release();
    exportInProgress = false;
  }
}

interface ParsedVerificationInternals {
  result: VerifyBackupResult;
  sequences: SequenceSnapshot[];
  expectedRowCounts: Record<BackupTableName, number>;
  decryptedGzPath: string | null;
}

/**
 * Pass 1 verification (strictly read-only on target DB):
 *  - Validates magic bytes (TKB1 encrypted or gzip)
 *  - Decrypts via AES-256-GCM AEAD (verifies authTag + header AAD)
 *  - Streams NDJSON line-by-line (never loads full dataset into RAM)
 *  - Verifies payload SHA-256 using timingSafeEqual
 *  - Verifies all 15 tables, row counts, 15 sequences, root admin presence, and target DB emptiness
 */
async function runPass1Verification(params: {
  filePath: string;
  passphrase?: string;
  pool?: Pool;
  keepDecryptedGz?: boolean;
}): Promise<ParsedVerificationInternals> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const fileInfo = await sha256File(params.filePath);
  const kind = await detectBackupFileKind(params.filePath);

  if (kind === 'unknown') {
    throw new Error(
      'Định dạng tệp không hợp lệ. Chỉ chấp nhận tệp Portable Snapshot (.ndjson.gz) hoặc tệp mã hóa TKB1 (.tkb.enc).'
    );
  }

  let gzPathToRead = params.filePath;
  let decryptedTempPath: string | null = null;
  const encrypted = kind === 'encrypted';

  if (encrypted) {
    if (!params.passphrase) {
      throw new Error('Tệp sao lưu đã được mã hóa AES-256-GCM. Vui lòng nhập mật khẩu giải mã.');
    }
    decryptedTempPath = makeTempPath('tkb_verify_dec', '.ndjson.gz');
    await decryptFileStream(params.filePath, decryptedTempPath, params.passphrase);
    const decKind = await detectBackupFileKind(decryptedTempPath);
    if (decKind !== 'gzip') {
      await fs.promises.unlink(decryptedTempPath).catch(() => {});
      throw new Error('Dữ liệu sau giải mã không đúng định dạng gzip hợp lệ.');
    }
    gzPathToRead = decryptedTempPath;
  }

  const actualRowCounts: Record<string, number> = {};
  for (const t of BACKUP_TABLES_ORDER) actualRowCounts[t] = 0;

  let headerObj: Record<string, unknown> | null = null;
  let trailerObj: Record<string, unknown> | null = null;
  let sequences: SequenceSnapshot[] = [];
  let totalRows = 0;
  let rootAdminFound = false;
  let rootAdminRole: string | null = null;
  let rootAdminActive: boolean | null = null;

  const computedHash = crypto.createHash('sha256');
  let lineNum = 0;

  try {
    const gunzip = zlib.createGunzip();
    const input = fs.createReadStream(gzPathToRead);
    input.on('error', (err) => gunzip.destroy(err));
    input.pipe(gunzip);

    const rl = readline.createInterface({ input: gunzip, crlfDelay: Infinity });

    for await (const rawLine of rl) {
      if (!rawLine) continue;
      lineNum++;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(rawLine) as Record<string, unknown>;
      } catch {
        throw new Error(`Lỗi cú pháp NDJSON tại dòng ${lineNum}.`);
      }

      const type = parsed.type;
      if (type !== 'trailer') {
        computedHash.update(rawLine + '\n', 'utf8');
      }

      if (type === 'header') {
        headerObj = parsed;
      } else if (type === 'row') {
        const tbl = String(parsed.table || '');
        if (!BACKUP_TABLE_SET.has(tbl)) {
          errors.push(`Phát hiện bảng không nằm trong danh sách 15 bảng hợp lệ: "${tbl}".`);
          continue;
        }
        actualRowCounts[tbl] = (actualRowCounts[tbl] || 0) + 1;
        totalRows++;
        if (tbl === 'users' && parsed.data && typeof parsed.data === 'object') {
          const u = parsed.data as Record<string, unknown>;
          const email = String(u.email || '');
          if (isBootstrapAdminEmail(email)) {
            rootAdminFound = true;
            rootAdminRole = String(u.role || '');
            rootAdminActive = Boolean(u.is_active);
          }
        }
      } else if (type === 'sequences') {
        if (Array.isArray(parsed.items)) {
          sequences = parsed.items as SequenceSnapshot[];
        }
      } else if (type === 'trailer') {
        trailerObj = parsed;
      }
    }
  } catch (err) {
    if (decryptedTempPath) {
      await fs.promises.unlink(decryptedTempPath).catch(() => {});
    }
    throw err;
  }

  const computedPayloadSha256 = computedHash.digest('hex');

  if (!headerObj) {
    errors.push('Thiếu phần header trong tệp sao lưu.');
  }
  if (!trailerObj) {
    errors.push('Thiếu phần trailer kiểm tra toàn vẹn cuối tệp (tệp có thể bị cắt cụt).');
  }

  const format = String(headerObj?.format || 'unknown');
  const formatNotice = String(headerObj?.formatNotice || '');
  const schemaVersion = String(headerObj?.schemaVersion || 'unknown');
  const postgresVersion = String(headerObj?.postgresVersion || 'unknown');
  const createdAt = String(headerObj?.createdAt || '');

  if (format !== PORTABLE_FORMAT) {
    errors.push(`Định dạng bản sao lưu không tương thích (nhận "${format}", yêu cầu "${PORTABLE_FORMAT}").`);
  }
  if (schemaVersion !== SCHEMA_VERSION) {
    errors.push(`Phiên bản schema không khớp (tệp: "${schemaVersion}", hệ thống: "${SCHEMA_VERSION}").`);
  }

  const declaredTables = Array.isArray(headerObj?.tableOrder) ? (headerObj.tableOrder as string[]) : [];
  const missingInBackup = BACKUP_TABLES_ORDER.filter((t) => !declaredTables.includes(t));
  if (missingInBackup.length > 0) {
    errors.push(`Bản sao lưu không đủ 15 bảng (thiếu: ${missingInBackup.join(', ')}).`);
  }

  const declaredSha256 = String(trailerObj?.payloadSha256 || '');
  const sha256Matched = timingSafeHexEqual(computedPayloadSha256, declaredSha256);
  if (!sha256Matched) {
    errors.push('Mã kiểm tra toàn vẹn SHA-256 không khớp. Tệp sao lưu đã bị thay đổi hoặc hỏng.');
  }

  const declaredRowCounts = (trailerObj?.rowCounts || {}) as Record<string, number>;
  const expectedRowCounts = {} as Record<BackupTableName, number>;
  for (const t of BACKUP_TABLES_ORDER) {
    const declared = Number(declaredRowCounts[t] ?? -1);
    const actual = actualRowCounts[t] ?? 0;
    expectedRowCounts[t] = actual;
    if (declared !== actual) {
      errors.push(`Lệch số bản ghi ở bảng "${t}": manifest ghi ${declared}, thực tế đọc được ${actual}.`);
    }
  }

  const seqTables = new Set(sequences.map((s) => s.table));
  const missingSeqTables = BACKUP_TABLES_ORDER.filter((t) => !seqTables.has(t));
  if (missingSeqTables.length > 0) {
    errors.push(`Thiếu thông tin sequence của ${missingSeqTables.length} bảng: ${missingSeqTables.join(', ')}.`);
  }

  if (!rootAdminFound) {
    warnings.push(
      `Bản sao lưu chưa có bản ghi tài khoản Admin gốc (${BOOTSTRAP_ADMIN_EMAIL}). Khi ${BOOTSTRAP_ADMIN_EMAIL} đăng nhập lại sẽ tự động được cấp quyền admin.`
    );
  } else if (rootAdminRole !== 'admin' || rootAdminActive !== true) {
    warnings.push(
      `Bản ghi ${BOOTSTRAP_ADMIN_EMAIL} trong bản sao lưu có role="${rootAdminRole}", is_active=${rootAdminActive}; quá trình khôi phục sẽ tự động bảo toàn thành role="admin", is_active=true.`
    );
  }

  // Optional target DB check (read-only)
  const targetDbCheck = {
    checked: false,
    all15TablesPresent: false,
    missingTables: [] as string[],
    isTargetEmpty: false,
    existingBusinessRows: 0,
  };

  if (params.pool) {
    try {
      const existing = await getExistingTablesInPublic(params.pool);
      const missing = BACKUP_TABLES_ORDER.filter((t) => !existing.has(t));
      targetDbCheck.checked = true;
      targetDbCheck.missingTables = missing;
      targetDbCheck.all15TablesPresent = missing.length === 0;

      if (missing.length > 0) {
        errors.push(
          `Database đích chưa có đủ 15 bảng schema tương thích (thiếu: ${missing.join(', ')}). Portable Snapshot yêu cầu chạy migration schema trước khi khôi phục.`
        );
      } else {
        let businessCount = 0;
        for (const t of BUSINESS_TABLES) {
          assertValidTableName(t);
          const cRes = await params.pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM "public"."${t}"`);
          businessCount += Number(cRes.rows[0]?.cnt || 0);
        }
        targetDbCheck.existingBusinessRows = businessCount;
        targetDbCheck.isTargetEmpty = businessCount === 0;
        if (businessCount > 0) {
          warnings.push(
            `Database đích hiện đang có ${businessCount} bản ghi nghiệp vụ. Hệ thống sẽ chặn khôi phục để bảo vệ dữ liệu đang hoạt động (chỉ khôi phục vào database thử nghiệm trống).`
          );
        }
      }
    } catch {
      warnings.push('Chưa thể kết nối database đích để đối chiếu trạng thái bảng.');
    }
  }

  const result: VerifyBackupResult = {
    valid: errors.length === 0,
    format,
    formatNotice,
    encrypted,
    schemaVersion,
    postgresVersion,
    createdAt,
    tableCount: declaredTables.length,
    rowCounts: actualRowCounts,
    totalRows,
    sequencesCount: sequences.length,
    payloadSha256: computedPayloadSha256,
    fileSha256: fileInfo.sha256,
    fileSizeBytes: fileInfo.sizeBytes,
    sha256Matched,
    rootAdminInBackup: {
      found: rootAdminFound,
      email: BOOTSTRAP_ADMIN_EMAIL,
      role: rootAdminRole,
      isActive: rootAdminActive,
    },
    targetDbCheck,
    errors,
    warnings,
  };

  if (!params.keepDecryptedGz && decryptedTempPath) {
    await fs.promises.unlink(decryptedTempPath).catch(() => {});
    decryptedTempPath = null;
  }

  return {
    result,
    sequences,
    expectedRowCounts,
    decryptedGzPath: params.keepDecryptedGz ? gzPathToRead : null,
  };
}

export async function verifyPortableBackupFile(params: {
  filePath: string;
  passphrase?: string;
  pool?: Pool;
}): Promise<VerifyBackupResult> {
  const { result } = await runPass1Verification({ ...params, keepDecryptedGz: false });
  return result;
}

async function insertRowBatch(
  client: PoolClient,
  table: BackupTableName,
  rows: Record<string, unknown>[],
  allowedCols: Map<string, string>
): Promise<void> {
  if (rows.length === 0) return;
  assertValidTableName(table);

  // Use union of valid columns present in the batch, filtered strictly against information_schema.columns
  const colSet = new Set<string>();
  for (const r of rows) {
    for (const key of Object.keys(r)) {
      if (allowedCols.has(key)) {
        assertValidSqlIdentifier(key);
        colSet.add(key);
      }
    }
  }
  const cols = Array.from(colSet);
  if (cols.length === 0) return;

  const colListSql = cols.map((c) => `"${c}"`).join(', ');
  const values: unknown[] = [];
  const tuplePlaceholders: string[] = [];

  for (const row of rows) {
    const placeholders: string[] = [];
    for (const col of cols) {
      const colType = allowedCols.get(col);
      let val = row[col] === undefined ? null : row[col];
      if (val !== null && (colType === 'jsonb' || colType === 'json')) {
        val = JSON.stringify(val);
      }
      values.push(val);
      placeholders.push(`$${values.length}`);
    }
    tuplePlaceholders.push(`(${placeholders.join(', ')})`);
  }

  await client.query(
    `INSERT INTO "public"."${table}" (${colListSql}) VALUES ${tuplePlaceholders.join(', ')}`,
    values
  );
}

/**
 * Restores a Portable Snapshot into an EMPTY target PostgreSQL database with pre-migrated 15-table schema.
 *
 * Safeguards:
 *  - Web mode requires ALLOW_WEB_RESTORE=true (CLI mode sets allowCliMode=true with TARGET_SQL_* env).
 *  - Requires exact confirmation phrase (`XAC-NHAN-KHOI-PHUC`).
 *  - Pass 1 verifies AEAD authTag + SHA-256 + 15 tables BEFORE opening any write transaction.
 *  - Refuses non-empty target DB (protects live production data).
 *  - Inserts all 15 tables in topological order inside 1 transaction, verifies counts/FK/indexes/root admin
 *    BEFORE calling `setval()` on any sequence (because PostgreSQL `setval` is non-transactional).
 *  - Runs post-COMMIT sequence and root-admin verification.
 */
export async function restorePortableBackupFromFile(params: {
  filePath: string;
  passphrase?: string;
  pool: Pool;
  confirmationPhrase: string;
  allowCliMode?: boolean;
}): Promise<RestoreBackupResult> {
  if (!params.allowCliMode && !isWebRestoreEnabled()) {
    throw new Error(
      'Chức năng khôi phục qua giao diện web đang bị khóa (ALLOW_WEB_RESTORE != "true") để bảo vệ cơ sở dữ liệu vận hành. Vui lòng dùng CLI độc lập trên database thử nghiệm.'
    );
  }
  if (params.confirmationPhrase !== RESTORE_CONFIRMATION_PHRASE) {
    throw new Error(
      `Mã xác nhận không khớp. Vui lòng nhập chính xác "${RESTORE_CONFIRMATION_PHRASE}" để thực hiện khôi phục.`
    );
  }
  if (restoreInProgress) {
    throw new Error('Đang có một tiến trình khôi phục khác đang chạy. Vui lòng chờ hoàn tất.');
  }

  restoreInProgress = true;
  let decryptedGzPath: string | null = null;
  let shouldCleanupDecrypted = false;
  let client: PoolClient | null = null;
  let inTx = false;

  try {
    // PASS 1: Full verification before touching DB
    const verified = await runPass1Verification({
      filePath: params.filePath,
      passphrase: params.passphrase,
      pool: params.pool,
      keepDecryptedGz: true,
    });

    decryptedGzPath = verified.decryptedGzPath;
    shouldCleanupDecrypted = Boolean(decryptedGzPath && decryptedGzPath !== params.filePath);

    if (!verified.result.valid) {
      throw new Error(
        `Kiểm tra tệp sao lưu thất bại:\n• ${verified.result.errors.join('\n• ')}`
      );
    }
    if (!decryptedGzPath) {
      throw new Error('Không tìm thấy tệp dữ liệu đã xác thực cho bước khôi phục.');
    }

    client = await params.pool.connect();
    await client.query('BEGIN');
    inTx = true;

    // Verify target DB has all 15 tables
    const existingTables = await getExistingTablesInPublic(client);
    const missingTables = BACKUP_TABLES_ORDER.filter((t) => !existingTables.has(t));
    if (missingTables.length > 0) {
      throw new Error(
        `Database đích chưa đủ 15 bảng schema (thiếu: ${missingTables.join(', ')}). Hãy chạy migration trước.`
      );
    }

    // Strict empty-target check: refuse if ANY of the 13 business tables has rows
    for (const t of BUSINESS_TABLES) {
      assertValidTableName(t);
      const cntRes = await client.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM "public"."${t}"`);
      const cnt = Number(cntRes.rows[0]?.cnt || 0);
      if (cnt > 0) {
        throw new Error(
          `Từ chối khôi phục: Database đích không trống (bảng "${t}" đã có ${cnt} bản ghi). Chỉ cho phép khôi phục vào database thử nghiệm trống.`
        );
      }
    }

    // Also refuse if non-root users already exist in target DB
    const existingUsersRes = await client.query<{ email: string }>('SELECT email FROM "public"."users"');
    const nonRootUsers = existingUsersRes.rows.filter((r) => !isBootstrapAdminEmail(r.email));
    if (nonRootUsers.length > 0) {
      throw new Error(
        `Từ chối khôi phục: Bảng "users" của database đích đã có ${nonRootUsers.length} tài khoản khác. Chỉ khôi phục vào database thử nghiệm trống.`
      );
    }

    // Clear bootstrap admin / pre-verify audit rows on empty test DB inside the rollbackable transaction
    await client.query('DELETE FROM "public"."audit_logs"');
    await client.query('DELETE FROM "public"."users"');

    const columnsMap = await getTableColumnsMap(client);

    // PHASE 1: Stream Pass 2 line-by-line & insert in topological order (NO setval yet!)
    const gunzip = zlib.createGunzip();
    const input = fs.createReadStream(decryptedGzPath);
    input.on('error', (err) => gunzip.destroy(err));
    input.pipe(gunzip);

    const rl = readline.createInterface({ input: gunzip, crlfDelay: Infinity });
    let currentTable: BackupTableName | null = null;
    let batch: Record<string, unknown>[] = [];

    for await (const rawLine of rl) {
      if (!rawLine) continue;
      const parsed = JSON.parse(rawLine) as Record<string, unknown>;
      if (parsed.type !== 'row') continue;

      const tbl = String(parsed.table || '');
      assertValidTableName(tbl);
      const rowData = parsed.data as Record<string, unknown>;

      if (currentTable && currentTable !== tbl && batch.length > 0) {
        await insertRowBatch(client, currentTable, batch, columnsMap.get(currentTable)!);
        batch = [];
      }
      currentTable = tbl;
      batch.push(rowData);

      if (batch.length >= RESTORE_BATCH_SIZE) {
        await insertRowBatch(client, currentTable, batch, columnsMap.get(currentTable)!);
        batch = [];
      }
    }
    if (currentTable && batch.length > 0) {
      await insertRowBatch(client, currentTable, batch, columnsMap.get(currentTable)!);
    }

    // PHASE 2: Enforce root admin preservation + full pre-setval data & schema checks
    await client.query(
      `UPDATE "public"."users"
       SET role = 'admin', is_active = true
       WHERE LOWER(TRIM(email)) = $1`,
      [BOOTSTRAP_ADMIN_EMAIL]
    );

    const restoredRowCounts: Record<string, number> = {};
    const actualMaxIds = new Map<BackupTableName, number>();
    let totalRestoredRows = 0;

    for (const table of BACKUP_TABLES_ORDER) {
      assertValidTableName(table);
      const res = await client.query<{ cnt: string; max_id: string | null }>(
        `SELECT COUNT(*)::text AS cnt, MAX(id)::text AS max_id FROM "public"."${table}"`
      );
      const actualCount = Number(res.rows[0]?.cnt || 0);
      const expectedCount = verified.expectedRowCounts[table] ?? 0;
      if (actualCount !== expectedCount) {
        throw new Error(
          `Hậu kiểm thất bại ở bảng "${table}": kỳ vọng ${expectedCount} dòng, thực tế ${actualCount} dòng. Đã hủy toàn bộ giao dịch.`
        );
      }
      restoredRowCounts[table] = actualCount;
      actualMaxIds.set(table, Number(res.rows[0]?.max_id || 0));
      totalRestoredRows += actualCount;
    }

    // Check FK constraints & indexes on all 15 tables
    const [fkRes, idxRes] = await Promise.all([
      client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM information_schema.table_constraints
         WHERE table_schema = 'public'
           AND constraint_type = 'FOREIGN KEY'
           AND table_name = ANY($1::text[])`,
        [[...BACKUP_TABLES_ORDER]]
      ),
      client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
         FROM pg_indexes
         WHERE schemaname = 'public'
           AND tablename = ANY($1::text[])`,
        [[...BACKUP_TABLES_ORDER]]
      ),
    ]);

    const foreignKeysCount = Number(fkRes.rows[0]?.cnt || 0);
    const indexesCount = Number(idxRes.rows[0]?.cnt || 0);
    if (foreignKeysCount === 0 || indexesCount < BACKUP_TABLES_ORDER.length) {
      throw new Error(
        `Hậu kiểm cấu trúc thất bại: thiếu ràng buộc khóa ngoại (${foreignKeysCount}) hoặc chỉ mục (${indexesCount}).`
      );
    }

    // Verify root admin role inside transaction before committing
    const rootRes = await client.query<{ email: string; role: string; is_active: boolean }>(
      `SELECT email, role, is_active FROM "public"."users" WHERE LOWER(TRIM(email)) = $1 LIMIT 1`,
      [BOOTSTRAP_ADMIN_EMAIL]
    );
    const rootAdminVerified =
      rootRes.rows.length === 0 ||
      (rootRes.rows[0].role === 'admin' && rootRes.rows[0].is_active === true);
    if (!rootAdminVerified) {
      throw new Error(
        `Hậu kiểm bảo mật thất bại: Tài khoản Admin gốc (${BOOTSTRAP_ADMIN_EMAIL}) không giữ đúng vai trò admin đang hoạt động.`
      );
    }

    // PHASE 3: Only after 100% of data/FK/index/root-admin checks pass, restore all 15 sequences!
    // Note: PostgreSQL setval() is non-transactional, so it is intentionally called last right before COMMIT.
    const seqByTable = new Map(verified.sequences.map((s) => [s.table, s]));
    for (const table of BACKUP_TABLES_ORDER) {
      assertValidTableName(table);
      const seqRes = await client.query<{ seq: string | null }>(
        `SELECT pg_get_serial_sequence($1, 'id') AS seq`,
        [`public.${table}`]
      );
      const seqName = seqRes.rows[0]?.seq;
      if (!seqName) continue;

      const saved = seqByTable.get(table);
      const maxId = actualMaxIds.get(table) || 0;
      const savedLastVal = saved?.lastValue ?? 1;
      const savedIsCalled = saved?.isCalled ?? maxId > 0;

      if (maxId === 0 && !savedIsCalled) {
        await client.query(`SELECT setval($1, $2, false)`, [seqName, Math.max(savedLastVal, 1)]);
      } else {
        const nextVal = Math.max(savedLastVal, maxId, 1);
        await client.query(`SELECT setval($1, $2, true)`, [seqName, nextVal]);
      }
    }

    await client.query('COMMIT');
    inTx = false;

    // PHASE 4: Post-COMMIT sequence verification
    let sequencesVerified = 0;
    const postSeqs = await readAllSequences(client, actualMaxIds);
    for (const s of postSeqs) {
      const maxId = actualMaxIds.get(s.table) || 0;
      if (maxId > 0 && (!s.isCalled || s.lastValue < maxId)) {
        throw new Error(
          `Hậu kiểm sequence thất bại ở bảng "${s.table}": last_value=${s.lastValue}, is_called=${s.isCalled}, max_id=${maxId}.`
        );
      }
      sequencesVerified++;
    }

    return {
      success: true,
      restoredTables: BACKUP_TABLES_ORDER.length,
      rowCounts: restoredRowCounts,
      totalRows: totalRestoredRows,
      sequencesVerified,
      foreignKeysCount,
      indexesCount,
      rootAdminVerified,
      payloadSha256: verified.result.payloadSha256,
      fileSha256: verified.result.fileSha256,
      warnings: verified.result.warnings,
    };
  } catch (err) {
    if (client && inTx) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    if (client) client.release();
    if (shouldCleanupDecrypted && decryptedGzPath) {
      await fs.promises.unlink(decryptedGzPath).catch(() => {});
    }
    restoreInProgress = false;
  }
}
