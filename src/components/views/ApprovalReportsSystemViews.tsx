import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Send,
  Shield,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  APPROVAL_LABELS,
  AppUser,
  AuditLogItem,
  canApprove,
  canEditData,
  ROLE_LABELS,
  RUN_STATUS_LABELS,
  TimetableRun,
  UserRole,
  YearBundle,
} from '../../types/tkb';
import { auth } from '../../lib/firebase';
import { apiDownloadFile, apiRequest } from '../../lib/api';
import { calculateTeacherQuotaBreakdown, PRIMARY_STANDARD_QUOTA } from '../../lib/quotaRules';
import {
  buildHomeroomTeacherIdSet,
  isNonHomeroomTeacher,
  isSubjectTeacherGVBM,
} from '../../lib/teacherFormat';
import { ConfirmDialog } from '../ConfirmDialog';
import { AdminBackupRestorePanel } from '../AdminBackupRestorePanel';

interface BaseProps {
  bundle: YearBundle;
  user: AppUser;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

// =========================================================================
// SCREEN 14: PHÊ DUYỆT THỜI KHÓA BIỂU
// =========================================================================
export const ApprovalsView: React.FC<BaseProps & { onOpenRun: (id: number) => void }> = ({
  bundle,
  user,
  onRefresh,
  onNotify,
  onOpenRun,
}) => {
  const [decisionModal, setDecisionModal] = useState<{
    run: TimetableRun;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [note, setNote] = useState('');
  const [submitTarget, setSubmitTarget] = useState<TimetableRun | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async () => {
    if (!submitTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/api/runs/${submitTarget.id}/submit`, { method: 'POST' });
      await onRefresh();
      setSubmitTarget(null);
      onNotify(`Đã trình duyệt phương án "${submitTarget.name}" lên Ban giám hiệu.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionModal) return;
    setBusy(true);
    try {
      await apiRequest(`/api/runs/${decisionModal.run.id}/approve`, {
        method: 'POST',
        body: { decision: decisionModal.decision, note },
      });
      await onRefresh();
      onNotify(
        decisionModal.decision === 'approved'
          ? `Đã phê duyệt chính thức phương án "${decisionModal.run.name}".`
          : `Đã trả lại phương án "${decisionModal.run.name}" để chỉnh sửa.`
      );
      setDecisionModal(null);
      setNote('');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Trình duyệt & Phê duyệt Thời khóa biểu</h1>
        <p className="mt-1 text-sm text-slate-600">
          Người xếp TKB trình phương án hợp lệ lên Hiệu trưởng / Phó Hiệu trưởng. Phương án đã phê duyệt được bảo vệ theo ràng buộc HC16 và mọi chỉnh sửa đều ghi nhật ký.
        </p>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Phương án</th>
              <th className="px-3 py-3">Chất lượng</th>
              <th className="px-3 py-3">Trạng thái duyệt</th>
              <th className="px-3 py-3">Người trình / Người duyệt</th>
              <th className="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {bundle.runs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">
                  Chưa có phương án TKB nào để trình duyệt.
                </td>
              </tr>
            ) : (
              bundle.runs.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onOpenRun(r.id)}
                      className="text-left font-semibold text-[#1E3A5F] hover:underline"
                    >
                      v{r.versionNumber} · {r.name}
                    </button>
                    <div className="text-xs text-slate-500">
                      Tạo bởi {r.createdByEmail} · {new Date(r.createdAt).toLocaleString('vi-VN')}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-xs">
                    <div className={RUN_STATUS_LABELS[r.status]?.colorClass}>
                      {RUN_STATUS_LABELS[r.status]?.label}
                    </div>
                    <div className="font-mono-num text-slate-600">
                      {r.score}đ · {r.totalGaps} trống · {r.morningCoreViolations} Toán/TV chiều
                    </div>
                  </td>
                  <td className="px-3 py-3 text-xs font-semibold">
                    <span className={APPROVAL_LABELS[r.approvalStatus]?.colorClass}>
                      {APPROVAL_LABELS[r.approvalStatus]?.label}
                    </span>
                    {r.approvalNote && (
                      <div className="mt-0.5 font-normal text-slate-500">{r.approvalNote}</div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-xs text-slate-600">
                    {r.submittedByEmail && <div>Trình: {r.submittedByEmail}</div>}
                    {r.approvedByEmail && <div>Duyệt: {r.approvedByEmail}</div>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      {canEditData(user.role) &&
                        r.status !== 'infeasible' &&
                        (r.approvalStatus === 'draft' || r.approvalStatus === 'rejected') && (
                          <button
                            type="button"
                            onClick={() => setSubmitTarget(r)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Send className="h-3.5 w-3.5" /> Trình duyệt
                          </button>
                        )}
                      {canApprove(user.role) && r.status !== 'infeasible' && r.approvalStatus !== 'approved' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionModal({ run: r, decision: 'approved' });
                              setNote('');
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Phê duyệt
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionModal({ run: r, decision: 'rejected' });
                              setNote('');
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Trả sửa
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(submitTarget)}
        title={`Trình duyệt "${submitTarget?.name}"?`}
        description="Phương án sẽ chuyển sang trạng thái Chờ phê duyệt để Hiệu trưởng hoặc Phó Hiệu trưởng xem xét và ký duyệt."
        confirmLabel="Trình duyệt"
        loading={busy}
        onConfirm={handleSubmit}
        onCancel={() => setSubmitTarget(null)}
      />

      {decisionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleApproveDecision}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <h2 className="text-base font-bold text-slate-900">
              {decisionModal.decision === 'approved'
                ? 'Xác nhận Phê duyệt chính thức'
                : 'Yêu cầu chỉnh sửa lại phương án'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">Phương án: {decisionModal.run.name}</p>
            <div className="mt-4">
              <label className="block text-xs font-medium text-slate-700">Ý kiến / Ghi chú phê duyệt</label>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Nhập ý kiến chỉ đạo hoặc lý do..."
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDecisionModal(null)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={busy}
                className={`rounded-md px-4 py-2 text-sm font-medium text-white ${
                  decisionModal.decision === 'approved'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {decisionModal.decision === 'approved' ? 'Phê duyệt chính thức' : 'Xác nhận trả sửa'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// =========================================================================
// SCREEN 15A: BÁO CÁO & THỐNG KÊ CHẤT LƯỢNG TKB
// =========================================================================
export const ReportsView: React.FC<BaseProps> = ({ bundle, onNotify }) => {
  const validRuns = bundle.runs.filter((r) => r.status !== 'infeasible');
  const [selectedRunId, setSelectedRunId] = useState<string>(String(validRuns[0]?.id || ''));
  const [reportTab, setReportTab] = useState<'gaps' | 'teacher_load' | 'class_quota'>('gaps');

  useEffect(() => {
    if (validRuns.length === 0) {
      setSelectedRunId('');
      return;
    }
    if (!validRuns.some((r) => String(r.id) === selectedRunId)) {
      setSelectedRunId(String(validRuns[0].id));
    }
  }, [bundle.schoolYear.id, bundle.runs.length]);

  const activeRun = useMemo(
    () => validRuns.find((r) => String(r.id) === selectedRunId) || validRuns[0] || null,
    [validRuns, selectedRunId]
  );

  const teacherLoadRows = useMemo(() => {
    const duties = bundle.otherDuties || [];
    return bundle.teachers.map((t) => {
      const assigned = bundle.assignments
        .filter((a) => a.teacherId === t.id)
        .reduce((sum, a) => sum + a.periodsPerWeek, 0);
      const teacherDuties = duties.filter((d) => d.teacherId === t.id);
      const otherDutyPeriods = teacherDuties.reduce((sum, d) => sum + d.equivalentPeriods, 0);
      const totalPeriods = assigned + otherDutyPeriods;
      return {
        ...t,
        assigned,
        teacherDuties,
        otherDutyPeriods,
        totalPeriods,
        diff: totalPeriods - t.quotaPeriods,
      };
    });
  }, [bundle.teachers, bundle.assignments, bundle.otherDuties]);

  const classQuotaRows = useMemo(() => {
    const teacherById = new Map(bundle.teachers.map((t) => [t.id, t]));
    return bundle.classes.map((c) => {
      const required = bundle.requirements
        .filter((r) => r.grade === c.grade)
        .reduce((sum, r) => sum + r.periodsPerWeek, 0);
      const assigned = bundle.assignments
        .filter((a) => a.classId === c.id)
        .reduce((sum, a) => sum + a.periodsPerWeek, 0);
      return {
        ...c,
        homeroomName: c.homeroomTeacherId ? teacherById.get(c.homeroomTeacherId)?.fullName || '—' : 'Chưa gán',
        required,
        assigned,
        diff: assigned - required,
      };
    });
  }, [bundle.classes, bundle.teachers, bundle.requirements, bundle.assignments]);

  const totalAssignedPeriods = useMemo(
    () => bundle.assignments.reduce((sum, a) => sum + a.periodsPerWeek, 0),
    [bundle.assignments]
  );
  const totalRequiredPeriods = useMemo(
    () => classQuotaRows.reduce((sum, c) => sum + c.required, 0),
    [classQuotaRows]
  );
  const overQuotaTeachers = useMemo(
    () => teacherLoadRows.filter((t) => t.diff > 0).length,
    [teacherLoadRows]
  );

  const [busyPdf, setBusyPdf] = useState(false);

  const downloadReport = async (scope: 'assignments' | 'gaps') => {
    try {
      const qs = new URLSearchParams({
        scope,
        ...(activeRun ? { runId: String(activeRun.id) } : {}),
      });
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/export-xlsx?${qs.toString()}`,
        `BaoCao_${bundle.schoolYear.code}_${scope}.xlsx`
      );
      onNotify('Đã tải xuống tệp báo cáo Excel (.xlsx) thành công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  const downloadPdfReport = async () => {
    setBusyPdf(true);
    try {
      const scope =
        reportTab === 'gaps'
          ? 'reports_gaps'
          : reportTab === 'teacher_load'
          ? 'reports_teacher_load'
          : 'reports_class_quota';
      const qs = new URLSearchParams({
        scope,
        ...(activeRun ? { runId: String(activeRun.id) } : {}),
      });
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/export-pdf?${qs.toString()}`,
        `BaoCao_${bundle.schoolYear.code}_${reportTab}.pdf`
      );
      onNotify('Đã tải xuống báo cáo PDF (.pdf) thành công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusyPdf(false);
    }
  };

  const handlePrintReport = () => {
    try {
      window.print();
    } catch {
      onNotify(
        'Trình duyệt đang chặn hộp thoại in trực tiếp. Vui lòng dùng nút "Xuất PDF (.pdf)".',
        'error'
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="hidden print-only mb-4 text-center">
        <div className="text-lg font-bold uppercase">
          {reportTab === 'gaps'
            ? 'BÁO CÁO TIẾT TRỐNG & ĐÁNH GIÁ ƯU TIÊN MỀM'
            : reportTab === 'teacher_load'
            ? 'BÁO CÁO ĐỐI CHIẾU TẢI GIẢNG DẠY GIÁO VIÊN'
            : 'BÁO CÁO ĐỐI CHIẾU ĐỊNH MỨC LỚP HỌC'}
        </div>
        <div className="text-xs text-slate-600">
          {bundle.schoolYear.name}
          {activeRun ? ` · Phương án: ${activeRun.name} (v${activeRun.versionNumber})` : ''} · Ngày in:{' '}
          {new Date().toLocaleDateString('vi-VN')}
        </div>
      </div>

      <div className="no-print flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Báo cáo & Thống kê</h1>
          <p className="mt-1 text-sm text-slate-600">
            Theo dõi chất lượng xếp thời khóa biểu, thống kê tiết trống giáo viên, đối chiếu định mức tải giảng dạy và in ấn báo cáo.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-slate-600">Phương án báo cáo:</label>
          <select
            value={activeRun ? String(activeRun.id) : ''}
            onChange={(e) => setSelectedRunId(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
          >
            {validRuns.length === 0 && <option value="">(Chưa có phương án TKB)</option>}
            {validRuns.map((r) => (
              <option key={r.id} value={r.id}>
                v{r.versionNumber} – {r.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Tổng tiết phân công / Định mức</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-slate-900">
            {totalAssignedPeriods}
            <span className="text-sm font-normal text-slate-400"> / {totalRequiredPeriods}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {totalAssignedPeriods === totalRequiredPeriods
              ? 'Khớp 100% kế hoạch năm học'
              : `Chênh lệch ${totalAssignedPeriods - totalRequiredPeriods} tiết`}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Điểm chất lượng phương án</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-[#1E3A5F]">
            {activeRun ? `${activeRun.score}/100` : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {activeRun ? APPROVAL_LABELS[activeRun.approvalStatus]?.label : 'Chưa chạy xếp TKB'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Tổng tiết trống xen giữa (GV)</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-slate-900">
            {activeRun ? activeRun.totalGaps : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {activeRun ? `Toán/TV buổi chiều: ${activeRun.morningCoreViolations} tiết` : 'Chọn phương án để xem'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Giáo viên vượt định mức</div>
          <div className="mt-1.5 font-mono-num text-2xl font-bold text-slate-900">
            {overQuotaTeachers}
            <span className="text-sm font-normal text-slate-400"> / {bundle.teachers.length} GV</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {overQuotaTeachers === 0 ? 'Tất cả trong giới hạn định mức' : 'Cần rà soát cân đối tải dạy'}
          </div>
        </div>
      </div>

      {/* Quick Print / Download Reports Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3.5">
        <div className="text-xs font-semibold text-slate-700">In ấn & Tải nhanh báo cáo:</div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadReport('gaps')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#1E3A5F]" />
            Báo cáo tiết trống (.xlsx)
          </button>
          <button
            type="button"
            onClick={() => downloadReport('assignments')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-[#1E3A5F]" />
            Tổng hợp tải GV (.xlsx)
          </button>
          <button
            type="button"
            onClick={downloadPdfReport}
            disabled={busyPdf}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162d4a] disabled:opacity-60 whitespace-nowrap"
          >
            <FileText className="h-3.5 w-3.5" />
            {busyPdf ? 'Đang tạo PDF...' : 'Xuất PDF (.pdf)'}
          </button>
          <button
            type="button"
            onClick={handlePrintReport}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            In trang
          </button>
        </div>
      </div>

      {/* Interactive Report Tabs */}
      <div className="print-surface space-y-4">
        <div className="no-print inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {[
            { id: 'gaps', label: 'Tiết trống & Ưu tiên mềm' },
            { id: 'teacher_load', label: `Tải giảng dạy Giáo viên (${bundle.teachers.length})` },
            { id: 'class_quota', label: `Đối chiếu định mức Lớp (${bundle.classes.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setReportTab(t.id as typeof reportTab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                reportTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {reportTab === 'gaps' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white lg:col-span-7">
              <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
                Thống kê tiết trống xen giữa theo Giáo viên
              </div>
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Mã GV</th>
                    <th className="px-4 py-2.5">Họ và tên</th>
                    <th className="px-4 py-2.5 text-right">Số tiết trống</th>
                    <th className="px-4 py-2.5">Chi tiết khung giờ trống</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!activeRun || !activeRun.diagnostics?.teacherGaps?.length ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">
                        {activeRun
                          ? 'Không có tiết trống xen giữa trong phương án này.'
                          : 'Chưa có phương án TKB nào để thống kê tiết trống.'}
                      </td>
                    </tr>
                  ) : (
                    activeRun.diagnostics.teacherGaps.map((g) => (
                      <tr key={g.teacherId} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono-num font-semibold text-slate-900">
                          {g.teacherCode}
                        </td>
                        <td className="px-4 py-2 text-slate-800">{g.teacherName}</td>
                        <td
                          className={`px-4 py-2 text-right font-mono-num font-semibold ${
                            g.gapCount === 0
                              ? 'text-emerald-700'
                              : g.gapCount <= 2
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {g.gapCount}
                        </td>
                        <td className="px-4 py-2 text-xs text-slate-600">
                          {g.details.join('; ') || 'Không có tiết trống xen giữa'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white lg:col-span-5">
              <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
                Mức độ đáp ứng Ràng buộc mềm
              </div>
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Mã</th>
                    <th className="px-4 py-2.5">Tiêu chí ưu tiên</th>
                    <th className="px-4 py-2.5 text-right">Vi phạm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!activeRun || !activeRun.diagnostics?.softSummary?.length ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-8 text-center text-xs text-slate-500">
                        Chưa có dữ liệu đánh giá ràng buộc mềm.
                      </td>
                    </tr>
                  ) : (
                    activeRun.diagnostics.softSummary.map((s) => (
                      <tr key={s.code} className="hover:bg-slate-50">
                        <td className="px-4 py-2 font-mono-num text-xs font-semibold text-slate-700">
                          {s.code}
                        </td>
                        <td className="px-4 py-2 text-xs text-slate-800">
                          <div className="font-medium">{s.name}</div>
                          <div className="text-[11px] text-slate-500">Trọng số: {s.weight}</div>
                        </td>
                        <td
                          className={`px-4 py-2 text-right font-mono-num font-semibold ${
                            s.violations === 0 ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {s.violations}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {reportTab === 'teacher_load' && (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Mã GV</th>
                  <th className="px-4 py-3">Họ và tên</th>
                  <th className="px-4 py-3">Tổ chuyên môn & Giảm tiết</th>
                  <th className="px-4 py-3 text-right">Định mức</th>
                  <th className="px-4 py-3 text-right">Thực dạy</th>
                  <th className="px-4 py-3">Nhiệm vụ khác bù tiết</th>
                  <th className="px-4 py-3 text-right">Chênh lệch</th>
                  <th className="px-4 py-3 text-right">Giờ bận</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teacherLoadRows.map((t) => {
                  const breakdown = calculateTeacherQuotaBreakdown({
                    roles: t.roles,
                    position: t.position,
                    baseQuotaPeriods: t.baseQuotaPeriods ?? PRIMARY_STANDARD_QUOTA,
                    dutyReductions: t.dutyReductions ?? [],
                  });
                  const reductionTags = [
                    ...breakdown.statutoryItems.map((i) => `${i.code} -${i.periodsReduced}t`),
                    ...breakdown.customItems.map((i) => `${i.title} -${i.periodsReduced}t`),
                  ];
                  return (
                    <tr key={t.id} className="hover:bg-slate-50 align-top">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{t.code}</td>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{t.fullName}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        <div>{t.department}</div>
                        {reductionTags.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-[#1E3A5F]">
                            Giảm tiết: {reductionTags.join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                        <div>{t.quotaPeriods}</div>
                        {breakdown.totalReduction > 0 && !breakdown.isSpecialLeadership && (
                          <div className="text-[11px] text-slate-400">
                            {breakdown.baseQuota} − {breakdown.totalReduction}t
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                        <div>{t.assigned}</div>
                        {t.otherDutyPeriods > 0 && (
                          <div className="text-[11px] font-normal text-emerald-700">
                            Tổng: {t.totalPeriods}t
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">
                        {t.teacherDuties.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="space-y-0.5">
                            {t.teacherDuties.map((d) => (
                              <div key={d.id}>
                                <span className="font-medium text-slate-900">{d.dutyName}</span>{' '}
                                <span className="font-mono-num text-[#1E3A5F]">(+{d.equivalentPeriods}t)</span>
                                {d.notes ? ` · ${d.notes}` : ''}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono-num text-xs font-semibold ${
                          t.diff > 0 ? 'text-amber-700' : t.diff < 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {t.diff > 0 ? `+${t.diff} vượt` : t.diff === 0 ? 'Đủ chuẩn' : `Thiếu ${-t.diff}t`}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num text-xs text-slate-600">
                        {t.unavailableSlotKeys?.length || 0} tiết
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {reportTab === 'class_quota' && (
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Lớp</th>
                  <th className="px-4 py-3">Khối</th>
                  <th className="px-4 py-3">GV chủ nhiệm</th>
                  <th className="px-4 py-3 text-right">Định mức khối</th>
                  <th className="px-4 py-3 text-right">Đã phân công</th>
                  <th className="px-4 py-3 text-right">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classQuotaRows.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{c.name}</td>
                    <td className="px-4 py-2.5 font-mono-num text-xs text-slate-600">Khối {c.grade}</td>
                    <td className="px-4 py-2.5 text-slate-800">{c.homeroomName}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">{c.required}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                      {c.assigned}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right text-xs font-medium ${
                        c.diff === 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {c.diff === 0 ? 'Khớp định mức' : c.diff < 0 ? `Thiếu ${-c.diff} tiết` : `Thừa ${c.diff} tiết`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// SCREEN 15B: XUẤT & NHẬP DỮ LIỆU (EXCEL / WORD / SAO LƯU JSON)
// =========================================================================
export const DataExchangeView: React.FC<BaseProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const validRuns = bundle.runs.filter((r) => r.status !== 'infeasible');
  const [selectedRunId, setSelectedRunId] = useState<string>(String(validRuns[0]?.id || ''));
  const [templates, setTemplates] = useState<{ key: string; filename: string; title: string }[]>([]);
  const [importEntity, setImportEntity] = useState<'teachers' | 'classes' | 'rooms' | 'assignments'>('teachers');
  const [conflictMode, setConflictMode] = useState<'reject' | 'update'>('reject');
  const [importBase64, setImportBase64] = useState<string>('');
  const [importPreview, setImportPreview] = useState<{
    headers: string[];
    rowCount: number;
    toCreateCount?: number;
    toUpdateCount?: number;
    previewRows: Record<string, string>[];
    errors: { row: number; column: string; message: string }[];
    warnings?: { row: number; column: string; message: string }[];
  } | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    apiRequest<{ key: string; filename: string; title: string }[]>('/api/templates')
      .then(setTemplates)
      .catch(() => {});
  }, []);

  const homeroomTeacherIds = useMemo(
    () => buildHomeroomTeacherIdSet(bundle.classes, bundle.teachers),
    [bundle.classes, bundle.teachers]
  );
  const gvbmCount = useMemo(
    () => bundle.teachers.filter((t) => isSubjectTeacherGVBM(t, homeroomTeacherIds)).length,
    [bundle.teachers, homeroomTeacherIds]
  );
  const nonHomeroomCount = useMemo(
    () => bundle.teachers.filter((t) => isNonHomeroomTeacher(t, homeroomTeacherIds)).length,
    [bundle.teachers, homeroomTeacherIds]
  );

  useEffect(() => {
    if (validRuns.length === 0) {
      setSelectedRunId('');
      return;
    }
    if (!validRuns.some((r) => String(r.id) === selectedRunId)) {
      setSelectedRunId(String(validRuns[0].id));
    }
  }, [bundle.schoolYear.id, bundle.runs.length]);

  const downloadExport = async (
    scope:
      | 'school'
      | 'class'
      | 'teacher'
      | 'gvbm_teachers'
      | 'non_homeroom_teachers'
      | 'assignments'
      | 'gaps'
  ) => {
    try {
      const qs = new URLSearchParams({
        scope,
        ...(selectedRunId ? { runId: selectedRunId } : {}),
      });
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/export-xlsx?${qs.toString()}`,
        `TKB_${bundle.schoolYear.code}_${scope}.xlsx`
      );
      onNotify('Đã tải xuống tệp Excel (.xlsx) thành công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  const downloadPdfExport = async (
    scope:
      | 'school'
      | 'class'
      | 'teacher'
      | 'gvbm_teachers'
      | 'non_homeroom_teachers'
      | 'assignments'
      | 'reports_gaps'
  ) => {
    try {
      const qs = new URLSearchParams({
        scope,
        ...(selectedRunId ? { runId: selectedRunId } : {}),
      });
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/export-pdf?${qs.toString()}`,
        `TKB_${bundle.schoolYear.code}_${scope}.pdf`
      );
      onNotify('Đã tải xuống tệp PDF (.pdf) thành công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  const runPreview = async (base64: string, entity: typeof importEntity, mode: 'reject' | 'update') => {
    setImporting(true);
    try {
      const preview = await apiRequest<{
        headers: string[];
        rowCount: number;
        toCreateCount?: number;
        toUpdateCount?: number;
        previewRows: Record<string, string>[];
        errors: { row: number; column: string; message: string }[];
        warnings?: { row: number; column: string; message: string }[];
      }>(`/api/school-years/${bundle.schoolYear.id}/import-xlsx`, {
        method: 'POST',
        body: { entityType: entity, fileBase64: base64, commit: false, conflictMode: mode },
      });
      setImportPreview(preview);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setImportBase64(base64);
      await runPreview(base64, importEntity, conflictMode);
    };
    reader.readAsDataURL(file);
  };

  const commitImport = async () => {
    if (!importBase64) return;
    setImporting(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/import-xlsx`, {
        method: 'POST',
        body: { entityType: importEntity, fileBase64: importBase64, commit: true, conflictMode },
      });
      await onRefresh();
      setImportPreview(null);
      setImportBase64('');
      onNotify('Đã nhập dữ liệu từ Excel vào cơ sở dữ liệu thành công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const downloadErrorReport = async () => {
    if (!importPreview || importPreview.errors.length === 0) return;
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Phiên đăng nhập đã hết hạn.');
      const res = await fetch('/api/import-error-report', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ errors: importPreview.errors }),
      });
      if (!res.ok) throw new Error('Không thể tải báo cáo lỗi.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BaoCaoLoi_${importEntity}_${bundle.schoolYear.code}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Xuất & Nhập dữ liệu</h1>
        <p className="mt-1 text-sm text-slate-600">
          Xuất tệp Thời khóa biểu Excel chuẩn tiếng Việt, tải tài liệu quy trình Word, sao lưu dữ liệu năm học và nhập danh mục hàng loạt từ tệp Excel.
        </p>
      </div>

      {/* Section 1: Export Data */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">1. Xuất tệp Thời khóa biểu, Tài liệu & Sao lưu</h2>
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600">Phương án xuất:</label>
            <select
              value={selectedRunId}
              onChange={(e) => setSelectedRunId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium"
            >
              {validRuns.length === 0 && <option value="">(Chưa có phương án TKB)</option>}
              {validRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  v{r.versionNumber} – {r.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              xlsxScope: 'school' as const,
              pdfScope: 'school' as const,
              title: 'TKB Toàn trường (tên rút gọn) + Từng lớp',
              desc: `Bảng toàn trường ghi tên rút gọn (M.Chăm, N.Chương, không mã GV) + ${bundle.classes.length} lớp học`,
            },
            {
              xlsxScope: 'gvbm_teachers' as const,
              pdfScope: 'gvbm_teachers' as const,
              title: `TKB Riêng từng GV bộ môn (${gvbmCount} GVBM)`,
              desc: 'Xuất riêng từng bảng TKB cá nhân cho mỗi giáo viên bộ môn (1 sheet/trang mỗi GVBM)',
            },
            {
              xlsxScope: 'non_homeroom_teachers' as const,
              pdfScope: 'non_homeroom_teachers' as const,
              title: `TKB Chung GV trừ GVCN (${nonHomeroomCount} GV)`,
              desc: 'Xuất riêng 1 bảng TKB chung tổng hợp cho toàn thể giáo viên không làm công tác chủ nhiệm',
            },
            {
              xlsxScope: 'teacher' as const,
              pdfScope: 'teacher' as const,
              title: `TKB Từng giáo viên (${bundle.teachers.length} GV)`,
              desc: 'Mỗi giáo viên trong toàn trường 1 sheet/trang lịch giảng dạy cá nhân',
            },
            {
              xlsxScope: 'class' as const,
              pdfScope: 'class' as const,
              title: `TKB Từng lớp học (${bundle.classes.length} lớp)`,
              desc: 'Mỗi lớp 1 bảng TKB tuần chi tiết gồm môn học, giáo viên và phòng học',
            },
            {
              xlsxScope: 'assignments' as const,
              pdfScope: 'assignments' as const,
              title: 'Bảng phân công & Tổng tiết GV',
              desc: 'Chi tiết phân công chuyên môn và đối chiếu định mức giảng dạy',
            },
            {
              xlsxScope: 'gaps' as const,
              pdfScope: 'reports_gaps' as const,
              title: 'Báo cáo tiết trống giáo viên',
              desc: 'Thống kê chi tiết tiết trống xen giữa toàn trường theo phương án đã chọn',
            },
          ].map((item) => (
            <div
              key={item.xlsxScope}
              className="flex flex-col justify-between gap-3 rounded-md border border-slate-200 p-4 bg-white"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                <div className="mt-1 text-xs text-slate-500">{item.desc}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => downloadExport(item.xlsxScope)}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#1E3A5F] hover:bg-slate-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-[#1E3A5F]" />
                  Tải Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => downloadPdfExport(item.pdfScope)}
                  className="inline-flex items-center gap-1.5 rounded bg-[#1E3A5F] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#162d4a]"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Tải PDF (.pdf)
                </button>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={async () => {
              try {
                await apiDownloadFile(
                  '/api/guides/workflow-docx',
                  'Quy_Trinh_Su_Dung_TKB_Primary.docx'
                );
                onNotify('Đã tải xuống tệp Word quy trình sử dụng (.docx).');
              } catch (err: unknown) {
                onNotify((err as Error).message, 'error');
              }
            }}
            className="flex items-start justify-between gap-3 rounded-md border border-slate-200 p-4 text-left hover:border-[#1E3A5F] hover:bg-slate-50"
          >
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Quy trình sử dụng phần mềm (.docx)
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Tài liệu Word khổ A4 gồm 8 bước vận hành, bảng mã vai trò và phiếu kiểm tra in gửi giáo viên
              </div>
            </div>
            <FileText className="h-5 w-5 text-[#1E3A5F] shrink-0" />
          </button>

          <button
            type="button"
            onClick={async () => {
              try {
                await apiDownloadFile(
                  '/api/guides/room-coding-docx',
                  'HuongDan_DanhMaSoPhong_TKB_Primary.docx'
                );
                onNotify('Đã tải xuống tệp Word hướng dẫn đánh mã số phòng (.docx).');
              } catch (err: unknown) {
                onNotify((err as Error).message, 'error');
              }
            }}
            className="flex items-start justify-between gap-3 rounded-md border border-slate-200 p-4 text-left hover:border-[#1E3A5F] hover:bg-slate-50"
          >
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Hướng dẫn đánh mã số phòng học (.docx)
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Quy ước đặt mã Phòng của GVCN (điểm chính & điểm lẻ), phòng chức năng, bảng 7 mã loại phòng và ví dụ nhập Excel
              </div>
            </div>
            <FileText className="h-5 w-5 text-[#1E3A5F] shrink-0" />
          </button>

          {canApprove(user.role) && (
            <button
              type="button"
              onClick={() =>
                apiDownloadFile(
                  `/api/school-years/${bundle.schoolYear.id}/backup-json`,
                  `backup_${bundle.schoolYear.code}.json`
                )
              }
              className="flex items-start justify-between gap-3 rounded-md border border-slate-200 p-4 text-left hover:border-[#1E3A5F] hover:bg-slate-50"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900">Sao lưu dữ liệu năm học (.json)</div>
                <div className="mt-1 text-xs text-slate-500">
                  Trích xuất toàn bộ dữ liệu năm học phục vụ lưu trữ & phục hồi
                </div>
              </div>
              <Download className="h-5 w-5 text-[#1E3A5F] shrink-0" />
            </button>
          )}
        </div>
      </div>

      {/* Section 2 & 3: Templates & Import Excel */}
      {canEditData(user.role) && bundle.schoolYear.status !== 'locked' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
            <h2 className="text-base font-semibold text-slate-900">2. Bộ biểu mẫu Excel đầu vào chuẩn</h2>
            <p className="mt-1 text-xs text-slate-500">
              Mỗi tệp mẫu đều có sẵn 01 sheet <span className="font-mono-num font-semibold text-slate-700">DuLieu</span> và 01 sheet <span className="font-mono-num font-semibold text-slate-700">HuongDan</span> giải thích chi tiết từng cột, quy tắc nhập và bảng mã chuẩn.
            </p>
            <div className="mt-4 divide-y divide-slate-100">
              {templates.map((tpl) => (
                <div key={tpl.key} className="flex items-center justify-between gap-3 py-2.5">
                  <div>
                    <div className="font-mono-num text-xs font-semibold text-slate-900">
                      {tpl.filename}
                    </div>
                    <div className="text-xs text-slate-500">{tpl.title}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => apiDownloadFile(`/api/templates/${tpl.key}`, tpl.filename)}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    Tải mẫu
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
            <h2 className="text-base font-semibold text-slate-900">
              3. Nhập dữ liệu từ Excel (Xem trước & Kiểm tra lỗi dòng/cột)
            </h2>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <select
                value={importEntity}
                onChange={(e) => {
                  setImportEntity(e.target.value as typeof importEntity);
                  setImportPreview(null);
                  setImportBase64('');
                }}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="teachers">01 – Danh sách Giáo viên</option>
                <option value="classes">02 – Danh sách Lớp học</option>
                <option value="rooms">07 – Danh sách Phòng học</option>
                <option value="assignments">05 – Phân công chuyên môn</option>
              </select>

              {(importEntity === 'teachers' || importEntity === 'classes' || importEntity === 'rooms') && (
                <select
                  value={conflictMode}
                  onChange={async (e) => {
                    const nextMode = e.target.value as 'reject' | 'update';
                    setConflictMode(nextMode);
                    if (importBase64) {
                      await runPreview(importBase64, importEntity, nextMode);
                    }
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="reject">
                    Chỉ thêm mới (báo lỗi nếu trùng{' '}
                    {importEntity === 'teachers'
                      ? 'Mã GV'
                      : importEntity === 'classes'
                        ? 'Mã lớp'
                        : 'Mã phòng'}
                    )
                  </option>
                  <option value="update">
                    Cập nhật nếu trùng{' '}
                    {importEntity === 'teachers'
                      ? 'Mã GV'
                      : importEntity === 'classes'
                        ? 'Mã lớp'
                        : 'Mã phòng'}
                  </option>
                </select>
              )}

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap">
                <Upload className="h-4 w-4" />
                {importing ? 'Đang kiểm tra...' : 'Chọn tệp .xlsx'}
                <input
                  type="file"
                  accept=".xlsx"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>

            {importPreview && (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700">
                    Đọc được <span className="font-mono-num font-bold">{importPreview.rowCount}</span> dòng
                    {typeof importPreview.toCreateCount === 'number' && (
                      <>
                        {' · '}Thêm mới:{' '}
                        <span className="font-mono-num font-semibold text-emerald-700">
                          {importPreview.toCreateCount}
                        </span>
                        {' · '}Cập nhật:{' '}
                        <span className="font-mono-num font-semibold text-[#1E3A5F]">
                          {importPreview.toUpdateCount || 0}
                        </span>
                      </>
                    )}
                    {' · '}
                    <span
                      className={
                        importPreview.errors.length === 0 ? 'text-emerald-700' : 'text-red-700'
                      }
                    >
                      {importPreview.errors.length} lỗi kiểm tra
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    {importPreview.errors.length > 0 && (
                      <button
                        type="button"
                        onClick={downloadErrorReport}
                        className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Tải báo cáo lỗi (.xlsx)
                      </button>
                    )}
                    {importPreview.errors.length === 0 && (
                      <button
                        type="button"
                        disabled={importing}
                        onClick={commitImport}
                        className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Xác nhận ghi vào cơ sở dữ liệu
                      </button>
                    )}
                  </div>
                </div>

                {importPreview.errors.length > 0 && (
                  <div className="max-h-40 overflow-y-auto rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                    <div className="font-semibold">
                      Không thể ghi dữ liệu vì còn lỗi nghiêm trọng (bảo vệ dữ liệu hiện có):
                    </div>
                    {importPreview.errors.map((e, i) => (
                      <div key={i}>
                        Dòng {e.row} · Cột <span className="font-mono-num font-semibold">{e.column}</span>: {e.message}
                      </div>
                    ))}
                  </div>
                )}

                <div className="max-h-48 overflow-auto rounded border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        {importPreview.headers.map((h) => (
                          <th key={h} className="px-2.5 py-2 font-mono-num">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importPreview.previewRows.slice(0, 10).map((row, idx) => (
                        <tr key={idx}>
                          {importPreview.headers.map((h) => (
                            <td key={h} className="px-2.5 py-1.5 text-slate-700">
                              {row[h]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
          {bundle.schoolYear.status === 'locked'
            ? 'Năm học này đang ở trạng thái Đã khóa nên chức năng nhập dữ liệu từ Excel tạm ẩn để bảo toàn dữ liệu lịch sử.'
            : 'Tài khoản của bạn chỉ có quyền xem và xuất tệp; liên hệ Quản trị viên hoặc Ban giám hiệu nếu cần nhập dữ liệu.'}
        </div>
      )}
      {user.role === 'admin' && (
        <AdminBackupRestorePanel onNotify={onNotify} onRefresh={onRefresh} />
      )}
    </div>
  );
};

// =========================================================================
// SCREEN 16: TÀI KHOẢN & PHÂN QUYỀN RBAC
// =========================================================================
export const UsersView: React.FC<{
  user: AppUser;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ user, onNotify }) => {
  const [list, setList] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    apiRequest<AppUser[]>('/api/users')
      .then(setList)
      .catch((err) => onNotify(err.message, 'error'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const updateRole = async (id: number, role: UserRole) => {
    try {
      await apiRequest(`/api/users/${id}`, { method: 'PATCH', body: { role } });
      load();
      onNotify('Đã cập nhật vai trò phân quyền (áp dụng ngay tại backend).');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  const toggleActive = async (u: AppUser) => {
    try {
      await apiRequest(`/api/users/${u.id}`, {
        method: 'PATCH',
        body: { isActive: !u.isActive },
      });
      load();
      onNotify(u.isActive ? 'Đã tạm khóa tài khoản.' : 'Đã kích hoạt lại tài khoản.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Tài khoản & Phân quyền (RBAC)</h1>
        <p className="mt-1 text-sm text-slate-600">
          Quản lý 6 nhóm quyền theo đặc tả mục 8: Quản trị hệ thống, Hiệu trưởng, Phó Hiệu trưởng, Người xếp TKB, Tổ trưởng chuyên môn và Giáo viên. Mọi yêu cầu API đều kiểm tra quyền tại máy chủ.
        </p>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Đang tải danh sách tài khoản...</div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Tài khoản / Email</th>
                <th className="px-4 py-3">Vai trò hiện tại</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Đăng nhập gần nhất</th>
                {user.role === 'admin' && <th className="px-4 py-3 text-right">Quản trị</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{u.fullName || u.email}</div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    {user.role === 'admin' ? (
                      <select
                        value={u.role}
                        onChange={(e) => updateRole(u.id, e.target.value as UserRole)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium"
                      >
                        {Object.entries(ROLE_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800">
                        <Shield className="h-3.5 w-3.5 text-[#1E3A5F]" />
                        {ROLE_LABELS[u.role]}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium">
                    {u.isActive ? (
                      <span className="text-emerald-700">Đang hoạt động</span>
                    ) : (
                      <span className="text-red-700">Đã khóa</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono-num text-xs text-slate-500">
                    {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('vi-VN') : '—'}
                  </td>
                  {user.role === 'admin' && (
                    <td className="px-4 py-3 text-right">
                      {u.id !== user.id && (
                        <button
                          type="button"
                          onClick={() => toggleActive(u)}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {u.isActive ? 'Khóa TK' : 'Mở khóa'}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

// =========================================================================
// SCREEN 17: NHẬT KÝ HỆ THỐNG (AUDIT LOGS)
// =========================================================================
export const AuditLogsView: React.FC<{
  yearId: number;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}> = ({ yearId, onNotify }) => {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    apiRequest<AuditLogItem[]>(`/api/audit-logs?yearId=${yearId}`)
      .then(setLogs)
      .catch((err) => onNotify(err.message, 'error'))
      .finally(() => setLoading(false));
  }, [yearId]);

  const filtered = logs.filter((l) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      l.summary.toLowerCase().includes(q) ||
      l.userEmail.toLowerCase().includes(q) ||
      l.action.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Nhật ký thao tác hệ thống</h1>
        <p className="mt-1 text-sm text-slate-600">
          Ghi vết toàn bộ thao tác thay đổi phân công, khóa tiết, chạy thuật toán, chỉnh sửa thủ công, phê duyệt và xuất dữ liệu.
        </p>
      </div>

      <div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo email người thao tác, hành động hoặc nội dung..."
          className="w-full max-w-md rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Đang tải nhật ký...</div>
        ) : filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Chưa có bản ghi nhật ký nào trong năm học này.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-40 px-4 py-3">Thời điểm</th>
                <th className="px-4 py-3">Người thực hiện</th>
                <th className="w-36 px-3 py-3">Hành động</th>
                <th className="px-4 py-3">Nội dung chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono-num text-xs text-slate-500 whitespace-nowrap">
                    {new Date(l.createdAt).toLocaleString('vi-VN')}
                  </td>
                  <td className="px-4 py-2.5 text-xs">
                    <div className="font-medium text-slate-900">{l.userEmail}</div>
                    <div className="text-slate-500">
                      {ROLE_LABELS[l.userRole as UserRole] || l.userRole}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono-num text-xs font-semibold text-[#1E3A5F]">
                    {l.action}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-800">{l.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
