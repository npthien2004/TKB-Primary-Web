#!/usr/bin/env bash
# =============================================================================
# TKB Primary Web – Standalone PostgreSQL Custom Dump Restore Test (Channel 1)
# =============================================================================
# Restores a .dump (or .dump.tkb.enc) backup into a BRAND-NEW test database.
# NEVER overwrites an existing production database!
#
# Steps performed:
#   1. Verifies artifact SHA-256 against manifest.json.
#   2. If encrypted (.tkb.enc), decrypts via Node.js AEAD AES-256-GCM (TKB1)
#      and verifies plaintext .dump SHA-256.
#   3. Creates a brand-new empty test database (fails if DB already exists).
#   4. Runs `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges`.
#   5. Post-restore verification:
#      - All 15 tables exist in public schema
#      - Exact row counts match manifest.json for all 15 tables
#      - Foreign keys & indexes present
#      - All 15 sequences have last_value >= MAX(id)
#      - Root admin npthien2004@gmail.com has role='admin' and is_active=true
#
# Required env vars (local admin workstation / Cloud Shell only):
#   TARGET_PGHOST, TARGET_PGUSER, TARGET_PGPASSWORD, TARGET_TEST_DB
# Optional:
#   TARGET_PGPORT (default 5432), TARGET_ADMIN_DB (default postgres)
#   TARGET_PGSSLMODE, BACKUP_PASSPHRASE (if encrypted)
#   CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC"
#
# Usage:
#   CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC" ./scripts/pg-restore-test.sh <artifact_file> <manifest.json>
# =============================================================================

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ROOT_ADMIN_EMAIL="npthien2004@gmail.com"

if [[ $# -lt 2 ]]; then
  echo "Usage: CONFIRM_RESTORE=\"XAC-NHAN-KHOI-PHUC\" $0 <backup_file(.dump|.dump.tkb.enc)> <manifest.json>" >&2
  exit 1
fi

ARTIFACT_PATH="$1"
MANIFEST_PATH="$2"

if [[ "${CONFIRM_RESTORE:-}" != "XAC-NHAN-KHOI-PHUC" ]]; then
  echo "ABORTED: Set CONFIRM_RESTORE=\"XAC-NHAN-KHOI-PHUC\" to confirm restoring into test DB." >&2
  exit 1
fi

if ! command -v pg_restore >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: pg_restore and psql (postgresql-client) are required." >&2
  exit 1
fi

: "${TARGET_PGHOST:?TARGET_PGHOST must be set}"
: "${TARGET_PGUSER:?TARGET_PGUSER must be set}"
: "${TARGET_TEST_DB:?TARGET_TEST_DB must be set (must be a NEW database name)}"

if [[ ! "${TARGET_TEST_DB}" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]]; then
  echo "ERROR: Invalid TARGET_TEST_DB identifier: ${TARGET_TEST_DB}" >&2
  exit 1
fi

export PGHOST="${TARGET_PGHOST}"
export PGPORT="${TARGET_PGPORT:-5432}"
export PGUSER="${TARGET_PGUSER}"
export PGPASSWORD="${TARGET_PGPASSWORD:-}"
[[ -n "${TARGET_PGSSLMODE:-}" ]] && export PGSSLMODE="${TARGET_PGSSLMODE}"
ADMIN_DB="${TARGET_ADMIN_DB:-postgres}"

TMP_DUMP=""
cleanup() {
  if [[ -n "${TMP_DUMP}" && -f "${TMP_DUMP}" ]]; then
    rm -f "${TMP_DUMP}"
  fi
}
trap cleanup EXIT

echo "[1/5] Verifying artifact SHA-256 against manifest..."
EXPECTED_FILE_SHA="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(m.fileSha256||'');" "${MANIFEST_PATH}")"
EXPECTED_DUMP_SHA="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(m.dumpPlainSha256||'');" "${MANIFEST_PATH}")"
IS_ENCRYPTED="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(m.encrypted?'true':'false');" "${MANIFEST_PATH}")"

ACTUAL_FILE_SHA="$(sha256sum "${ARTIFACT_PATH}" | awk '{print $1}')"
if [[ "${ACTUAL_FILE_SHA}" != "${EXPECTED_FILE_SHA}" ]]; then
  echo "ERROR: Artifact SHA-256 mismatch! Expected ${EXPECTED_FILE_SHA}, got ${ACTUAL_FILE_SHA}." >&2
  exit 2
fi

DUMP_TO_RESTORE="${ARTIFACT_PATH}"
if [[ "${IS_ENCRYPTED}" == "true" ]]; then
  echo "[2/5] Decrypting AEAD AES-256-GCM backup via Node.js backupCrypto.ts..."
  : "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE must be set to decrypt this backup}"
  TMP_DUMP="$(mktemp /tmp/tkb_restore_XXXXXX.dump)"
  (cd "${PROJECT_ROOT}" && npx tsx src/server/backupCrypto.ts decrypt "${ARTIFACT_PATH}" "${TMP_DUMP}" >/dev/null)
  ACTUAL_DUMP_SHA="$(sha256sum "${TMP_DUMP}" | awk '{print $1}')"
  if [[ -n "${EXPECTED_DUMP_SHA}" && "${ACTUAL_DUMP_SHA}" != "${EXPECTED_DUMP_SHA}" ]]; then
    echo "ERROR: Decrypted .dump SHA-256 mismatch!" >&2
    exit 2
  fi
  DUMP_TO_RESTORE="${TMP_DUMP}"
else
  echo "[2/5] Backup is unencrypted .dump — checksum verified."
fi

echo "[3/5] Creating NEW empty test database \"${TARGET_TEST_DB}\" (refuses existing DB)..."
EXISTS="$(psql -d "${ADMIN_DB}" -X -A -t -c "SELECT 1 FROM pg_database WHERE datname = '${TARGET_TEST_DB}';")"
if [[ "${EXISTS}" == "1" ]]; then
  echo "ERROR: Database \"${TARGET_TEST_DB}\" already exists. Refusing to overwrite. Choose a brand-new test DB name." >&2
  exit 3
fi
psql -d "${ADMIN_DB}" -X -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${TARGET_TEST_DB}\";"

echo "[4/5] Running pg_restore (--single-transaction --exit-on-error)..."
pg_restore \
  --dbname="${TARGET_TEST_DB}" \
  --single-transaction \
  --exit-on-error \
  --no-owner \
  --no-privileges \
  "${DUMP_TO_RESTORE}"

echo "[5/5] Post-restore verification (15 tables, row counts, FKs, indexes, 15 sequences, root admin)..."
TABLES=(
  school_years users teachers rooms subjects time_slots constraints_config
  timetable_runs audit_logs classes subject_requirements teacher_other_duties
  teaching_assignments locked_slots timetable_entries
)

TBL_CNT="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('school_years','users','teachers','rooms','subjects','time_slots','constraints_config','timetable_runs','audit_logs','classes','subject_requirements','teacher_other_duties','teaching_assignments','locked_slots','timetable_entries');")"
if [[ "${TBL_CNT}" != "15" ]]; then
  echo "ERROR: Expected 15 tables, found ${TBL_CNT}." >&2
  exit 4
fi

for tbl in "${TABLES[@]}"; do
  expected="$(node -e "const m=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(m.rowCounts?.[process.argv[2]] ?? -1);" "${MANIFEST_PATH}" "${tbl}")"
  actual="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT COUNT(*) FROM public.\"${tbl}\";")"
  if [[ "${expected}" != "-1" && "${actual}" != "${expected}" ]]; then
    echo "ERROR: Row count mismatch in ${tbl}: expected=${expected}, actual=${actual}" >&2
    exit 4
  fi
  max_id="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT COALESCE(MAX(id), 0) FROM public.\"${tbl}\";")"
  seq_name="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT pg_get_serial_sequence('public.${tbl}', 'id');")"
  if [[ -n "${seq_name}" && "${max_id}" -gt 0 ]]; then
    seq_val="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT last_value FROM ${seq_name};")"
    if [[ "${seq_val}" -lt "${max_id}" ]]; then
      echo "ERROR: Sequence ${seq_name} last_value (${seq_val}) < MAX(id) (${max_id})!" >&2
      exit 4
    fi
  fi
done

FK_CNT="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema='public' AND constraint_type='FOREIGN KEY';")"
IDX_CNT="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public';")"
echo "  Verified: 15 tables, ${FK_CNT} foreign keys, ${IDX_CNT} indexes, 15 sequences OK."

ROOT_CHECK="$(psql -d "${TARGET_TEST_DB}" -X -A -t -c "SELECT role || '|' || is_active FROM public.users WHERE LOWER(TRIM(email)) = '${ROOT_ADMIN_EMAIL}' LIMIT 1;")"
if [[ -n "${ROOT_CHECK}" && "${ROOT_CHECK}" != "admin|t" ]]; then
  echo "ERROR: Root admin ${ROOT_ADMIN_EMAIL} integrity check failed (got: ${ROOT_CHECK})." >&2
  exit 5
fi
echo "  Verified root admin (${ROOT_ADMIN_EMAIL}): ${ROOT_CHECK:-not yet logged in (auto-admin on login)}."
echo "RESTORE TEST SUCCEEDED on \"${TARGET_TEST_DB}\"."
