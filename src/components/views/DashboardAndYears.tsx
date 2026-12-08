import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Copy,
  Database,
  Lock,
  Play,
  Plus,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  APPROVAL_LABELS,
  AppUser,
  canApprove,
  canEditData,
  NavScreenId,
  RUN_STATUS_LABELS,
  SchoolYear,
  YearBundle,
} from '../../types/tkb';
import { apiRequest } from '../../lib/api';
import { ConfirmDialog } from '../ConfirmDialog';

interface DashboardViewProps {
  bundle: YearBundle;
  user: AppUser;
  onNavigate: (screen: NavScreenId) => void;
  onSelectRun: (runId: number) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  bundle,
  user,
  onNavigate,
  onSelectRun,
}) => {
  const { schoolYear, teachers, classes, rooms, assignments, runs, validation } = bundle;
  const activeTeachers = teachers.filter((t) => t.status === 'active');
  const homeroomCount = classes.filter((c) => c.homeroomTeacherId).length;
  const concurrentTeachers = activeTeachers.filter((t) => t.roles.includes('Kiêm nhiệm')).length;
  const totalPeriods = assignments.reduce((s, a) => s + a.periodsPerWeek, 0);
  const approvedRun = runs.find((r) => r.approvalStatus === 'approved');
  const latestRun = approvedRun || runs[0] || null;

  const gradeStats = [1, 2, 3, 4, 5].map((g) => {
    const gClasses = classes.filter((c) => c.grade === g);
    const gPeriods = assignments
      .filter((a) => gClasses.some((c) => c.id === a.classId))
      .reduce((s, a) => s + a.periodsPerWeek, 0);
    return {
      grade: g,
      classCount: gClasses.length,
      avgPeriods: gClasses.length > 0 ? Math.round((gPeriods / gClasses.length) * 10) / 10 : 0,
      students: gClasses.reduce((s, c) => s + c.studentCount, 0),
    };
  });

  return (
    <div className="space-y-6">
      {/* Header banner */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {schoolYear.code} · {schoolYear.isSample ? 'Dữ liệu mẫu thử nghiệm' : 'Dữ liệu chính thức'} ·{' '}
            {schoolYear.status === 'locked'
              ? 'Đã khóa lịch sử'
              : schoolYear.status === 'active'
              ? 'Đang vận hành'
              : 'Bản nháp'}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Tổng quan điều hành Thời khóa biểu
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('validation')}
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Kiểm tra dữ liệu
          </button>
          {canEditData(user.role) && schoolYear.status !== 'locked' && (
            <button
              type="button"
              onClick={() => onNavigate('solver')}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
            >
              <Play className="h-4 w-4" />
              Tự động xếp TKB
            </button>
          )}
        </div>
      </div>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Đội ngũ giáo viên</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-3xl font-bold text-slate-900">
              {activeTeachers.length}
            </span>
            <span className="text-xs text-slate-500">người thực tế</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {homeroomCount} GVCN · {concurrentTeachers} kiêm nhiệm
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Quy mô lớp & Phòng học</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-3xl font-bold text-slate-900">
              {classes.length}
            </span>
            <span className="text-xs text-slate-500">lớp (Khối 1–5)</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {rooms.filter((r) => r.roomType === 'homeroom').length} phòng chính ·{' '}
            {rooms.filter((r) => r.roomType !== 'homeroom').length} phòng chức năng
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Khung giờ & Phân công</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-3xl font-bold text-slate-900">{totalPeriods}</span>
            <span className="text-xs text-slate-500">tiết / tuần toàn trường</span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            Khung {validation.summary.activeSlots} tiết ({validation.summary.morningSlots} sáng ·{' '}
            {validation.summary.afternoonSlots} chiều)
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Tình trạng sẵn sàng dữ liệu</div>
          <div className="mt-2 flex items-center gap-2">
            {validation.isValid ? (
              <CheckCircle2 className="h-6 w-6 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="h-6 w-6 text-red-600 shrink-0" />
            )}
            <span
              className={`text-lg font-semibold ${
                validation.isValid ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {validation.isValid ? 'Hợp lệ để xếp' : `${validation.errorCount} lỗi cứng`}
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500">
            {validation.warningCount} cảnh báo mềm · {validation.summary.totalLockedHard} tiết khóa cứng
          </div>
        </div>
      </div>

      {/* Main 2-column content: Grade distribution + Active Timetable Run */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Grade summary table */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900">
              Cơ cấu 5 khối lớp & Định mức thực tế
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('classes')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap shrink-0"
            >
              Quản lý lớp
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Khối lớp</th>
                  <th className="py-2.5 px-3 text-right">Số lớp</th>
                  <th className="py-2.5 px-3 text-right">Tổng sĩ số</th>
                  <th className="py-2.5 pl-3 text-right">Tiết TB / lớp / tuần</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gradeStats.map((g) => (
                  <tr key={g.grade} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-medium text-slate-900">Khối {g.grade}</td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-slate-700">
                      {g.classCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono-num text-slate-700">
                      {g.students}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono-num text-slate-900">
                      {g.avgPeriods} / {validation.summary.activeSlots}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Latest / Approved Timetable Run */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-semibold text-slate-900">Phương án TKB hiện hành</h2>
            <button
              type="button"
              onClick={() => onNavigate('approvals')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline whitespace-nowrap shrink-0"
            >
              Phê duyệt ({runs.length})
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {latestRun ? (
            <div className="mt-4 space-y-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">{latestRun.name}</div>
                <div className="mt-1 text-xs text-slate-500">
                  Phiên bản v{latestRun.versionNumber} ·{' '}
                  <span className={RUN_STATUS_LABELS[latestRun.status]?.colorClass}>
                    {RUN_STATUS_LABELS[latestRun.status]?.label}
                  </span>{' '}
                  ·{' '}
                  <span className={APPROVAL_LABELS[latestRun.approvalStatus]?.colorClass}>
                    {APPROVAL_LABELS[latestRun.approvalStatus]?.label}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 border-y border-slate-100 py-3">
                <div>
                  <div className="text-xs text-slate-500">Điểm tối ưu</div>
                  <div className="mt-0.5 font-mono-num text-lg font-semibold text-slate-900">
                    {latestRun.score}/100
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Tiết trống GV</div>
                  <div className="mt-0.5 font-mono-num text-lg font-semibold text-slate-900">
                    {latestRun.totalGaps}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Toán/TV chiều</div>
                  <div className="mt-0.5 font-mono-num text-lg font-semibold text-slate-900">
                    {latestRun.morningCoreViolations}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectRun(latestRun.id);
                    onNavigate('timetable');
                  }}
                  className="flex-1 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap"
                >
                  Mở lưới TKB
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('data_exchange')}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  Xuất Excel
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 text-center">
              <CalendarDays className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">
                Chưa có phương án thời khóa biểu nào
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Chạy thuật toán xếp toàn trường đồng thời để tạo và so sánh phương án tối ưu.
              </p>
              {canEditData(user.role) && (
                <button
                  type="button"
                  onClick={() => onNavigate('solver')}
                  className="mt-4 inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a]"
                >
                  <Play className="h-4 w-4" />
                  Chạy xếp TKB ngay
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Quick workflow shortcuts */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">Quy trình nghiệp vụ chuẩn</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-4">
          {[
            {
              step: '01. Dữ liệu nền',
              desc: 'Cập nhật 28 GV, 16 lớp, phòng chính, phòng chức năng và định mức.',
              target: 'teachers' as NavScreenId,
            },
            {
              step: '02. Phân công & Ràng buộc',
              desc: 'Kiểm tra đủ tiết phân công, giờ bận GV, trọng số SC01–SC09 và tiết khóa.',
              target: 'assignments' as NavScreenId,
            },
            {
              step: '03. Xếp TKB toàn trường',
              desc: 'Giải đồng thời 16 lớp, giảm tiết trống GV và ưu tiên Toán/TV buổi sáng.',
              target: 'solver' as NavScreenId,
            },
            {
              step: '04. Phê duyệt & Xuất tệp',
              desc: 'Tinh chỉnh thủ công, trình Hiệu trưởng duyệt và xuất Excel / In ấn.',
              target: 'data_exchange' as NavScreenId,
            },
          ].map((item) => (
            <button
              key={item.step}
              type="button"
              onClick={() => onNavigate(item.target)}
              className="group rounded-md border border-slate-200 p-4 text-left transition-colors hover:border-[#1E3A5F] hover:bg-slate-50"
            >
              <div className="text-sm font-semibold text-slate-900 group-hover:text-[#1E3A5F]">
                {item.step}
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{item.desc}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// SCREEN 2: QUẢN LÝ NĂM HỌC
// =========================================================================
interface SchoolYearsViewProps {
  schoolYears: SchoolYear[];
  activeYearId: number;
  user: AppUser;
  onSelectYear: (yearId: number) => void;
  onRefreshYears: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const SchoolYearsView: React.FC<SchoolYearsViewProps> = ({
  schoolYears,
  activeYearId,
  user,
  onSelectYear,
  onRefreshYears,
  onNotify,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [code, setCode] = useState('2026-2027');
  const [name, setName] = useState('Năm học 2026 – 2027');
  const [startDate, setStartDate] = useState('2026-09-05');
  const [endDate, setEndDate] = useState('2027-05-31');
  const [copyFromYearId, setCopyFromYearId] = useState<string>(String(activeYearId || ''));
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmLock, setConfirmLock] = useState<SchoolYear | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SchoolYear | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const created = await apiRequest<SchoolYear>('/api/school-years', {
        method: 'POST',
        body: {
          code,
          name,
          startDate,
          endDate,
          copyFromYearId: copyFromYearId ? Number(copyFromYearId) : null,
          isSample: false,
          notes,
        },
      });
      await onRefreshYears();
      onSelectYear(created.id);
      setShowCreate(false);
      onNotify(`Đã tạo ${created.name}${copyFromYearId ? ' và sao chép dữ liệu nền từ năm trước' : ''}.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedSample = async () => {
    setSaving(true);
    try {
      const created = await apiRequest<SchoolYear>('/api/school-years/seed-sample', {
        method: 'POST',
      });
      await onRefreshYears();
      onSelectYear(created.id);
      onNotify(`Đã khởi tạo ${created.name}.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleLock = async () => {
    if (!confirmLock) return;
    setSaving(true);
    try {
      const nextStatus = confirmLock.status === 'locked' ? 'active' : 'locked';
      await apiRequest(`/api/school-years/${confirmLock.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      await onRefreshYears();
      onNotify(
        nextStatus === 'locked'
          ? `Đã khóa năm học ${confirmLock.code} để bảo toàn dữ liệu lịch sử.`
          : `Đã mở khóa năm học ${confirmLock.code}.`
      );
      setConfirmLock(null);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteYear = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      await onRefreshYears();
      onNotify(`Đã xóa năm học ${deleteTarget.code} (${deleteTarget.name}).`);
      setDeleteTarget(null);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Năm học</h1>
          <p className="mt-1 text-sm text-slate-600">
            Quản lý dữ liệu độc lập theo từng năm học, sao chép dữ liệu nền từ năm trước và khóa năm học đã hoàn tất.
          </p>
        </div>
        {canEditData(user.role) && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={handleSeedSample}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Database className="h-4 w-4" />
              Tạo năm học mẫu (28 GV)
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Tạo năm học mới
            </button>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Mã năm học</th>
              <th className="px-4 py-3">Tên năm học</th>
              <th className="px-4 py-3">Thời gian</th>
              <th className="px-4 py-3">Phân loại</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {schoolYears.map((sy) => (
              <tr
                key={sy.id}
                className={sy.id === activeYearId ? 'bg-slate-50/90' : 'hover:bg-slate-50'}
              >
                <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{sy.code}</td>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">{sy.name}</div>
                  {sy.notes && <div className="text-xs text-slate-500">{sy.notes}</div>}
                </td>
                <td className="px-4 py-3 font-mono-num text-xs text-slate-600">
                  {sy.startDate} → {sy.endDate}
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  {sy.isSample ? 'Dữ liệu mẫu thử nghiệm' : 'Dữ liệu chính thức'}
                </td>
                <td className="px-4 py-3 text-xs font-medium">
                  {sy.status === 'locked' ? (
                    <span className="text-slate-600">Đã khóa lịch sử</span>
                  ) : sy.status === 'active' ? (
                    <span className="text-emerald-700">Đang hoạt động</span>
                  ) : (
                    <span className="text-amber-700">Đang chuẩn bị</span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectYear(sy.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        sy.id === activeYearId
                          ? 'bg-[#1E3A5F] text-white'
                          : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {sy.id === activeYearId ? 'Đang chọn' : 'Làm việc'}
                    </button>
                    {canApprove(user.role) && (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmLock(sy)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          {sy.status === 'locked' ? (
                            <>
                              <Unlock className="h-3.5 w-3.5" /> Mở khóa
                            </>
                          ) : (
                            <>
                              <Lock className="h-3.5 w-3.5" /> Khóa năm
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={sy.status === 'locked' || schoolYears.length <= 1 || saving}
                          onClick={() => setDeleteTarget(sy)}
                          title={
                            sy.status === 'locked'
                              ? 'Vui lòng mở khóa năm học trước khi xóa'
                              : schoolYears.length <= 1
                                ? 'Không thể xóa năm học duy nhất còn lại'
                                : `Xóa năm học ${sy.code}`
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Xóa
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Create Year Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <h2 className="text-lg font-bold text-slate-900">Tạo Năm học mới</h2>
            <p className="mt-1 text-xs text-slate-500">
              Có thể sao chép toàn bộ giáo viên, lớp, phòng, môn và phân công từ năm trước mà vẫn bảo toàn nguyên vẹn dữ liệu năm cũ.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Mã năm học *</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="2026-2027"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tên hiển thị *</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Ngày bắt đầu</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Ngày kết thúc</label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="col-span-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Copy className="h-3.5 w-3.5" /> Sao chép dữ liệu nền từ năm học trước
                </label>
                <select
                  value={copyFromYearId}
                  onChange={(e) => setCopyFromYearId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">— Khởi tạo năm học trống (chỉ khung giờ & ràng buộc mặc định) —</option>
                  {schoolYears.map((sy) => (
                    <option key={sy.id} value={sy.id}>
                      Sao chép từ: {sy.code} – {sy.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">Ghi chú</label>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="Ghi chú kế hoạch năm học..."
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50"
              >
                {saving ? 'Đang khởi tạo...' : 'Tạo năm học'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmLock)}
        title={
          confirmLock?.status === 'locked'
            ? `Mở khóa năm học ${confirmLock.code}?`
            : `Khóa năm học ${confirmLock?.code}?`
        }
        description={
          confirmLock?.status === 'locked'
            ? 'Sau khi mở khóa, người có thẩm quyền có thể tiếp tục chỉnh sửa dữ liệu năm học này.'
            : 'Khi khóa năm học, toàn bộ dữ liệu giáo viên, lớp, phân công và TKB năm này sẽ ở chế độ chỉ đọc để bảo toàn lịch sử.'
        }
        confirmLabel={confirmLock?.status === 'locked' ? 'Mở khóa' : 'Khóa năm học'}
        danger={confirmLock?.status !== 'locked'}
        loading={saving}
        onConfirm={handleToggleLock}
        onCancel={() => setConfirmLock(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Xóa năm học ${deleteTarget?.code}?`}
        description={`Bạn sắp xóa hoàn toàn năm học "${deleteTarget?.name}" (${deleteTarget?.code}) cùng toàn bộ giáo viên, lớp học, phòng học, phân công chuyên môn và các phương án TKB thuộc năm học này. Thao tác này không thể hoàn tác.`}
        confirmLabel="Xóa năm học"
        danger
        loading={saving}
        onConfirm={handleDeleteYear}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
