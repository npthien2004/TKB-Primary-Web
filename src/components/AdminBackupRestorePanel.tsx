import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Database,
  Download,
  FileCheck2,
  History,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Upload,
  XCircle,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { apiRequest } from '../lib/api';

interface BackupCapabilities {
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

interface BackupHistoryEntry {
  id: number;
  userEmail: string;
  userRole: string;
  action: string;
  entityType: string;
  summary: string;
  details: {
    backupId?: string;
    format?: string;
    fileSizeBytes?: number;
    fileSha256?: string;
    payloadSha256?: string;
    encrypted?: boolean;
    encryptionAlgorithm?: string | null;
    tableCount?: number;
    totalRows?: number;
    postgresVersion?: string;
    schemaVersion?: string;
    status?: string;
    errorMessage?: string;
  } | null;
  createdAt: string;
}

interface VerifyBackupResult {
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

interface RestoreBackupResult {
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

interface LastExportMeta {
  filename: string;
  backupId: string;
  fileSha256: string;
  payloadSha256: string;
  encrypted: boolean;
  sizeBytes: number;
  exportedAt: string;
}

const CONFIRM_PHRASE = 'XAC-NHAN-KHOI-PHUC';

const ACTION_LABELS: Record<string, string> = {
  BACKUP_EXPORT: 'Xuất sao lưu 15 bảng',
  BACKUP_VERIFY: 'Kiểm tra toàn vẹn',
  BACKUP_RESTORE: 'Khôi phục dữ liệu',
};

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN');
}

async function getAuthToken(): Promise<string> {
  const current = auth.currentUser;
  if (!current) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  return current.getIdToken();
}

export const AdminBackupRestorePanel: React.FC<{
  onNotify: (msg: string, type?: 'success' | 'error') => void;
  onRefresh: () => Promise<void>;
}> = ({ onNotify, onRefresh }) => {
  const [capabilities, setCapabilities] = useState<BackupCapabilities | null>(null);
  const [history, setHistory] = useState<BackupHistoryEntry[]>([]);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  // Export state
  const [encryptBackup, setEncryptBackup] = useState(true);
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportPassphraseConfirm, setExportPassphraseConfirm] = useState('');
  const [exporting, setExporting] = useState(false);
  const [lastExport, setLastExport] = useState<LastExportMeta | null>(null);

  // Verify & Restore state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [verifyPassphrase, setVerifyPassphrase] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyBackupResult | null>(null);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [confirmPhraseInput, setConfirmPhraseInput] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<RestoreBackupResult | null>(null);

  // CLI guide toggle
  const [showCliGuide, setShowCliGuide] = useState(false);

  const loadMetadata = useCallback(async () => {
    setLoadingMeta(true);
    setMetaError(null);
    try {
      const cap = await apiRequest<BackupCapabilities>('/api/admin/backups/capabilities');
      setCapabilities(cap);
      if (cap.databaseConnected) {
        const hist = await apiRequest<BackupHistoryEntry[]>('/api/admin/backups/history');
        setHistory(hist);
      } else {
        setHistory([]);
      }
    } catch (err: unknown) {
      setMetaError((err as Error).message || 'Không thể kiểm tra trạng thái hệ thống sao lưu.');
    } finally {
      setLoadingMeta(false);
    }
  }, []);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`Đã sao chép ${label}.`);
    } catch {
      onNotify(`Không thể tự động sao chép ${label}.`, 'error');
    }
  };

  const handleExport = async () => {
    if (encryptBackup) {
      if (exportPassphrase.length < 8) {
        onNotify('Mật khẩu mã hóa phải có tối thiểu 8 ký tự.', 'error');
        return;
      }
      if (exportPassphrase !== exportPassphraseConfirm) {
        onNotify('Mật khẩu xác nhận không khớp.', 'error');
        return;
      }
    }

    setExporting(true);
    try {
      const token = await getAuthToken();
      const res = await fetch('/api/admin/backups/export', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(encryptBackup ? { passphrase: exportPassphrase } : {}),
      });

      if (!res.ok) {
        let msg = `Không thể xuất bản sao lưu (${res.status}).`;
        try {
          const data = await res.json();
          if (data?.error) msg = data.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }

      const blob = await res.blob();
      const disp = res.headers.get('Content-Disposition') || '';
      const fnMatch = disp.match(/filename="([^"]+)"/);
      const filename =
        fnMatch?.[1] ||
        (encryptBackup ? 'tkb_primary_backup.tkb.enc' : 'tkb_primary_backup.ndjson.gz');

      const fileSha256 = res.headers.get('X-Backup-Sha256') || '';
      const payloadSha256 = res.headers.get('X-Backup-Payload-Sha256') || '';
      const backupId = res.headers.get('X-Backup-Id') || '';
      const isEnc = res.headers.get('X-Backup-Encrypted') === 'true';

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setLastExport({
        filename,
        backupId,
        fileSha256,
        payloadSha256,
        encrypted: isEnc,
        sizeBytes: blob.size,
        exportedAt: new Date().toISOString(),
      });
      // Immediately clear passphrases from React state
      setExportPassphrase('');
      setExportPassphraseConfirm('');
      onNotify(`Đã tạo và tải xuống bản sao lưu 15 bảng (${filename}).`);
      await loadMetadata();
    } catch (err: unknown) {
      onNotify((err as Error).message || 'Lỗi khi tạo bản sao lưu.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleVerify = async () => {
    if (!selectedFile) {
      onNotify('Vui lòng chọn tệp sao lưu (.ndjson.gz hoặc .tkb.enc).', 'error');
      return;
    }
    const maxBytes = (capabilities?.maxUploadMb || 256) * 1024 * 1024;
    if (selectedFile.size > maxBytes) {
      onNotify(
        `Tệp vượt quá giới hạn tải lên (${capabilities?.maxUploadMb || 256} MB). Vui lòng dùng CLI độc lập.`,
        'error'
      );
      return;
    }

    setVerifying(true);
    setVerifyResult(null);
    setRestoreResult(null);
    setConfirmChecked(false);
    setConfirmPhraseInput('');

    try {
      const token = await getAuthToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
      };
      if (verifyPassphrase) {
        headers['X-Backup-Passphrase-B64'] = encodeUtf8Base64(verifyPassphrase);
      }

      const res = await fetch('/api/admin/backups/verify', {
        method: 'POST',
        headers,
        body: selectedFile,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Kiểm tra thất bại (${res.status}).`);
      }

      setVerifyResult(data as VerifyBackupResult);
      if (data.valid) {
        onNotify('Tệp sao lưu hợp lệ: toàn vẹn SHA-256 và đủ 15 bảng.');
      } else {
        onNotify('Tệp sao lưu phát hiện lỗi toàn vẹn. Xem chi tiết bên dưới.', 'error');
      }
      await loadMetadata();
    } catch (err: unknown) {
      onNotify((err as Error).message || 'Không thể kiểm tra tệp sao lưu.', 'error');
    } finally {
      setVerifying(false);
    }
  };

  const handleRestore = async () => {
    if (!selectedFile || !verifyResult?.valid) {
      onNotify('Cần kiểm tra toàn vẹn (Dry-run) thành công trước khi khôi phục.', 'error');
      return;
    }
    if (!confirmChecked || confirmPhraseInput.trim() !== CONFIRM_PHRASE) {
      onNotify(`Vui lòng tick xác nhận và nhập chính xác "${CONFIRM_PHRASE}".`, 'error');
      return;
    }

    setRestoring(true);
    setRestoreResult(null);
    try {
      const token = await getAuthToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'X-Restore-Confirm': confirmPhraseInput.trim(),
      };
      if (verifyPassphrase) {
        headers['X-Backup-Passphrase-B64'] = encodeUtf8Base64(verifyPassphrase);
      }

      const res = await fetch('/api/admin/backups/restore', {
        method: 'POST',
        headers,
        body: selectedFile,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || `Khôi phục thất bại (${res.status}).`);
      }

      setRestoreResult(data as RestoreBackupResult);
      setVerifyPassphrase('');
      setConfirmChecked(false);
      setConfirmPhraseInput('');
      onNotify('Khôi phục toàn bộ 15 bảng thành công và đã kiểm tra lại sequence.');
      await loadMetadata();
      await onRefresh();
    } catch (err: unknown) {
      onNotify((err as Error).message || 'Lỗi khi khôi phục dữ liệu.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const canExecuteWebRestore = Boolean(
    capabilities?.allowWebRestore &&
      capabilities?.databaseConnected &&
      selectedFile &&
      verifyResult?.valid &&
      verifyResult.targetDbCheck.checked &&
      verifyResult.targetDbCheck.all15TablesPresent &&
      verifyResult.targetDbCheck.isTargetEmpty &&
      confirmChecked &&
      confirmPhraseInput.trim() === CONFIRM_PHRASE &&
      !restoring
  );

  return (
    <div className="space-y-6">
      {/* Header & Two-Channel Architectural Notice */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1E3A5F]/10 text-[#1E3A5F]">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                Sao lưu &amp; Khôi phục Độc lập Toàn hệ thống (15 bảng · Chỉ Quản trị viên)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Bảo vệ toàn bộ dữ liệu trường tiểu học độc lập với hạ tầng Cloud SQL / AI Studio. Hỗ trợ mã hóa AEAD{' '}
                <span className="font-mono-num font-semibold text-slate-800">AES-256-GCM + scrypt</span>, đối chiếu{' '}
                <span className="font-mono-num font-semibold text-slate-800">SHA-256</span> và kiểm tra toàn vẹn trước khi khôi phục.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={loadMetadata}
            disabled={loadingMeta}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingMeta ? 'animate-spin' : ''}`} />
            Làm mới trạng thái
          </button>
        </div>

        {/* Format distinction notice */}
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
            <div className="font-semibold text-slate-900">
              Kênh 1 · PostgreSQL Custom Dump (.dump · qua CLI)
            </div>
            <p className="mt-1 leading-relaxed text-slate-600">
              Bản sao lưu PostgreSQL chuẩn gồm đầy đủ cấu trúc DDL (bảng, khóa ngoại, chỉ mục, ràng buộc), dữ liệu và sequence. Dùng cho vận hành định kỳ và chuyển sang máy chủ PostgreSQL độc lập.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
            <div className="font-semibold text-slate-900">
              Kênh 2 · Portable Snapshot 15 bảng (.ndjson.gz / .tkb.enc · qua Web &amp; CLI)
            </div>
            <p className="mt-1 leading-relaxed text-slate-600">
              Bản sao lưu dữ liệu ứng dụng (không thay thế hoàn toàn <span className="font-mono-num">.dump</span>). Khi khôi phục sang cơ sở dữ liệu mới, đích phải đã được khởi tạo trước schema 15 bảng tương thích.
            </p>
          </div>
        </div>

        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
          <span className="font-semibold">Lưu ý quan trọng:</span> Sao lưu PostgreSQL chỉ lưu dữ liệu 15 bảng nghiệp vụ và bảng phân quyền <span className="font-mono-num">users</span>, <strong>không</strong> sao lưu hay khôi phục tài khoản Google / Firebase Authentication. Quản trị gốc <span className="font-mono-num font-semibold">npthien2004@gmail.com</span> luôn được kiểm tra và bảo vệ sau khôi phục.
        </div>

        {/* Capabilities Status Strip */}
        {metaError ? (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            {metaError}
          </div>
        ) : capabilities ? (
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs sm:grid-cols-4">
            <div>
              <div className="text-slate-500">Cơ sở dữ liệu PostgreSQL</div>
              <div
                className={`mt-0.5 font-semibold ${
                  capabilities.databaseConnected ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {capabilities.databaseConnected
                  ? `Đã kết nối (${capabilities.detectedTableCount}/${capabilities.expectedTableCount} bảng)`
                  : 'Chưa kết nối Database'}
              </div>
              {capabilities.postgresVersion && (
                <div className="mt-0.5 truncate text-[11px] text-slate-500" title={capabilities.postgresVersion}>
                  {capabilities.postgresVersion.split(',')[0]}
                </div>
              )}
            </div>
            <div>
              <div className="text-slate-500">Công cụ CLI (pg_dump)</div>
              <div className="mt-0.5 font-semibold text-slate-800">
                {capabilities.pgDumpAvailable ? 'Sẵn sàng trên máy chủ' : 'Chạy ngoài container'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Portable Snapshot: Sẵn sàng
              </div>
            </div>
            <div>
              <div className="text-slate-500">Khôi phục qua giao diện Web</div>
              <div
                className={`mt-0.5 font-semibold ${
                  capabilities.allowWebRestore ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {capabilities.allowWebRestore
                  ? 'Đang bật (chỉ DB rỗng)'
                  : 'Đang khóa (ALLOW_WEB_RESTORE=false)'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Tối đa tải lên: {capabilities.maxUploadMb} MB
              </div>
            </div>
            <div>
              <div className="text-slate-500">Phiên bản Schema</div>
              <div className="mt-0.5 font-mono-num font-semibold text-slate-800">
                {capabilities.schemaVersion}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {capabilities.missingTables.length === 0
                  ? 'Đủ 15 bảng chuẩn'
                  : `Thiếu ${capabilities.missingTables.length} bảng`}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* Section 1 & 2 Grid: Export and Verify/Restore */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Section 1: Export Portable Snapshot */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Download className="h-4 w-4 text-[#1E3A5F]" />
            <h3 className="text-sm font-semibold text-slate-900">
              1. Tạo &amp; Tải bản sao lưu toàn hệ thống (15 bảng)
            </h3>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Xuất nhất quán toàn bộ 15 bảng dữ liệu, trạng thái 15 sequence, danh sách khóa ngoại/chỉ mục và mã kiểm tra SHA-256 theo chế độ streaming.
          </p>

          <div className="mt-4 space-y-3">
            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={encryptBackup}
                onChange={(e) => setEncryptBackup(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1E3A5F]"
              />
              <span>
                <span className="font-semibold">Mã hóa tệp bằng AES-256-GCM + scrypt (.tkb.enc)</span>
                <span className="block text-[11px] text-slate-500">
                  Khuyến nghị bật khi lưu trữ ngoài hệ thống (Google Drive, ổ đĩa ngoài).
                </span>
              </span>
            </label>

            {encryptBackup && (
              <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Mật khẩu mã hóa (tối thiểu 8 ký tự)
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={exportPassphrase}
                    onChange={(e) => setExportPassphrase(e.target.value)}
                    placeholder="Nhập mật khẩu bảo vệ tệp sao lưu..."
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nhập lại mật khẩu mã hóa
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={exportPassphraseConfirm}
                    onChange={(e) => setExportPassphraseConfirm(e.target.value)}
                    placeholder="Xác nhận lại mật khẩu..."
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800">
                  Mật khẩu không được ghi vào log, không lưu trong cơ sở dữ liệu hay manifest. Nếu quên mật khẩu, tệp mã hóa không thể giải mã.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={handleExport}
              disabled={exporting || !capabilities?.databaseConnected}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#162d4a] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {exporting
                ? 'Đang đóng gói 15 bảng...'
                : encryptBackup
                  ? 'Tạo & Tải bản sao lưu mã hóa (.tkb.enc)'
                  : 'Tạo & Tải bản sao lưu nén (.ndjson.gz)'}
            </button>

            {!capabilities?.databaseConnected && !loadingMeta && (
              <p className="text-[11px] text-amber-700">
                Chức năng xuất sao lưu sẽ hoạt động sau khi cơ sở dữ liệu PostgreSQL được kết nối.
              </p>
            )}

            {lastExport && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  Đã tải xuống: <span className="font-mono-num truncate">{lastExport.filename}</span>
                </div>
                <div className="text-[11px] text-emerald-800">
                  Dung lượng: <span className="font-mono-num font-semibold">{formatBytes(lastExport.sizeBytes)}</span> ·{' '}
                  {lastExport.encrypted ? 'Đã mã hóa AES-256-GCM' : 'Gzip không mã hóa'}
                </div>
                {lastExport.fileSha256 && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-medium text-emerald-900">
                      <span>SHA-256 tệp tải về:</span>
                      <button
                        type="button"
                        onClick={() => copyText(lastExport.fileSha256, 'mã SHA-256 tệp')}
                        className="inline-flex items-center gap-1 text-[#1E3A5F] hover:underline"
                      >
                        <Copy className="h-3 w-3" /> Sao chép
                      </button>
                    </div>
                    <div className="break-all rounded bg-white/80 px-2 py-1 font-mono-num text-[11px] text-slate-800 border border-emerald-200">
                      {lastExport.fileSha256}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Section 2: Verify (Dry-run) & Restore to Empty Test DB */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-[#1E3A5F]" />
            <h3 className="text-sm font-semibold text-slate-900">
              2. Kiểm tra toàn vẹn (Dry-run) &amp; Khôi phục vào DB thử nghiệm
            </h3>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Bước kiểm tra đọc tệp theo luồng (không ghi vào cơ sở dữ liệu) để xác thực thẻ AEAD, đối chiếu SHA-256, kiểm tra đủ 15 bảng, 15 sequence và tài khoản Quản trị gốc.
          </p>

          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50">
                <Upload className="h-4 w-4 text-[#1E3A5F]" />
                Chọn tệp sao lưu (.ndjson.gz / .tkb.enc)
                <input
                  type="file"
                  accept=".gz,.enc"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    setVerifyResult(null);
                    setRestoreResult(null);
                    setConfirmChecked(false);
                    setConfirmPhraseInput('');
                  }}
                  className="hidden"
                />
              </label>

              {selectedFile && (
                <div className="text-xs text-slate-700">
                  <span className="font-mono-num font-semibold">{selectedFile.name}</span>{' '}
                  <span className="text-slate-500">({formatBytes(selectedFile.size)})</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-7">
                <label className="block text-xs font-medium text-slate-700">
                  Mật khẩu giải mã (chỉ nhập nếu là tệp <span className="font-mono-num">.tkb.enc</span>)
                </label>
                <div className="relative mt-1">
                  <KeyRound className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="password"
                    autoComplete="off"
                    value={verifyPassphrase}
                    onChange={(e) => setVerifyPassphrase(e.target.value)}
                    placeholder="Để trống nếu tệp .ndjson.gz không mã hóa..."
                    className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex items-end sm:col-span-5">
                <button
                  type="button"
                  onClick={handleVerify}
                  disabled={!selectedFile || verifying}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#1E3A5F] bg-white px-4 py-1.5 text-xs font-semibold text-[#1E3A5F] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {verifying ? 'Đang kiểm tra...' : 'Kiểm tra toàn vẹn (Dry-run)'}
                </button>
              </div>
            </div>

            {/* Verification Report */}
            {verifyResult && (
              <div
                className={`rounded-md border p-4 text-xs space-y-3 ${
                  verifyResult.valid
                    ? 'border-emerald-200 bg-emerald-50/50'
                    : 'border-red-200 bg-red-50/60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    {verifyResult.valid ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        <span className="text-emerald-900">
                          Tệp sao lưu HỢP LỆ — Đủ {verifyResult.tableCount}/15 bảng, {verifyResult.totalRows} bản ghi
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle className="h-4 w-4 text-red-700" />
                        <span className="text-red-900">Tệp sao lưu KHÔNG HỢP LỆ</span>
                      </>
                    )}
                  </div>
                  <span className="font-mono-num text-[11px] text-slate-600">
                    {verifyResult.encrypted ? 'AES-256-GCM' : 'Gzip'} · {verifyResult.sequencesCount} sequences
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 text-[11px] text-slate-700 sm:grid-cols-2">
                  <div>
                    <span className="text-slate-500">Thời điểm sao lưu:</span>{' '}
                    <span className="font-mono-num font-medium">{formatDateTime(verifyResult.createdAt)}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Đối chiếu SHA-256:</span>{' '}
                    <span className={verifyResult.sha256Matched ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                      {verifyResult.sha256Matched ? 'Khớp chính xác' : 'Không khớp'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Quản trị gốc ({verifyResult.rootAdminInBackup.email}):</span>{' '}
                    <span
                      className={
                        verifyResult.rootAdminInBackup.found &&
                        verifyResult.rootAdminInBackup.role === 'admin' &&
                        verifyResult.rootAdminInBackup.isActive
                          ? 'font-semibold text-emerald-700'
                          : 'font-semibold text-amber-700'
                      }
                    >
                      {verifyResult.rootAdminInBackup.found
                        ? `Có (${verifyResult.rootAdminInBackup.role}, ${verifyResult.rootAdminInBackup.isActive ? 'đang hoạt động' : 'bị khóa'})`
                        : 'Chưa có trong bản sao lưu'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Cơ sở dữ liệu đích hiện tại:</span>{' '}
                    {verifyResult.targetDbCheck.checked ? (
                      <span
                        className={
                          verifyResult.targetDbCheck.isTargetEmpty && verifyResult.targetDbCheck.all15TablesPresent
                            ? 'font-semibold text-emerald-700'
                            : 'font-semibold text-amber-700'
                        }
                      >
                        {!verifyResult.targetDbCheck.all15TablesPresent
                          ? `Thiếu ${verifyResult.targetDbCheck.missingTables.length} bảng`
                          : verifyResult.targetDbCheck.isTargetEmpty
                            ? 'Rỗng (sẵn sàng khôi phục thử nghiệm)'
                            : `Đang có ${verifyResult.targetDbCheck.existingBusinessRows} bản ghi nghiệp vụ (bị chặn ghi đè)`}
                      </span>
                    ) : (
                      <span className="text-slate-500">Chưa kết nối DB đích</span>
                    )}
                  </div>
                </div>

                {/* Compact 15-table breakdown */}
                {Object.keys(verifyResult.rowCounts).length > 0 && (
                  <div className="rounded border border-slate-200 bg-white p-2.5">
                    <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                      Số bản ghi chi tiết theo 15 bảng:
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] sm:grid-cols-3">
                      {Object.entries(verifyResult.rowCounts).map(([tbl, cnt]) => (
                        <div key={tbl} className="flex items-center justify-between gap-2">
                          <span className="font-mono-num text-slate-600 truncate">{tbl}</span>
                          <span className="font-mono-num font-semibold text-slate-900">{cnt}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {verifyResult.errors.length > 0 && (
                  <div className="rounded border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-800 space-y-1">
                    <div className="font-semibold">Lỗi phát hiện:</div>
                    {verifyResult.errors.map((e, idx) => (
                      <div key={idx}>• {e}</div>
                    ))}
                  </div>
                )}

                {verifyResult.warnings.length > 0 && (
                  <div className="rounded border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900 space-y-1">
                    <div className="font-semibold">Cảnh báo:</div>
                    {verifyResult.warnings.map((w, idx) => (
                      <div key={idx}>• {w}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Two-step Restore Zone */}
            <div className="rounded-md border border-red-200 bg-red-50/40 p-4 space-y-3">
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 h-4 w-4 text-red-700 shrink-0" />
                <div className="text-xs">
                  <div className="font-semibold text-red-900">
                    Vùng khôi phục có bảo vệ (Chỉ cho phép trên Database thử nghiệm rỗng)
                  </div>
                  <p className="mt-0.5 leading-relaxed text-red-800">
                    Hệ thống không bao giờ ghi đè cơ sở dữ liệu đang có dữ liệu trường học và không nhận chuỗi kết nối từ giao diện web. Để chuyển sang máy chủ PostgreSQL khác, hãy dùng quy trình CLI độc lập ở mục 4 bên dưới.
                  </p>
                </div>
              </div>

              {!capabilities?.allowWebRestore ? (
                <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                  <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                  <span>
                    Khôi phục qua giao diện web hiện đang <strong>khóa mặc định</strong> (<span className="font-mono-num">ALLOW_WEB_RESTORE != "true"</span>) để bảo vệ dữ liệu vận hành. Bạn vẫn có thể chạy <strong>Kiểm tra toàn vẹn (Dry-run)</strong> bất cứ lúc nào.
                  </span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmChecked}
                      onChange={(e) => setConfirmChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-red-700"
                    />
                    <span>
                      Tôi xác nhận cơ sở dữ liệu đích hiện là môi trường thử nghiệm rỗng, đã có sẵn schema 15 bảng và đã kiểm tra toàn vẹn tệp sao lưu thành công.
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={confirmPhraseInput}
                      onChange={(e) => setConfirmPhraseInput(e.target.value)}
                      placeholder={`Nhập chính xác: ${CONFIRM_PHRASE}`}
                      className="flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono-num text-xs text-slate-900 focus:border-red-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleRestore}
                      disabled={!canExecuteWebRestore}
                      className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {restoring ? 'Đang khôi phục...' : 'Thực hiện Khôi phục vào DB thử nghiệm'}
                    </button>
                  </div>
                </div>
              )}

              {restoreResult && (
                <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    Khôi phục hoàn tất: {restoreResult.restoredTables}/15 bảng · {restoreResult.totalRows} bản ghi
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    Sequences đã đồng bộ &amp; kiểm tra: {restoreResult.sequencesVerified} · Khóa ngoại: {restoreResult.foreignKeysCount} · Chỉ mục: {restoreResult.indexesCount} · Quản trị gốc: {restoreResult.rootAdminVerified ? 'Đạt' : 'Cần kiểm tra'}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Section 3: Backup Audit History */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#1E3A5F]" />
            <h3 className="text-sm font-semibold text-slate-900">
              3. Lịch sử sao lưu, kiểm tra &amp; khôi phục
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            Tệp sao lưu truyền trực tiếp về máy Quản trị viên (không lưu tồn dư trên đĩa tạm máy chủ)
          </span>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2.5">Thời gian</th>
                <th className="px-3 py-2.5">Hành động</th>
                <th className="px-3 py-2.5">Người thực hiện</th>
                <th className="px-3 py-2.5">Định dạng</th>
                <th className="px-3 py-2.5 text-right">Bản ghi / Dung lượng</th>
                <th className="px-3 py-2.5">SHA-256</th>
                <th className="px-3 py-2.5">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                    {capabilities?.databaseConnected
                      ? 'Chưa có lượt sao lưu hoặc kiểm tra toàn vẹn nào được ghi nhận.'
                      : 'Chưa kết nối cơ sở dữ liệu nên chưa có lịch sử thao tác.'}
                  </td>
                </tr>
              ) : (
                history.map((item) => {
                  const d = item.details || {};
                  const sha = d.fileSha256 || d.payloadSha256 || '';
                  const ok = d.status !== 'failed';
                  return (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono-num text-slate-600 whitespace-nowrap">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900 whitespace-nowrap">
                        {ACTION_LABELS[item.action] || item.action}
                      </td>
                      <td className="px-3 py-2 text-slate-700">{item.userEmail}</td>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                        {d.encrypted ? 'AES-256-GCM (.tkb.enc)' : 'Gzip (.ndjson.gz)'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono-num text-slate-700 whitespace-nowrap">
                        {typeof d.totalRows === 'number' ? `${d.totalRows} dòng` : '—'}
                        {typeof d.fileSizeBytes === 'number' ? ` · ${formatBytes(d.fileSizeBytes)}` : ''}
                      </td>
                      <td className="px-3 py-2 font-mono-num text-slate-600">
                        {sha ? (
                          <button
                            type="button"
                            onClick={() => copyText(sha, 'mã SHA-256')}
                            title={sha}
                            className="inline-flex items-center gap-1 hover:text-[#1E3A5F]"
                          >
                            {sha.slice(0, 12)}…
                            <Copy className="h-3 w-3" />
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={`font-semibold ${ok ? 'text-emerald-700' : 'text-red-700'}`}
                        >
                          {ok ? 'Thành công' : 'Thất bại'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 4: Independent CLI Guide */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <button
          type="button"
          onClick={() => setShowCliGuide((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#1E3A5F]" />
            <h3 className="text-sm font-semibold text-slate-900">
              4. Quy trình Sao lưu &amp; Khôi phục Độc lập qua CLI (Chuyển sang máy chủ PostgreSQL khác)
            </h3>
          </div>
          <span className="text-xs font-medium text-[#1E3A5F]">
            {showCliGuide ? 'Thu gọn' : 'Xem câu lệnh CLI'}
          </span>
        </button>

        {showCliGuide && (
          <div className="mt-4 space-y-4 text-xs text-slate-700">
            <div>
              <div className="font-semibold text-slate-900">
                A. Kênh 1 — Sao lưu PostgreSQL Custom Dump (.dump + manifest.json + SHA-256 + tùy chọn AES-256-GCM):
              </div>
              <pre className="mt-1.5 overflow-x-auto rounded-md bg-slate-900 p-3 font-mono-num text-[11px] text-slate-100">
{`SQL_HOST="<host>" SQL_PORT="5432" SQL_USER="<user>" SQL_PASSWORD="<password>" SQL_DB_NAME="<db>" \\
BACKUP_PASSPHRASE="<mat-khau-toi-thieu-8-ky-tu>" \\
./scripts/pg-backup.sh ./backups`}
              </pre>
            </div>

            <div>
              <div className="font-semibold text-slate-900">
                B. Kênh 1 — Khôi phục bản .dump vào một Database thử nghiệm mới (không ghi đè DB hiện tại):
              </div>
              <pre className="mt-1.5 overflow-x-auto rounded-md bg-slate-900 p-3 font-mono-num text-[11px] text-slate-100">
{`PGHOST="<target-host>" PGPORT="5432" PGUSER="<target-user>" PGPASSWORD="<target-password>" \\
TARGET_DB_NAME="tkb_test_restore" CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC" \\
BACKUP_PASSPHRASE="<mat-khau-giai-ma>" \\
./scripts/pg-restore-test.sh ./backups/<ten-tep>.dump.tkb.enc`}
              </pre>
            </div>

            <div>
              <div className="font-semibold text-slate-900">
                C. Kênh 2 — Kiểm tra &amp; Khôi phục Portable Snapshot (.ndjson.gz / .tkb.enc) vào DB rỗng đã có schema 15 bảng:
              </div>
              <pre className="mt-1.5 overflow-x-auto rounded-md bg-slate-900 p-3 font-mono-num text-[11px] text-slate-100">
{`# Bước 1: Chạy kiểm tra (Dry-run)
BACKUP_PASSPHRASE="<mat-khau>" npx tsx scripts/portable-restore-cli.ts verify ./backups/<ten-tep>.tkb.enc

# Bước 2: Khôi phục vào DB thử nghiệm rỗng (đã chạy drizzle schema)
TARGET_SQL_HOST="<target-host>" TARGET_SQL_PORT="5432" TARGET_SQL_USER="<user>" \\
TARGET_SQL_PASSWORD="<password>" TARGET_SQL_DB_NAME="tkb_test_restore" \\
CONFIRM_RESTORE="XAC-NHAN-KHOI-PHUC" BACKUP_PASSPHRASE="<mat-khau>" \\
npx tsx scripts/portable-restore-cli.ts restore ./backups/<ten-tep>.tkb.enc`}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
