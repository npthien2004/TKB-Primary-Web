import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { apiDownloadFile, apiRequest } from '../lib/api';

interface TeacherImportPreview {
  rowCount: number;
  toCreateCount: number;
  toUpdateCount: number;
  normalizedTeachers: {
    rowNumber: number;
    action: 'create' | 'update';
    code: string;
    fullName: string;
    department: string;
    position: string;
    roles: string[];
    capableSubjects: string[];
    quotaPeriods: number;
    maxConsecutive: number;
    preferences: string;
    status: 'active' | 'inactive';
  }[];
  errors: { row: number; column: string; message: string }[];
  warnings: { row: number; column: string; message: string }[];
  committed: boolean;
}

interface TeacherExcelImportModalProps {
  open: boolean;
  schoolYearId: number;
  schoolYearCode: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const TeacherExcelImportModal: React.FC<TeacherExcelImportModalProps> = ({
  open,
  schoolYearId,
  schoolYearCode,
  onClose,
  onSuccess,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [conflictMode, setConflictMode] = useState<'reject' | 'update'>('reject');
  const [fileName, setFileName] = useState<string>('');
  const [fileBase64, setFileBase64] = useState<string>('');
  const [preview, setPreview] = useState<TeacherImportPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  if (!open) return null;

  const resetState = () => {
    setFileName('');
    setFileBase64('');
    setPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const runPreview = async (base64: string, mode: 'reject' | 'update') => {
    setLoading(true);
    try {
      const data = await apiRequest<TeacherImportPreview>(
        `/api/school-years/${schoolYearId}/import-xlsx`,
        {
          method: 'POST',
          body: {
            entityType: 'teachers',
            fileBase64: base64,
            conflictMode: mode,
            commit: false,
          },
        }
      );
      setPreview(data);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
      setPreview(null);
    } finally {
      setLoading(false);
    }
  };

  const processFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      onNotify('Vui lòng chọn tệp Excel định dạng .xlsx.', 'error');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onNotify('Kích thước tệp vượt quá giới hạn 5 MB.', 'error');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      const base64 = raw.includes(',') ? raw.split(',')[1] : raw;
      setFileBase64(base64);
      runPreview(base64, conflictMode);
    };
    reader.readAsDataURL(file);
  };

  const handleModeChange = (nextMode: 'reject' | 'update') => {
    setConflictMode(nextMode);
    if (fileBase64) {
      runPreview(fileBase64, nextMode);
    }
  };

  const handleCommit = async () => {
    if (!fileBase64 || !preview || preview.errors.length > 0) return;
    setCommitting(true);
    try {
      const res = await apiRequest<TeacherImportPreview>(
        `/api/school-years/${schoolYearId}/import-xlsx`,
        {
          method: 'POST',
          body: {
            entityType: 'teachers',
            fileBase64,
            conflictMode,
            commit: true,
          },
        }
      );
      await onSuccess();
      onNotify(
        `Đã nhập danh sách giáo viên thành công (Thêm mới: ${res.toCreateCount}, Cập nhật: ${res.toUpdateCount}).`
      );
      resetState();
      onClose();
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setCommitting(false);
    }
  };

  const handleDownloadErrors = async () => {
    if (!preview || preview.errors.length === 0) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Phiên đăng nhập đã hết hạn.');
      const res = await fetch('/api/import-error-report', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ errors: preview.errors }),
      });
      if (!res.ok) throw new Error('Không thể tải báo cáo lỗi.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BaoCaoLoi_GiaoVien_${schoolYearCode}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Nhập danh sách Giáo viên từ tệp Excel (.xlsx)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Năm học {schoolYearCode} · Hỗ trợ cột mẫu chuẩn (MaGV, HoTen, ToChuyenMon...) hoặc tiêu đề tiếng Việt có dấu (Mã GV, Họ và tên...).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              resetState();
              onClose();
            }}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Step 1 bar: Template + Conflict mode */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-200 bg-slate-50/70 p-4">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-slate-800">
                1. Biểu mẫu Excel chuẩn đầu vào
              </div>
              <div className="text-xs text-slate-500">
                Gồm sheet dữ liệu mẫu và sheet hướng dẫn chi tiết từng cột.
              </div>
              <div className="text-xs text-slate-600">
                Mã vai trò cột <span className="font-mono-num font-semibold">VaiTro</span>: <span className="font-mono-num font-semibold">GVCN</span>, <span className="font-mono-num font-semibold">GVBM</span>, <span className="font-mono-num font-semibold">Kiêm nhiệm</span>, <span className="font-mono-num font-semibold">TPT</span> (Tổng phụ trách), <span className="font-mono-num font-semibold">HP</span> (Hiệu phó), <span className="font-mono-num font-semibold">HT</span> (Hiệu trưởng), <span className="font-mono-num font-semibold">TT</span> (Tổ trưởng), <span className="font-mono-num font-semibold">TP</span> (Tổ phó), <span className="font-mono-num font-semibold">BGH</span>.
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                apiDownloadFile(
                  '/api/templates/01_DanhSach_GiaoVien',
                  '01_DanhSach_GiaoVien.xlsx'
                )
              }
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#1E3A5F]" />
              Tải mẫu 01_DanhSach_GiaoVien.xlsx
            </button>
          </div>

          {/* Conflict mode selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-slate-700">
              2. Xử lý khi Mã giáo viên đã tồn tại trong năm học:
            </span>
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => handleModeChange('reject')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  conflictMode === 'reject'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Chỉ thêm mới (báo lỗi nếu trùng)
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('update')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  conflictMode === 'update'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Cập nhật hồ sơ nếu trùng Mã GV
              </button>
            </div>
          </div>

          {/* Upload Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) processFile(f);
            }}
            className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
              dragOver
                ? 'border-[#1E3A5F] bg-slate-50'
                : 'border-slate-300 bg-white hover:border-slate-400'
            }`}
          >
            <FileSpreadsheet className="mx-auto h-8 w-8 text-[#1E3A5F]" />
            <div className="mt-2 text-sm font-medium text-slate-900">
              {fileName ? `Đã chọn tệp: ${fileName}` : 'Kéo thả tệp Excel (.xlsx) vào đây hoặc chọn từ máy tính'}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Hệ thống sẽ kiểm tra mã trùng, thiếu họ tên, định mức tiết trước khi ghi vào cơ sở dữ liệu.
            </p>
            <div className="mt-4 flex items-center justify-center gap-2.5">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-xs font-medium text-white hover:bg-[#162d4a]">
                <Upload className="h-3.5 w-3.5" />
                {loading ? 'Đang đọc và kiểm tra...' : fileName ? 'Chọn tệp khác' : 'Chọn tệp .xlsx'}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) processFile(f);
                  }}
                />
              </label>
              {fileName && (
                <button
                  type="button"
                  onClick={resetState}
                  className="rounded-md border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Xóa chọn
                </button>
              )}
            </div>
          </div>

          {/* Preview & Validation Results */}
          {preview && (
            <div className="space-y-4">
              {/* Stats line */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-200 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-slate-700">
                  <span>
                    Tổng dòng: <strong className="font-mono-num text-slate-900">{preview.rowCount}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Thêm mới: <strong className="font-mono-num text-emerald-700">{preview.toCreateCount}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Cập nhật: <strong className="font-mono-num text-[#1E3A5F]">{preview.toUpdateCount}</strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={preview.errors.length > 0 ? 'font-semibold text-red-700' : 'text-emerald-700'}>
                    {preview.errors.length === 0
                      ? '0 lỗi nghiêm trọng (Hợp lệ)'
                      : `${preview.errors.length} lỗi cần sửa`}
                  </span>
                </div>

                {preview.errors.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadErrors}
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tải báo cáo lỗi (.xlsx)
                  </button>
                )}
              </div>

              {/* Error List */}
              {preview.errors.length > 0 && (
                <div className="rounded-md border border-red-200 bg-red-50 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-red-800">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    Phát hiện {preview.errors.length} lỗi nghiêm trọng – Không thể ghi dữ liệu cho đến khi sửa xong
                  </div>
                  <div className="mt-2 max-h-40 overflow-y-auto">
                    <table className="w-full text-left text-xs text-red-800">
                      <thead className="border-b border-red-200 text-[11px] font-semibold">
                        <tr>
                          <th className="py-1.5 pr-3">Dòng</th>
                          <th className="py-1.5 pr-3">Cột</th>
                          <th className="py-1.5">Mô tả lỗi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100">
                        {preview.errors.map((e, i) => (
                          <tr key={i}>
                            <td className="py-1.5 pr-3 font-mono-num font-semibold">{e.row}</td>
                            <td className="py-1.5 pr-3 font-mono-num">{e.column}</td>
                            <td className="py-1.5">{e.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Warnings */}
              {preview.warnings.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    Lưu ý ({preview.warnings.length} cảnh báo nhẹ – vẫn cho phép nhập):
                  </div>
                  <ul className="mt-1 list-disc pl-5 space-y-0.5">
                    {preview.warnings.slice(0, 8).map((w, idx) => (
                      <li key={idx}>
                        Dòng {w.row} ({w.column}): {w.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Normalized Teacher Preview Table */}
              <div className="overflow-x-auto rounded-md border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Dòng</th>
                      <th className="px-3 py-2">Thao tác</th>
                      <th className="px-3 py-2">Mã GV</th>
                      <th className="px-3 py-2">Họ và tên</th>
                      <th className="px-3 py-2">Tổ / Chức vụ</th>
                      <th className="px-3 py-2">Vai trò</th>
                      <th className="px-3 py-2">Môn năng lực</th>
                      <th className="px-3 py-2 text-right">Định mức</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.normalizedTeachers.map((t) => (
                      <tr key={`${t.rowNumber}-${t.code}`} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono-num text-slate-400">{t.rowNumber}</td>
                        <td className="px-3 py-2 font-medium">
                          {t.action === 'update' ? (
                            <span className="text-[#1E3A5F]">Cập nhật</span>
                          ) : (
                            <span className="text-emerald-700">Thêm mới</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono-num font-semibold text-slate-900">
                          {t.code || '—'}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {t.fullName || '—'}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {t.department} · {t.position}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{t.roles.join(', ')}</td>
                        <td className="px-3 py-2 font-mono-num text-slate-600">
                          {t.capableSubjects.join(', ') || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num text-slate-800">
                          {t.quotaPeriods}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-6 py-4">
          <div className="text-xs text-slate-500">
            {preview && preview.errors.length === 0 ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                Dữ liệu hợp lệ, sẵn sàng lưu vào cơ sở dữ liệu.
              </span>
            ) : (
              'Tải tệp .xlsx lên để xem trước trước khi ghi dữ liệu.'
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                resetState();
                onClose();
              }}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!preview || preview.errors.length > 0 || committing || loading}
              onClick={handleCommit}
              className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap"
            >
              {committing
                ? 'Đang nhập dữ liệu...'
                : preview
                ? `Xác nhận nhập ${preview.rowCount} giáo viên`
                : 'Xác nhận nhập'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
