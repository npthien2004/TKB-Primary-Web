#!/usr/bin/env bash
# =============================================================================
# TKB Primary Web – Standalone PostgreSQL Custom Dump Backup (Channel 1)
# =============================================================================
# Produces a standard PostgreSQL Custom Dump (.dump) containing FULL DDL + DML
# (all 15 tables, indexes, foreign keys, and serial sequences), accompanied by:
#   - manifest.json (timestamp, PostgreSQL version, schema version, 15-table row
#     counts, sequence states, and SHA-256 checksum — ZERO passwords/secrets)
#   - Optional AEAD AES-256-GCM + scrypt encryption via Node.js backupCrypto.ts
#     (does NOT use `openssl enc -aes-256-gcm`).
#
# Required environment variables (NEVER committed to git or manifest):
#   PGHOST      (Unix socket path e.g. /cloudsql/... or TCP host)
#   PGPORT      (optional, default 5432)
#   PGUSER      (PostgreSQL user with read privileges on all 15 tables & sequences)
#   PGPASSWORD  (PostgreSQL password; pass via env or .pgpass)
#   PGDATABASE  (Database name)
# Optional:
#   PGSSLMODE   (e.g. require for external PostgreSQL; disable for Unix socket)
#   BACKUP_OUT_DIR      (default: ./backups-local)
#   BACKUP_PASSPHRASE   (if set, encrypts .dump -> .dump.tkb.enc via Node.js AES-256-GCM)
# =============================================================================

set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SCHEMA_VERSION="tkb-primary-v1-15tables"

if ! command -v pg_dump >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: pg_dump and psql (postgresql-client) are required for Channel 1 (.dump) backup." >&2
  echo "Tip: Run this script from Cloud Shell, an admin workstation, or a container with postgresql-client." >&2
  exit 1
fi

: "${PGHOST:?PGHOST must be set}"
: "${PGUSER:?PGUSER must be set}"
: "${PGDATABASE:?PGDATABASE must be set}"
export PGPORT="${PGPORT:-5432}"

OUT_DIR="${BACKUP_OUT_DIR:-${PROJECT_ROOT}/backups-local}"
mkdir -p "${OUT_DIR}"

STAMP="$(date -u +%Y%m%d_%H%M%S)"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
BASE_NAME="tkb_primary_${STAMP}"
DUMP_FILE="${OUT_DIR}/${BASE_NAME}.dump"
ENC_FILE="${OUT_DIR}/${BASE_NAME}.dump.tkb.enc"
MANIFEST_FILE="${OUT_DIR}/${BASE_NAME}.manifest.json"

TABLES=(
  school_years
  users
  teachers
  rooms
  subjects
  time_slots
  constraints_config
  timetable_runs
  audit_logs
  classes
  subject_requirements
  teacher_other_duties
  teaching_assignments
  locked_slots
  timetable_entries
)

echo "[1/4] Verifying PostgreSQL version and all 15 tables..."
PG_VERSION="$(psql -X -A -t -c "SELECT version();" | tr -d '\r')"

TABLE_COUNT="$(psql -X -A -t -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('school_years','users','teachers','rooms','subjects','time_slots','constraints_config','timetable_runs','audit_logs','classes','subject_requirements','teacher_other_duties','teaching_assignments','locked_slots','timetable_entries');")"
if [[ "${TABLE_COUNT}" != "15" ]]; then
  echo "ERROR: Expected 15 tables in schema public, found ${TABLE_COUNT}." >&2
  exit 1
fi

echo "[2/4] Creating PostgreSQL Custom Dump (.dump)..."
pg_dump \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-privileges \
  --schema=public \
  --file="${DUMP_FILE}"

DUMP_SHA256="$(sha256sum "${DUMP_FILE}" | awk '{print $1}')"
DUMP_SIZE="$(wc -c < "${DUMP_FILE}" | tr -d ' ')"

echo "[3/4] Collecting 15-table row counts & sequence states (read-only)..."
ROW_COUNTS_JSON="{"
SEQS_JSON="["
for idx in "${!TABLES[@]}"; do
  tbl="${TABLES[$idx]}"
  cnt="$(psql -X -A -t -c "SELECT COUNT(*) FROM public.\"${tbl}\";")"
  seq_name="$(psql -X -A -t -c "SELECT pg_get_serial_sequence('public.${tbl}', 'id');")"
  if [[ -n "${seq_name}" ]]; then
    seq_vals="$(psql -X -A -t -F '|' -c "SELECT last_value, is_called FROM ${seq_name};")"
    seq_last="${seq_vals%%|*}"
    seq_called="${seq_vals##*|}"
    [[ "${seq_called}" == "t" ]] && seq_called_json="true" || seq_called_json="false"
  else
    seq_last="0"
    seq_called_json="false"
  fi
  sep=","
  [[ "${idx}" -eq 0 ]] && sep=""
  ROW_COUNTS_JSON+="${sep}\"${tbl}\":${cnt}"
  SEQS_JSON+="${sep}{\"table\":\"${tbl}\",\"sequenceName\":\"${seq_name}\",\"lastValue\":${seq_last},\"isCalled\":${seq_called_json}}"
done
ROW_COUNTS_JSON+="}"
SEQS_JSON+="]"

ENCRYPTED="false"
ENC_ALGO="null"
FINAL_ARTIFACT="$(basename "${DUMP_FILE}")"
FINAL_SHA256="${DUMP_SHA256}"
FINAL_SIZE="${DUMP_SIZE}"

if [[ -n "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "[4/4] Encrypting .dump using Node.js AEAD AES-256-GCM + scrypt (TKB1)..."
  (cd "${PROJECT_ROOT}" && npx tsx src/server/backupCrypto.ts encrypt "${DUMP_FILE}" "${ENC_FILE}" >/dev/null)
  rm -f "${DUMP_FILE}"
  ENCRYPTED="true"
  ENC_ALGO='"AES-256-GCM+scrypt"'
  FINAL_ARTIFACT="$(basename "${ENC_FILE}")"
  FINAL_SHA256="$(sha256sum "${ENC_FILE}" | awk '{print $1}')"
  FINAL_SIZE="$(wc -c < "${ENC_FILE}" | tr -d ' ')"
else
  echo "[4/4] BACKUP_PASSPHRASE not set — keeping unencrypted .dump (recommended: set BACKUP_PASSPHRASE)."
fi

# Write manifest.json with ZERO passwords, ZERO connection host/user, ZERO Applet ID
cat > "${MANIFEST_FILE}" <<EOF
{
  "format": "pg_custom_dump",
  "formatNotice": "Standard PostgreSQL Custom Dump (.dump) containing FULL DDL + DML (15 tables, constraints, indexes, sequences).",
  "createdAt": "${CREATED_AT}",
  "schemaVersion": "${SCHEMA_VERSION}",
  "postgresVersion": $(node -e "console.log(JSON.stringify(process.argv[1]))" "${PG_VERSION}"),
  "tableCount": 15,
  "artifactFile": "${FINAL_ARTIFACT}",
  "fileSizeBytes": ${FINAL_SIZE},
  "fileSha256": "${FINAL_SHA256}",
  "dumpPlainSha256": "${DUMP_SHA256}",
  "encrypted": ${ENCRYPTED},
  "encryptionAlgorithm": ${ENC_ALGO},
  "rowCounts": ${ROW_COUNTS_JSON},
  "sequences": ${SEQS_JSON}
}
EOF

echo "DONE:"
echo "  Artifact : ${OUT_DIR}/${FINAL_ARTIFACT}"
echo "  Manifest : ${MANIFEST_FILE}"
echo "  SHA-256  : ${FINAL_SHA256}"
