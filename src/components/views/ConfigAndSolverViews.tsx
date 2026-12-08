import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Lightbulb,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  APPROVAL_LABELS,
  AppUser,
  canEditData,
  DEFAULT_SCHOOL_BELL_SCHEDULE,
  NavScreenId,
  PeriodScheduleItem,
  RUN_STATUS_LABELS,
  SolverErrorDetail,
  TimetableRun,
  YearBundle,
} from '../../types/tkb';
import { apiDownloadFile, apiRequest } from '../../lib/api';

interface BaseProps {
  bundle: YearBundle;
  user: AppUser;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

// =========================================================================
// SCREEN 8: KHUNG THỜI GIAN (5 SÁNG × 4 TIẾT, 4 CHIỀU × 3 TIẾT, TÙY CẤU HÌNH)
// =========================================================================
const PERIOD_ROWS: { sess: 'morning' | 'afternoon'; p: number }[] = [
  { sess: 'morning', p: 1 },
  { sess: 'morning', p: 2 },
  { sess: 'morning', p: 3 },
  { sess: 'morning', p: 4 },
  { sess: 'afternoon', p: 1 },
  { sess: 'afternoon', p: 2 },
  { sess: 'afternoon', p: 3 },
];

function parseHHMMToMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((hhmm || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatMinutesToHHMM(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const TimeSlotsView: React.FC<BaseProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const isAdminEditable = user.role === 'admin' && bundle.schoolYear.status !== 'locked';
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);

  const [autoGen, setAutoGen] = useState({
    morningStart: '07:00',
    afternoonStart: '14:20',
    periodMinutes: 35,
    recessMinutes: 20,
  });

  const buildScheduleStateFromBundle = () => {
    const map: Record<string, PeriodScheduleItem> = {};
    for (const def of DEFAULT_SCHOOL_BELL_SCHEDULE) {
      const slot = bundle.timeSlots.find(
        (s) => s.session === def.session && s.periodNumber === def.periodNumber
      );
      map[`${def.session}-${def.periodNumber}`] = {
        session: def.session,
        periodNumber: def.periodNumber,
        startTime: slot?.startTime || def.startTime,
        endTime: slot?.endTime || def.endTime,
      };
    }
    return map;
  };

  const [scheduleEdits, setScheduleEdits] = useState<Record<string, PeriodScheduleItem>>(
    buildScheduleStateFromBundle
  );

  useEffect(() => {
    setScheduleEdits(buildScheduleStateFromBundle());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.schoolYear.id, bundle.timeSlots]);

  const isScheduleDirty = useMemo(() => {
    return PERIOD_ROWS.some(({ sess, p }) => {
      const key = `${sess}-${p}`;
      const edited = scheduleEdits[key];
      const current = bundle.timeSlots.find((s) => s.session === sess && s.periodNumber === p);
      if (!edited || !current) return false;
      return edited.startTime !== current.startTime || edited.endTime !== current.endTime;
    });
  }, [scheduleEdits, bundle.timeSlots]);

  const activeMorning = bundle.timeSlots.filter((s) => s.session === 'morning' && s.isActive).length;
  const activeAfternoon = bundle.timeSlots.filter((s) => s.session === 'afternoon' && s.isActive).length;

  const findSlot = (day: number, session: 'morning' | 'afternoon', period: number) =>
    bundle.timeSlots.find(
      (s) => s.dayOfWeek === day && s.session === session && s.periodNumber === period
    );

  const toggleSession = async (dayOfWeek: number, session: 'morning' | 'afternoon', isActive: boolean) => {
    setBusyId(`${dayOfWeek}-${session}`);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/time-slots/session-toggle`, {
        method: 'PUT',
        body: { dayOfWeek, session, isActive },
      });
      await onRefresh();
      onNotify(
        `${isActive ? 'Đã bật' : 'Đã tắt'} buổi ${session === 'morning' ? 'Sáng' : 'Chiều'} Thứ ${dayOfWeek}.`
      );
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleSlot = async (slotId: number, isActive: boolean) => {
    setBusyId(String(slotId));
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/time-slots/${slotId}`, {
        method: 'PUT',
        body: { isActive },
      });
      await onRefresh();
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const updateRowTime = (
    sess: 'morning' | 'afternoon',
    p: number,
    field: 'startTime' | 'endTime',
    value: string
  ) => {
    const key = `${sess}-${p}`;
    setScheduleEdits((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] || { session: sess, periodNumber: p, startTime: '07:00', endTime: '07:35' }),
        [field]: value,
      },
    }));
  };

  const handleAutoCalculateSchedule = () => {
    const mStart = parseHHMMToMinutes(autoGen.morningStart);
    const aStart = parseHHMMToMinutes(autoGen.afternoonStart);
    const dur = Math.max(15, Math.min(90, Number(autoGen.periodMinutes) || 35));
    const recess = Math.max(0, Math.min(60, Number(autoGen.recessMinutes) || 20));
    if (mStart === null || aStart === null) {
      onNotify('Vui lòng nhập giờ bắt đầu buổi sáng và buổi chiều hợp lệ (HH:MM).', 'error');
      return;
    }

    // Sáng: 3 tiết liên tục -> ra chơi -> tiết 4 -> ra về
    const m1End = mStart + dur;
    const m2End = m1End + dur;
    const m3End = m2End + dur;
    const m4Start = m3End + recess;
    const m4End = m4Start + dur;

    // Chiều: tiết 1 -> ra chơi -> tiết 2 -> tiết 3 -> ra về
    const a1End = aStart + dur;
    const a2Start = a1End + recess;
    const a2End = a2Start + dur;
    const a3Start = a2End;
    const a3End = a3Start + dur;

    setScheduleEdits({
      'morning-1': { session: 'morning', periodNumber: 1, startTime: formatMinutesToHHMM(mStart), endTime: formatMinutesToHHMM(m1End) },
      'morning-2': { session: 'morning', periodNumber: 2, startTime: formatMinutesToHHMM(m1End), endTime: formatMinutesToHHMM(m2End) },
      'morning-3': { session: 'morning', periodNumber: 3, startTime: formatMinutesToHHMM(m2End), endTime: formatMinutesToHHMM(m3End) },
      'morning-4': { session: 'morning', periodNumber: 4, startTime: formatMinutesToHHMM(m4Start), endTime: formatMinutesToHHMM(m4End) },
      'afternoon-1': { session: 'afternoon', periodNumber: 1, startTime: formatMinutesToHHMM(aStart), endTime: formatMinutesToHHMM(a1End) },
      'afternoon-2': { session: 'afternoon', periodNumber: 2, startTime: formatMinutesToHHMM(a2Start), endTime: formatMinutesToHHMM(a2End) },
      'afternoon-3': { session: 'afternoon', periodNumber: 3, startTime: formatMinutesToHHMM(a3Start), endTime: formatMinutesToHHMM(a3End) },
    });
    onNotify('Đã tính lại giờ các tiết theo công thức trường. Bấm "Lưu khung giờ học" để áp dụng.');
  };

  const handleResetDefaultSchedule = () => {
    const next: Record<string, PeriodScheduleItem> = {};
    for (const def of DEFAULT_SCHOOL_BELL_SCHEDULE) {
      next[`${def.session}-${def.periodNumber}`] = { ...def };
    }
    setAutoGen({
      morningStart: '07:00',
      afternoonStart: '14:20',
      periodMinutes: 35,
      recessMinutes: 20,
    });
    setScheduleEdits(next);
    onNotify('Đã nạp giờ chuẩn trường (Sáng 07:00 · Chiều 14:20 · Ra chơi 20 phút). Bấm "Lưu khung giờ học" để lưu.');
  };

  const handleSaveSchedule = async () => {
    const items = PERIOD_ROWS.map(({ sess, p }) => scheduleEdits[`${sess}-${p}`]).filter(Boolean);
    setSavingSchedule(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/time-slots/schedule`, {
        method: 'PUT',
        body: { items },
      });
      await onRefresh();
      onNotify('Đã lưu thời gian bắt đầu và kết thúc các tiết học.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  const calcGapMinutes = (endHHMM?: string, nextStartHHMM?: string): number | null => {
    if (!endHHMM || !nextStartHHMM) return null;
    const e = parseHHMMToMinutes(endHHMM);
    const s = parseHHMMToMinutes(nextStartHHMM);
    if (e === null || s === null || s <= e) return null;
    return s - e;
  };

  const morningRecessMins = calcGapMinutes(
    scheduleEdits['morning-3']?.endTime,
    scheduleEdits['morning-4']?.startTime
  );
  const afternoonRecessMins = calcGapMinutes(
    scheduleEdits['afternoon-1']?.endTime,
    scheduleEdits['afternoon-2']?.startTime
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Cấu hình Khung thời gian</h1>
          <p className="mt-1 text-sm text-slate-600">
            Cấu hình linh hoạt 9 buổi/tuần (tối đa 4 tiết sáng và 3 tiết chiều). Buổi sáng mặc định bắt đầu lúc 07:00 (3 tiết liên tục → ra chơi 20 phút → tiết 4 ra về); buổi chiều bắt đầu 14:20 (tiết 1 → ra chơi 20 phút → tiết 2, 3 ra về).
          </p>
        </div>
        <div className="text-xs font-medium text-slate-600 font-mono-num">
          Đang kích hoạt: {activeMorning + activeAfternoon} tiết ({activeMorning} sáng · {activeAfternoon} chiều)
        </div>
      </div>

      {/* Admin-only Period Start / End Time Configurator */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#1E3A5F]" />
            <h2 className="text-sm font-semibold text-slate-900">
              Thời gian bắt đầu & kết thúc tiết học
            </h2>
          </div>
          {!isAdminEditable && (
            <span className="text-xs text-slate-500">
              {bundle.schoolYear.status === 'locked'
                ? 'Năm học đã khóa — chỉ xem.'
                : 'Chỉ Quản trị hệ thống mới được phép thay đổi giờ tiết học.'}
            </span>
          )}
        </div>

        {isAdminEditable && (
          <div className="flex flex-wrap items-end gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Bắt đầu Sáng</label>
              <input
                type="time"
                value={autoGen.morningStart}
                onChange={(e) => setAutoGen((p) => ({ ...p, morningStart: e.target.value }))}
                className="mt-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Bắt đầu Chiều</label>
              <input
                type="time"
                value={autoGen.afternoonStart}
                onChange={(e) => setAutoGen((p) => ({ ...p, afternoonStart: e.target.value }))}
                className="mt-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Thời lượng tiết (phút)</label>
              <input
                type="number"
                min={15}
                max={90}
                value={autoGen.periodMinutes}
                onChange={(e) => setAutoGen((p) => ({ ...p, periodMinutes: Number(e.target.value) || 35 }))}
                className="mt-1 w-24 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">Ra chơi (phút)</label>
              <input
                type="number"
                min={0}
                max={60}
                value={autoGen.recessMinutes}
                onChange={(e) => setAutoGen((p) => ({ ...p, recessMinutes: Number(e.target.value) || 20 }))}
                className="mt-1 w-24 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
              />
            </div>
            <button
              type="button"
              onClick={handleAutoCalculateSchedule}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              Tính giờ tự động
            </button>
            <button
              type="button"
              onClick={handleResetDefaultSchedule}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Giờ chuẩn (07:00 · 14:20)
            </button>
            <button
              type="button"
              disabled={savingSchedule || !isScheduleDirty}
              onClick={handleSaveSchedule}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSchedule ? 'Đang lưu...' : 'Lưu khung giờ học'}
            </button>
          </div>
        )}
      </div>

      {/* Session quick toggle row */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Bật / tắt nhanh theo từng buổi trong tuần</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[2, 3, 4, 5, 6].map((day) => {
            const mSlots = bundle.timeSlots.filter((s) => s.dayOfWeek === day && s.session === 'morning');
            const aSlots = bundle.timeSlots.filter((s) => s.dayOfWeek === day && s.session === 'afternoon');
            const mOn = mSlots.some((s) => s.isActive);
            const aOn = aSlots.some((s) => s.isActive);
            return (
              <div key={day} className="rounded-md border border-slate-200 p-3">
                <div className="text-xs font-semibold text-slate-900">Thứ {day}</div>
                <div className="mt-2.5 space-y-2">
                  <button
                    type="button"
                    disabled={!editable || busyId === `${day}-morning`}
                    onClick={() => toggleSession(day, 'morning', !mOn)}
                    className={`w-full rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      mOn
                        ? 'bg-[#1E3A5F] text-white hover:bg-[#162d4a]'
                        : 'border border-slate-300 bg-slate-50 text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    Sáng: {mOn ? 'Học (4 tiết)' : 'Nghỉ'}
                  </button>
                  <button
                    type="button"
                    disabled={!editable || busyId === `${day}-afternoon`}
                    onClick={() => toggleSession(day, 'afternoon', !aOn)}
                    className={`w-full rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      aOn
                        ? 'bg-slate-800 text-white hover:bg-slate-700'
                        : 'border border-slate-300 bg-slate-50 text-slate-500 hover:bg-slate-100'
                    }`}
                  >
                    Chiều: {aOn ? 'Học (3 tiết)' : 'Nghỉ'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Detailed slot table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Buổi / Tiết</th>
              <th className="px-3 py-3">Giờ bắt đầu – kết thúc</th>
              {[2, 3, 4, 5, 6].map((d) => (
                <th key={d} className="px-3 py-3 text-center">
                  Thứ {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {PERIOD_ROWS.map((row) => {
              const key = `${row.sess}-${row.p}`;
              const editItem = scheduleEdits[key];
              const sample = findSlot(2, row.sess, row.p);
              const showMorningRecessAfter = row.sess === 'morning' && row.p === 3 && morningRecessMins !== null;
              const showAfternoonRecessAfter = row.sess === 'afternoon' && row.p === 1 && afternoonRecessMins !== null;
              const isDismissal =
                (row.sess === 'morning' && row.p === 4) || (row.sess === 'afternoon' && row.p === 3);

              return (
                <React.Fragment key={key}>
                  <tr className={row.sess === 'afternoon' && row.p === 1 ? 'border-t-2 border-slate-300' : ''}>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      <div>
                        {row.sess === 'morning' ? 'Sáng' : 'Chiều'} · Tiết {row.p}
                      </div>
                      {isDismissal && (
                        <div className="text-[11px] font-normal text-slate-500">
                          Hết tiết {row.p} ra về ({editItem?.endTime || sample?.endTime})
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono-num text-xs text-slate-600">
                      {isAdminEditable ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="time"
                            value={editItem?.startTime || sample?.startTime || ''}
                            onChange={(e) => updateRowTime(row.sess, row.p, 'startTime', e.target.value)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-num focus:border-[#1E3A5F] focus:outline-none"
                          />
                          <span className="text-slate-400">–</span>
                          <input
                            type="time"
                            value={editItem?.endTime || sample?.endTime || ''}
                            onChange={(e) => updateRowTime(row.sess, row.p, 'endTime', e.target.value)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-num focus:border-[#1E3A5F] focus:outline-none"
                          />
                        </div>
                      ) : sample ? (
                        `${sample.startTime} – ${sample.endTime}`
                      ) : (
                        '—'
                      )}
                    </td>
                    {[2, 3, 4, 5, 6].map((d) => {
                      const sl = findSlot(d, row.sess, row.p);
                      if (!sl) return <td key={d} className="px-3 py-2 text-center text-xs">—</td>;
                      return (
                        <td key={d} className="px-3 py-2 text-center">
                          <button
                            type="button"
                            disabled={!editable || busyId === String(sl.id)}
                            onClick={() => toggleSlot(sl.id, !sl.isActive)}
                            className={`w-full rounded px-2 py-1.5 text-xs font-medium ${
                              sl.isActive
                                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                            }`}
                          >
                            {sl.isActive ? 'Mở' : 'Nghỉ'}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                  {showMorningRecessAfter && (
                    <tr className="bg-amber-50/70">
                      <td className="px-4 py-1.5 text-xs font-semibold text-amber-800">
                        Ra chơi buổi sáng
                      </td>
                      <td className="px-3 py-1.5 font-mono-num text-xs font-semibold text-amber-800">
                        {scheduleEdits['morning-3']?.endTime} – {scheduleEdits['morning-4']?.startTime} ({morningRecessMins} phút)
                      </td>
                      <td colSpan={5} className="px-3 py-1.5 text-center text-xs text-amber-700">
                        Học 3 tiết liên tục → Ra chơi {morningRecessMins} phút → Vào học Tiết 4
                      </td>
                    </tr>
                  )}
                  {showAfternoonRecessAfter && (
                    <tr className="bg-amber-50/70">
                      <td className="px-4 py-1.5 text-xs font-semibold text-amber-800">
                        Ra chơi buổi chiều
                      </td>
                      <td className="px-3 py-1.5 font-mono-num text-xs font-semibold text-amber-800">
                        {scheduleEdits['afternoon-1']?.endTime} – {scheduleEdits['afternoon-2']?.startTime} ({afternoonRecessMins} phút)
                      </td>
                      <td colSpan={5} className="px-3 py-1.5 text-center text-xs text-amber-700">
                        Học xong Tiết 1 → Ra chơi {afternoonRecessMins} phút → Học Tiết 2, Tiết 3 ra về
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// =========================================================================
// SCREEN 9: RÀNG BUỘC CỨNG (HC01–HC19) & MỀM (SC01–SC09)
// =========================================================================
export const ConstraintsView: React.FC<BaseProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [weights, setWeights] = useState<Record<number, number>>(() => {
    const map: Record<number, number> = {};
    bundle.constraints.forEach((c) => (map[c.id] = c.weight));
    return map;
  });

  const hardList = bundle.constraints.filter((c) => c.constraintType === 'hard');
  const softList = bundle.constraints.filter((c) => c.constraintType === 'soft');

  const updateConstraint = async (id: number, payload: { weight?: number; isEnabled?: boolean }) => {
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/constraints/${id}`, {
        method: 'PUT',
        body: payload,
      });
      await onRefresh();
      onNotify('Đã lưu cấu hình ràng buộc.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Ràng buộc cứng & Mục tiêu tối ưu mềm</h1>
        <p className="mt-1 text-sm text-slate-600">
          Ràng buộc cứng (HC01–HC19) luôn được thuật toán bảo vệ tuyệt đối. Ràng buộc mềm (SC01–SC09) cho phép điều chỉnh trọng số ưu tiên theo thực tế nhà trường.
        </p>
      </div>

      {/* Soft Constraints with Sliders */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">
          Ràng buộc mềm – Mục tiêu tối ưu (SC01–SC09)
        </h2>
        <div className="mt-4 divide-y divide-slate-100">
          {softList.map((c) => {
            const val = weights[c.id] ?? c.weight;
            return (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 py-3.5">
                <div className="min-w-[260px] flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-xs font-semibold text-[#1E3A5F]">
                      {c.code}
                    </span>
                    <span className="text-sm font-medium text-slate-900">{c.name}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">{c.description}</p>
                </div>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      disabled={!editable || !c.isEnabled}
                      value={val}
                      onChange={(e) => setWeights({ ...weights, [c.id]: Number(e.target.value) })}
                      onMouseUp={() => updateConstraint(c.id, { weight: val })}
                      onTouchEnd={() => updateConstraint(c.id, { weight: val })}
                      className="w-32 accent-[#1E3A5F]"
                    />
                    <span className="w-12 text-right font-mono-num text-xs font-semibold text-slate-900">
                      {val} đ
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      disabled={!editable}
                      checked={c.isEnabled}
                      onChange={(e) => updateConstraint(c.id, { isEnabled: e.target.checked })}
                    />
                    Kích hoạt
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Hard Constraints table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Ràng buộc cứng – Tuyệt đối không vi phạm (HC01–HC19)
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <tbody className="divide-y divide-slate-100">
            {hardList.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="w-24 px-5 py-2.5 font-mono-num text-xs font-semibold text-slate-900">
                  {c.code}
                </td>
                <td className="px-3 py-2.5 font-medium text-slate-900">{c.name}</td>
                <td className="px-3 py-2.5 text-xs text-slate-600">{c.description}</td>
                <td className="w-28 px-5 py-2.5 text-right text-xs font-medium text-emerald-700">
                  Bắt buộc
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// =========================================================================
// SCREEN 10: QUẢN LÝ TIẾT KHÓA (KHÓA CỨNG & KHÓA MỀM)
// =========================================================================
export const LockedSlotsView: React.FC<BaseProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    classId: String(bundle.classes[0]?.id || ''),
    subjectId: String(bundle.subjects[0]?.id || ''),
    teacherId: String(bundle.teachers[0]?.id || ''),
    roomId: '',
    timeSlotId: String(bundle.timeSlots.find((s) => s.isActive)?.id || ''),
    lockLevel: 'hard' as 'hard' | 'soft',
    reason: '',
  });

  const classMap = new Map(bundle.classes.map((c) => [c.id, c]));
  const subjMap = new Map(bundle.subjects.map((s) => [s.id, s]));
  const teacherMap = new Map(bundle.teachers.map((t) => [t.id, t]));
  const slotMap = new Map(bundle.timeSlots.map((s) => [s.id, s]));

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/locked-slots`, {
        method: 'POST',
        body: {
          classId: Number(form.classId),
          subjectId: Number(form.subjectId),
          teacherId: Number(form.teacherId),
          roomId: form.roomId ? Number(form.roomId) : null,
          timeSlotId: Number(form.timeSlotId),
          lockLevel: form.lockLevel,
          reason: form.reason,
        },
      });
      await onRefresh();
      setShowAdd(false);
      setForm({ ...form, reason: '' });
      onNotify('Đã thêm tiết khóa cố định.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/locked-slots/${id}`, {
        method: 'DELETE',
      });
      await onRefresh();
      onNotify('Đã gỡ tiết khóa.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Tiết khóa cố định (Khóa cứng / Khóa mềm)</h1>
          <p className="mt-1 text-sm text-slate-600">
            Tiết khóa cứng (ví dụ Chào cờ đầu tuần, Sinh hoạt Đội của Tổng phụ trách) tuyệt đối không bị thuật toán di chuyển (HC10).
          </p>
        </div>
        {editable && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Thêm tiết khóa
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Khung giờ</th>
              <th className="px-4 py-3">Lớp · Môn học</th>
              <th className="px-4 py-3">Giáo viên</th>
              <th className="px-4 py-3">Mức khóa</th>
              <th className="px-4 py-3">Lý do & Người khóa</th>
              {editable && <th className="px-4 py-3 text-right">Gỡ khóa</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {bundle.lockedSlots.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                  Chưa có tiết khóa cố định nào trong năm học này.
                </td>
              </tr>
            ) : (
              bundle.lockedSlots.map((lk) => (
                <tr key={lk.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">
                    {slotMap.get(lk.timeSlotId)?.label || `#${lk.timeSlotId}`}
                  </td>
                  <td className="px-4 py-3 text-slate-800">
                    <span className="font-mono-num font-semibold">
                      {classMap.get(lk.classId)?.code}
                    </span>{' '}
                    · {subjMap.get(lk.subjectId)?.name}
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {teacherMap.get(lk.teacherId)?.code} – {teacherMap.get(lk.teacherId)?.fullName}
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold">
                    {lk.lockLevel === 'hard' ? (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <Lock className="h-3.5 w-3.5" /> Khóa cứng
                      </span>
                    ) : (
                      <span className="text-amber-700">Khóa mềm</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-xs text-slate-800">{lk.reason}</div>
                    <div className="text-[11px] text-slate-500">{lk.lockedByEmail}</div>
                  </td>
                  {editable && (
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(lk.id)}
                        className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleAdd}
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <h2 className="text-lg font-bold text-slate-900">Thêm tiết khóa cố định</h2>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Lớp học</label>
                <select
                  value={form.classId}
                  onChange={(e) => setForm({ ...form, classId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {bundle.classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Môn học</label>
                <select
                  value={form.subjectId}
                  onChange={(e) => setForm({ ...form, subjectId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {bundle.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">Giáo viên</label>
                <select
                  value={form.teacherId}
                  onChange={(e) => setForm({ ...form, teacherId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {bundle.teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} – {t.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Khung giờ</label>
                <select
                  value={form.timeSlotId}
                  onChange={(e) => setForm({ ...form, timeSlotId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {bundle.timeSlots
                    .filter((s) => s.isActive)
                    .map((sl) => (
                      <option key={sl.id} value={sl.id}>
                        {sl.label}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Mức khóa</label>
                <select
                  value={form.lockLevel}
                  onChange={(e) => setForm({ ...form, lockLevel: e.target.value as 'hard' | 'soft' })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="hard">Khóa cứng (tuyệt đối)</option>
                  <option value="soft">Khóa mềm</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">Lý do khóa *</label>
                <input
                  required
                  value={form.reason}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                  placeholder="Ví dụ: Tiết Sinh hoạt Đội cố định của Tổng phụ trách"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                Lưu tiết khóa
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// SCREEN 11: KIỂM TRA DỮ LIỆU ĐẦU VÀO TRƯỚC KHI XẾP
// =========================================================================
export const ValidationView: React.FC<BaseProps & { onNavigate: (s: NavScreenId) => void }> = ({
  bundle,
  onRefresh,
  onNotify,
  onNavigate,
}) => {
  const { validation } = bundle;
  const [filter, setFilter] = useState<'all' | 'error' | 'warning'>('all');
  const [refreshing, setRefreshing] = useState(false);

  const items = validation.issues.filter((i) => filter === 'all' || i.severity === filter);

  const runRecheck = async () => {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  };

  const [exportingValErrors, setExportingValErrors] = useState(false);

  const exportValidationErrors = async () => {
    setExportingValErrors(true);
    try {
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/validation-errors-xlsx`,
        `BaoCaoLoi_DuLieu_${bundle.schoolYear.code}.xlsx`
      );
      onNotify('Đã xuất tệp Excel báo cáo lỗi và giải pháp khắc phục.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setExportingValErrors(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Kiểm tra dữ liệu trước khi xếp TKB</h1>
          <p className="mt-1 text-sm text-slate-600">
            Phát hiện sớm các xung đột khung giờ giáo viên, quá tải phòng chức năng, thiếu phân công hoặc mâu thuẫn tiết khóa cứng kèm giải pháp xử lý.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {validation.issues.length > 0 && (
            <button
              type="button"
              disabled={exportingValErrors}
              onClick={exportValidationErrors}
              className="inline-flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-sm font-medium text-red-800 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              {exportingValErrors ? 'Đang xuất...' : 'Xuất Excel báo lỗi (.xlsx)'}
            </button>
          )}
          <button
            type="button"
            onClick={runRecheck}
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            Kiểm tra lại
          </button>
          {validation.isValid && (
            <button
              type="button"
              onClick={() => onNavigate('solver')}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
            >
              <Play className="h-4 w-4" />
              Chuyển sang Xếp tự động
            </button>
          )}
        </div>
      </div>

      {/* Summary Banner */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {validation.isValid ? (
              <CheckCircle2 className="h-7 w-7 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="h-7 w-7 text-red-600 shrink-0" />
            )}
            <div>
              <div className="text-base font-semibold text-slate-900">
                {validation.isValid
                  ? 'Dữ liệu đầu vào hợp lệ – Sẵn sàng chạy thuật toán toàn trường'
                  : `Phát hiện ${validation.errorCount} lỗi nghiêm trọng cần khắc phục trước khi xếp`}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {validation.summary.totalTeachers} GV hoạt động · {validation.summary.totalClasses} lớp ·{' '}
                {validation.summary.totalAssignedPeriods} tiết phân công · {validation.summary.activeSlots} tiết/tuần khả dụng ·{' '}
                {validation.summary.totalLockedHard} tiết khóa cứng
              </div>
            </div>
          </div>
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            {[
              { id: 'all', label: `Tất cả (${validation.issues.length})` },
              { id: 'error', label: `Lỗi cứng (${validation.errorCount})` },
              { id: 'warning', label: `Cảnh báo (${validation.warningCount})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id as typeof filter)}
                className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  filter === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600" />
          <p className="mt-2 text-sm font-medium text-slate-900">
            Không có lỗi hoặc cảnh báo nào trong bộ lọc hiện tại.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-28 px-4 py-3">Mức độ</th>
                <th className="w-24 px-3 py-3">Mã lỗi</th>
                <th className="w-40 px-3 py-3">Phân mục</th>
                <th className="px-4 py-3">Mô tả lỗi phát sinh</th>
                <th className="w-80 px-4 py-3">Giải pháp sửa lỗi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((iss, idx) => (
                <tr key={idx} className="align-top hover:bg-slate-50">
                  <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                    {iss.severity === 'error' ? (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <AlertCircle className="h-3.5 w-3.5" /> Lỗi cứng
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-700">
                        <AlertTriangle className="h-3.5 w-3.5" /> Cảnh báo
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 font-mono-num text-xs font-semibold text-slate-700">
                    {iss.code}
                  </td>
                  <td className="px-3 py-3 text-xs font-medium text-slate-700">{iss.category}</td>
                  <td className="px-4 py-3 text-sm text-slate-800">
                    <div>{iss.message}</div>
                    {iss.detail && <div className="mt-1 text-xs text-slate-500">{iss.detail}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs text-emerald-900">
                    <div className="flex items-start gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 p-2.5 leading-relaxed">
                      <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      <span>
                        {iss.solution ||
                          iss.detail ||
                          'Kiểm tra và điều chỉnh lại dữ liệu liên quan rồi chạy kiểm tra lại.'}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// SCREEN 12: TỰ ĐỘNG XẾP THỜI KHÓA BIỂU TOÀN TRƯỜNG
// =========================================================================
export const SolverView: React.FC<
  BaseProps & { onOpenRun: (runId: number) => void }
> = ({ bundle, user, onRefresh, onNotify, onOpenRun }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [planName, setPlanName] = useState('Phương án HK1');
  const [numVariants, setNumVariants] = useState<number>(2);
  const [running, setRunning] = useState(false);
  const [exportingRunId, setExportingRunId] = useState<number | null>(null);
  const [exportingValErrors, setExportingValErrors] = useState(false);
  const [lastRuntimeError, setLastRuntimeError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(bundle.runs[0]?.id || null);

  const selectedRun: TimetableRun | null = useMemo(
    () => bundle.runs.find((r) => r.id === selectedRunId) || bundle.runs[0] || null,
    [bundle.runs, selectedRunId]
  );

  const selectedRunErrors: SolverErrorDetail[] = useMemo(() => {
    const diag = selectedRun?.diagnostics;
    if (!diag) return [];
    if (diag.infeasibleDetails && diag.infeasibleDetails.length > 0) {
      return diag.infeasibleDetails;
    }
    const rawList =
      diag.hardViolations && diag.hardViolations.length > 0
        ? diag.hardViolations
        : diag.infeasibleReasons || [];
    return rawList.map((msg) => {
      const m = msg.match(/^([A-Z0-9_]+)\s*:/);
      return {
        code: m ? m[1] : 'SOLVER_ERR',
        severity: 'error' as const,
        category: 'Ràng buộc xếp lịch',
        message: msg,
        solution:
          'Kiểm tra lại dữ liệu Phân công chuyên môn, Lịch nghỉ giáo viên, Phòng học và Tiết khóa cứng tương ứng, sau đó chạy xếp TKB lại.',
      };
    });
  }, [selectedRun]);

  const handleSolve = async () => {
    setRunning(true);
    setLastRuntimeError(null);
    try {
      const res = await apiRequest<{ runs: TimetableRun[] }>(
        `/api/school-years/${bundle.schoolYear.id}/solve`,
        {
          method: 'POST',
          body: { planName, numVariants },
        }
      );
      await onRefresh();
      if (res.runs[0]) {
        setSelectedRunId(res.runs[0].id);
        const st = res.runs[0].status;
        if (st === 'infeasible') {
          onNotify(
            'Không thể xếp phương án do phát sinh lỗi ràng buộc/dữ liệu. Xem chi tiết lỗi và giải pháp sửa lỗi bên dưới hoặc xuất file Excel báo lỗi.',
            'error'
          );
        } else {
          onNotify(`Đã tạo ${res.runs.length} phương án TKB toàn trường thành công.`);
        }
      }
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Có lỗi xảy ra khi chạy thuật toán xếp thời khóa biểu.';
      setLastRuntimeError(msg);
      onNotify(msg, 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleExportRunErrors = async (run: TimetableRun) => {
    setExportingRunId(run.id);
    try {
      await apiDownloadFile(
        `/api/runs/${run.id}/errors-xlsx`,
        `BaoCaoLoi_TKB_${bundle.schoolYear.code}_v${run.versionNumber}.xlsx`
      );
      onNotify('Đã xuất tệp Excel thông báo lỗi và giải pháp khắc phục.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setExportingRunId(null);
    }
  };

  const handleExportValidationErrors = async () => {
    setExportingValErrors(true);
    try {
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/validation-errors-xlsx`,
        `BaoCaoLoi_DuLieu_${bundle.schoolYear.code}.xlsx`
      );
      onNotify('Đã xuất tệp Excel danh sách lỗi dữ liệu và giải pháp khắc phục.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setExportingValErrors(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Tự động xếp Thời khóa biểu toàn trường</h1>
        <p className="mt-1 text-sm text-slate-600">
          Thuật toán giải đồng thời 100% lớp, giáo viên, phòng học và tiết khóa; tối ưu tiết trống xen giữa (SC01) và ưu tiên Toán, Tiếng Việt buổi sáng (SC02, SC03).
        </p>
      </div>

      {/* Control Panel */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-700">Tên đợt / phương án xếp</label>
            <input
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              placeholder="Ví dụ: Phương án chính thức tuần 1"
            />
          </div>
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700">
              Số phương án tạo để so sánh
            </label>
            <select
              value={numVariants}
              onChange={(e) => setNumVariants(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value={1}>1 phương án (Cân bằng toàn diện)</option>
              <option value={2}>2 phương án (Cân bằng + Ưu tiên Toán/TV sáng)</option>
              <option value={3}>3 phương án (Cân bằng + Toán/TV sáng + Tối thiểu tiết trống)</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <button
              type="button"
              disabled={!editable || running}
              onClick={handleSolve}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-4 w-4" />
              {running ? 'Đang tối ưu toàn trường...' : 'Chạy xếp tự động'}
            </button>
          </div>
        </div>

        {lastRuntimeError && (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-4 text-xs text-red-900">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div className="space-y-1">
                <div className="font-semibold">Lỗi phát sinh khi chạy xếp thời khóa biểu:</div>
                <div>{lastRuntimeError}</div>
                <div className="text-emerald-900">
                  <strong>Giải pháp:</strong> Kiểm tra lại dữ liệu đầu vào tại mục “Kiểm tra dữ liệu” (khung thời gian, lớp, giáo viên, phân công, tiết khóa) rồi thử chạy lại.
                </div>
              </div>
            </div>
          </div>
        )}

        {!bundle.validation.isValid && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            <div>
              <strong>Cảnh báo dữ liệu đầu vào:</strong> Hiện có {bundle.validation.errorCount} lỗi cứng cần khắc phục. Khi chạy xếp TKB, hệ thống sẽ báo chi tiết từng lỗi, giải pháp sửa lỗi và cho phép xuất file Excel.
            </div>
            <button
              type="button"
              disabled={exportingValErrors}
              onClick={handleExportValidationErrors}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingValErrors ? 'Đang xuất...' : 'Xuất Excel lỗi dữ liệu'}
            </button>
          </div>
        )}
      </div>

      {/* Prominent Error Diagnostics & Actionable Solutions Panel for Selected Infeasible / Violated Run */}
      {selectedRun && (selectedRun.status === 'infeasible' || selectedRunErrors.length > 0) && (
        <div className="overflow-hidden rounded-lg border border-red-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-5 py-3.5">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <div>
                <h2 className="text-sm font-bold text-red-900">
                  Phát hiện {selectedRunErrors.length} lỗi khi chạy xếp TKB ({selectedRun.name})
                </h2>
                <p className="mt-0.5 text-xs text-red-800">
                  Xem rõ từng lỗi phát sinh và thực hiện theo cột “Giải pháp sửa lỗi” tương ứng, sau đó chạy xếp tự động lại.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={exportingRunId === selectedRun.id}
              onClick={() => handleExportRunErrors(selectedRun)}
              className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              {exportingRunId === selectedRun.id
                ? 'Đang xuất Excel...'
                : 'Xuất file Excel thông báo lỗi (.xlsx)'}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="w-12 px-3 py-2.5 text-center">STT</th>
                  <th className="w-24 px-3 py-2.5">Mã lỗi</th>
                  <th className="w-40 px-3 py-2.5">Phân mục</th>
                  <th className="px-4 py-2.5">Lỗi phát sinh</th>
                  <th className="w-96 px-4 py-2.5">Giải pháp sửa lỗi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {selectedRunErrors.map((err, idx) => (
                  <tr key={idx} className="align-top hover:bg-slate-50/70">
                    <td className="px-3 py-3 text-center font-mono-num text-xs text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs font-bold text-red-700 whitespace-nowrap">
                      {err.code}
                    </td>
                    <td className="px-3 py-3 text-xs font-medium text-slate-800">{err.category}</td>
                    <td className="px-4 py-3 text-xs leading-relaxed text-red-900">
                      {err.message}
                    </td>
                    <td className="px-4 py-3 text-xs text-emerald-900">
                      <div className="flex items-start gap-1.5 rounded-md border border-emerald-200 bg-emerald-50/70 p-2.5 leading-relaxed">
                        <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                        <span>{err.solution}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Candidate Runs Comparison Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Danh sách phương án đã chạy ({bundle.runs.length})
          </h2>
        </div>
        {bundle.runs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Chưa có phiên chạy nào. Nhấn “Chạy xếp tự động” để sinh phương án thời khóa biểu toàn trường.
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-3">Phương án</th>
                <th className="px-3 py-3">Trạng thái kết quả</th>
                <th className="px-3 py-3 text-right">Điểm tối ưu</th>
                <th className="px-3 py-3 text-right">Tiết trống GV</th>
                <th className="px-3 py-3 text-right">Toán/TV chiều</th>
                <th className="px-3 py-3">Phê duyệt</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bundle.runs.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSelectedRunId(r.id)}
                  className={`cursor-pointer ${
                    selectedRun?.id === r.id ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{r.name}</div>
                    <div className="text-xs text-slate-500 font-mono-num">
                      v{r.versionNumber} · {new Date(r.createdAt).toLocaleString('vi-VN')}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-xs font-semibold">
                    <span className={RUN_STATUS_LABELS[r.status]?.colorClass}>
                      {RUN_STATUS_LABELS[r.status]?.label}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-mono-num font-semibold text-slate-900">
                    {r.score}/100
                  </td>
                  <td className="px-3 py-3 text-right font-mono-num text-slate-800">
                    {r.totalGaps}
                  </td>
                  <td className="px-3 py-3 text-right font-mono-num text-slate-800">
                    {r.morningCoreViolations}
                  </td>
                  <td className="px-3 py-3 text-xs font-medium">
                    <span className={APPROVAL_LABELS[r.approvalStatus]?.colorClass}>
                      {APPROVAL_LABELS[r.approvalStatus]?.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {r.status === 'infeasible' ? (
                      <button
                        type="button"
                        disabled={exportingRunId === r.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRunId(r.id);
                          handleExportRunErrors(r);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {exportingRunId === r.id ? 'Đang xuất...' : 'Xuất Excel lỗi'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenRun(r.id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <Eye className="h-3.5 w-3.5" /> Xem & Chỉnh sửa
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Selected Run Detailed Diagnostics (for valid / suboptimal runs) */}
      {selectedRun?.diagnostics && selectedRun.status !== 'infeasible' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Soft Constraints */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Đánh giá mức độ đạt ưu tiên mềm ({selectedRun.name})
            </h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2">Mã</th>
                    <th className="py-2">Mục tiêu tối ưu</th>
                    <th className="py-2 text-right">Trọng số</th>
                    <th className="py-2 text-right">Kết quả</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedRun.diagnostics.softSummary.map((s) => (
                    <tr key={s.code}>
                      <td className="py-2 font-mono-num font-semibold text-[#1E3A5F]">{s.code}</td>
                      <td className="py-2 text-slate-800">{s.name}</td>
                      <td className="py-2 text-right font-mono-num text-slate-500">{s.weight}</td>
                      <td
                        className={`py-2 text-right font-medium ${
                          s.violations === 0 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {s.impact}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Teacher Gaps & Afternoon Math/Vietnamese report */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Thống kê tiết trống xen giữa theo giáo viên (Tổng: {selectedRun.totalGaps})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Chỉ tính khoảng trống giữa tiết đầu tiên và tiết cuối cùng trong cùng buổi học.
              </p>
              <div className="mt-3 max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs">
                {(selectedRun.diagnostics.teacherGaps || [])
                  .filter((g) => g.gapCount > 0)
                  .map((g) => (
                    <div key={g.teacherId} className="flex items-start justify-between gap-3 py-2">
                      <div>
                        <span className="font-mono-num font-semibold text-slate-900">
                          {g.teacherCode}
                        </span>{' '}
                        – {g.teacherName}
                        <div className="text-[11px] text-slate-500">{g.details.join(' · ')}</div>
                      </div>
                      <span className="font-mono-num font-semibold text-amber-700 shrink-0">
                        {g.gapCount} tiết
                      </span>
                    </div>
                  ))}
                {(selectedRun.diagnostics.teacherGaps || []).every((g) => g.gapCount === 0) && (
                  <div className="py-4 text-center text-emerald-700 font-medium">
                    Đạt tối ưu tuyệt đối: 0 tiết trống xen giữa trên toàn bộ giáo viên.
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Báo cáo Toán & Tiếng Việt xếp buổi chiều ({selectedRun.morningCoreViolations} tiết)
              </h3>
              {selectedRun.diagnostics.afternoonCorePeriods.length === 0 ? (
                <p className="mt-2 text-xs font-medium text-emerald-700">
                  100% tiết Toán và Tiếng Việt toàn trường đã được xếp vào buổi sáng.
                </p>
              ) : (
                <div className="mt-2 max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {selectedRun.diagnostics.afternoonCorePeriods.map((item, idx) => (
                    <div key={idx} className="py-1.5">
                      <span className="font-semibold text-slate-900">
                        {item.className} · {item.subjectName}
                      </span>{' '}
                      ({item.dayLabel}, {item.periodLabel}) —{' '}
                      <span className="text-slate-500">{item.reason}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
