import 'dotenv/config';
import { Pool } from 'pg';
import {
  RESTORE_CONFIRMATION_PHRASE,
  restorePortableBackupFromFile,
  verifyPortableBackupFile,
} from '../src/server/backupService.ts';

/**
 * TKB Primary Web – Standalone CLI for Portable Snapshot Verify & Restore (Channel 2)
 *
 * Connects ONLY to an isolated target database configured via local TARGET_SQL_*
 * environment variables (never accepts connection strings from web requests).
 *
 * IMPORTANT:
 *   Portable Snapshot is an application-level data backup. The target database MUST
 *   already have the compatible 15-table schema migrated (via Drizzle) and be EMPTY.
 *
 * Required environment variables:
 *   TARGET_SQL_HOST
 *   TARGET_SQL_USER
 *   TARGET_SQL_PASSWORD
 *   TARGET_SQL_DB_NAME
 * Optional:
 *   TARGET_SQL_PORT (default 5432)
 *   TARGET_SQL_SSL  ("true" to enable TLS for external PostgreSQL hosts)
 *   BACKUP_PASSPHRASE (required if file is .tkb.enc)
 *   CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC" (required for `restore` mode)
 *
 * Usage:
 *   npx tsx scripts/portable-restore-cli.ts verify  <path-to-backup>
 *   CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC" npx tsx scripts/portable-restore-cli.ts restore <path-to-backup>
 */

function createTargetPoolFromEnv(): Pool {
  const host = process.env.TARGET_SQL_HOST;
  const user = process.env.TARGET_SQL_USER;
  const password = process.env.TARGET_SQL_PASSWORD;
  const database = process.env.TARGET_SQL_DB_NAME;
  const port = Number(process.env.TARGET_SQL_PORT || 5432);
  const useSsl = process.env.TARGET_SQL_SSL === 'true';

  if (!host || !user || !database) {
    throw new Error(
      'Thiếu biến môi trường kết nối DB đích: TARGET_SQL_HOST, TARGET_SQL_USER, TARGET_SQL_PASSWORD, TARGET_SQL_DB_NAME.'
    );
  }

  return new Pool({
    host,
    port: Number.isFinite(port) ? port : 5432,
    user,
    password,
    database,
    ssl: useSsl ? { rejectUnauthorized: true } : false,
    max: 4,
    connectionTimeoutMillis: 15000,
  });
}

async function main() {
  const [mode, filePath] = process.argv.slice(2);
  if (!mode || !filePath || !['verify', 'restore'].includes(mode)) {
    console.error(
      'Usage:\n' +
        '  npx tsx scripts/portable-restore-cli.ts verify  <backup_file>\n' +
        '  CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC" npx tsx scripts/portable-restore-cli.ts restore <backup_file>'
    );
    process.exit(1);
  }

  const passphrase = process.env.BACKUP_PASSPHRASE || undefined;
  const hasTargetEnv = Boolean(process.env.TARGET_SQL_HOST && process.env.TARGET_SQL_DB_NAME);
  const pool = mode === 'restore' || hasTargetEnv ? createTargetPoolFromEnv() : undefined;

  try {
    if (mode === 'verify') {
      const result = await verifyPortableBackupFile({ filePath, passphrase, pool });
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.valid ? 0 : 2);
    }

    const confirmationPhrase = process.env.CONFIRM_RESTORE || '';
    if (confirmationPhrase !== RESTORE_CONFIRMATION_PHRASE) {
      console.error(
        `ABORTED: Set CONFIRM_RESTORE="${RESTORE_CONFIRMATION_PHRASE}" to confirm restoring into the empty target DB.`
      );
      process.exit(1);
    }

    const result = await restorePortableBackupFromFile({
      filePath,
      passphrase,
      pool: pool!,
      confirmationPhrase,
      allowCliMode: true,
    });
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  } catch (err) {
    console.error('ERROR:', (err as Error).message);
    process.exit(2);
  } finally {
    if (pool) {
      await pool.end().catch(() => {});
    }
  }
}

main();
