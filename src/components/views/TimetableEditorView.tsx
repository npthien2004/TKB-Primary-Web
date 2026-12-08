import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Download,
  FileText,
  Lock,
  Printer,
  RotateCcw,
  Unlock,
  X,
} from 'lucide-react';
import {
  APPROVAL_LABELS,
  AppUser,
  canApprove,
  canEditData,
  ROOM_TYPE_LABELS,
  TimetableEntry,
  TimetableRun,
  YearBundle,
} from '../../types/tkb';
import { apiDownloadFile, apiRequest } from '../../lib/api';
import {
  buildHomeroomTeacherIdSet,
  formatShortTeacherName,
  isNonHomeroomTeacher,
  isSubjectTeacherGVBM,
} from '../../lib/teacherFormat';

interface TimetableEditorViewProps {
  bundle: YearBundle;
  user: AppUser;
  selectedRunId: number | null;
  onSelectRun: (runId: number) => void;
  onRefreshBundle: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

type Perspective =
  | 'class'
  | 'teacher'
  | 'gvbm_teachers'
  | 'non_homeroom_teachers'
  | 'school'
  | 'grade'
  | 'subject'
  | 'room';

interface UndoRecord {
  entryId: number;
  previousSlotId: number;
}

export const TimetableEditorView: React.FC<TimetableEditorViewProps> = ({
  bundle,
  user,
  selectedRunId,
  onSelectRun,
  onRefreshBundle,
  onNotify,
}) => {
  const validRuns = bundle.runs.filter((r) => r.status !== 'infeasible');
  const activeRunId = selectedRunId && validRuns.some((r) => r.id === selectedRunId)
    ? selectedRunId
    : validRuns[0]?.id || null;

  const [runDetail, setRunDetail] = useState<TimetableRun | null>(null);
  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const [perspective, setPerspective] = useState<Perspective>(
    user.role === 'teacher' ? 'teacher' : 'class'
  );
  const [selectedClassId, setSelectedClassId] = useState<number>(bundle.classes[0]?.id || 0);
  const [selectedTeacherId, setSelectedTeacherId] = useState<number>(() => {
    if (user.teacherCode) {
      const matched = bundle.teachers.find((t) => t.code === user.teacherCode);
      if (matched) return matched.id;
    }
    return bundle.teachers[0]?.id || 0;
  });
  const homeroomTeacherIds = useMemo(
    () => buildHomeroomTeacherIdSet(bundle.classes, bundle.teachers),
    [bundle.classes, bundle.teachers]
  );
  const gvbmTeachers = useMemo(
    () => bundle.teachers.filter((t) => isSubjectTeacherGVBM(t, homeroomTeacherIds)),
    [bundle.teachers, homeroomTeacherIds]
  );
  const nonHomeroomTeachers = useMemo(
    () => bundle.teachers.filter((t) => isNonHomeroomTeacher(t, homeroomTeacherIds)),
    [bundle.teachers, homeroomTeacherIds]
  );

  const [selectedGvbmTeacherId, setSelectedGvbmTeacherId] = useState<number>(() => {
    if (user.teacherCode) {
      const matched = bundle.teachers.find((t) => t.code === user.teacherCode);
      if (matched && !homeroomTeacherIds.has(matched.id)) return matched.id;
    }
    return gvbmTeachers[0]?.id || bundle.teachers[0]?.id || 0;
  });
  const [selectedGrade, setSelectedGrade] = useState<number>(1);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(bundle.subjects[0]?.id || 0);
  const [selectedRoomId, setSelectedRoomId] = useState<number>(bundle.rooms[0]?.id || 0);
  const [busyExportPdf, setBusyExportPdf] = useState(false);

  // Manual edit selection, undo history & functional-room negotiation modal
  const [selectedEntryId, setSelectedEntryId] = useState<number | null>(null);
  const [conflictErrors, setConflictErrors] = useState<string[]>([]);
  const [undoStack, setUndoStack] = useState<UndoRecord[]>([]);
  const [busyMove, setBusyMove] = useState(false);
  const [roomSwapEntry, setRoomSwapEntry] = useState<TimetableEntry | null>(null);
  const [busyRoomSwap, setBusyRoomSwap] = useState(false);

  const classMap = useMemo(() => new Map(bundle.classes.map((c) => [c.id, c])), [bundle.classes]);
  const teacherMap = useMemo(() => new Map(bundle.teachers.map((t) => [t.id, t])), [bundle.teachers]);
  const subjectMap = useMemo(() => new Map(bundle.subjects.map((s) => [s.id, s])), [bundle.subjects]);
  const roomMap = useMemo(() => new Map(bundle.rooms.map((r) => [r.id, r])), [bundle.rooms]);
  const slotMap = useMemo(
    () => new Map(bundle.timeSlots.map((s) => [s.id, s])),
    [bundle.timeSlots]
  );

  useEffect(() => {
    if (gvbmTeachers.length > 0 && !gvbmTeachers.some((t) => t.id === selectedGvbmTeacherId)) {
      setSelectedGvbmTeacherId(gvbmTeachers[0].id);
    }
  }, [gvbmTeachers, selectedGvbmTeacherId]);

  const canModifyThisRun =
    bundle.schoolYear.status !== 'locked' &&
    Boolean(runDetail) &&
    (runDetail!.approvalStatus === 'approved'
      ? canApprove(user.role)
      : canEditData(user.role));

  useEffect(() => {
    if (!activeRunId) {
      setRunDetail(null);
      setEntries([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiRequest<{ run: TimetableRun; entries: TimetableEntry[] }>(`/api/runs/${activeRunId}`)
      .then((data) => {
        if (!cancelled) {
          setRunDetail(data.run);
          setEntries(data.entries);
          setSelectedEntryId(null);
          setConflictErrors([]);
        }
      })
      .catch((err) => onNotify(err.message, 'error'))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeRunId]);

  const findSlot = (day: number, session: 'morning' | 'afternoon', period: number) =>
    bundle.timeSlots.find(
      (s) => s.dayOfWeek === day && s.session === session && s.periodNumber === period
    );

  const executeMove = async (entryId: number, targetTimeSlotId: number, pushUndo = true) => {
    if (!runDetail) return;
    const moving = entries.find((e) => e.id === entryId);
    if (!moving || moving.timeSlotId === targetTimeSlotId) {
      setSelectedEntryId(null);
      return;
    }
    setBusyMove(true);
    setConflictErrors([]);
    try {
      const res = await apiRequest<{
        run: TimetableRun;
        entries: TimetableEntry[];
        swappedWithEntryId: number | null;
      }>(`/api/runs/${runDetail.id}/move`, {
        method: 'POST',
        body: { entryId, targetTimeSlotId },
      });
      if (pushUndo) {
        setUndoStack((prev) => [...prev, { entryId, previousSlotId: moving.timeSlotId }]);
      }
      setRunDetail(res.run);
      setEntries(res.entries);
      setSelectedEntryId(null);
      await onRefreshBundle();
      onNotify(
        res.swappedWithEntryId
          ? 'Đã hoán đổi 2 tiết học (0 vi phạm ràng buộc cứng).'
          : 'Đã di chuyển tiết học sang khung giờ mới.'
      );
    } catch (err: unknown) {
      const msg = (err as Error).message;
      setConflictErrors(msg.split('\n').filter(Boolean));
      onNotify('Không thể di chuyển do vi phạm ràng buộc cứng.', 'error');
    } finally {
      setBusyMove(false);
    }
  };

  const handleUndo = async () => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    await executeMove(last.entryId, last.previousSlotId, false);
  };

  const isHomeroomFallbackEntry = (entry: TimetableEntry): boolean => {
    const subj = subjectMap.get(entry.subjectId);
    const cls = classMap.get(entry.classId);
    return Boolean(
      subj &&
        cls &&
        subj.requiredRoomType !== 'homeroom' &&
        cls.homeroomRoomId &&
        entry.roomId === cls.homeroomRoomId
    );
  };

  const getSatelliteParityBadge = (
    entry: TimetableEntry,
    slot?: { dayOfWeek: number; session: 'morning' | 'afternoon'; periodNumber: number } | null
  ): {
    isPrimaryParity: boolean;
    note: string;
    shortNote: string;
  } => {
    const cls = classMap.get(entry.classId);
    const subj = subjectMap.get(entry.subjectId);
    const rule = cls?.campusType === 'satellite' && cls.satelliteRule?.enabled ? cls.satelliteRule : null;
    if (!rule || !subj) return { isPrimaryParity: false, note: '', shortNote: '' };
    const primaryCode = (rule.primarySubjectCode || 'TIN').trim().toUpperCase();
    if (subj.code.trim().toUpperCase() !== primaryCode) {
      return { isPrimaryParity: false, note: '', shortNote: '' };
    }
    if (rule.weekParity === 'all') {
      return { isPrimaryParity: false, note: '', shortNote: '' };
    }
    const isFridayAfternoon = Boolean(slot && slot.dayOfWeek === 6 && slot.session === 'afternoon');
    const isDouble = rule.allowDoubleConsecutive && (rule.consecutivePeriods || 2) >= 2;
    const countLabel = isDouble ? `${Math.max(2, rule.consecutivePeriods || 2)} tiết ` : '';
    if (rule.weekParity === 'even') {
      return {
        isPrimaryParity: true,
        note: isFridayAfternoon
          ? `Chiều T6 · Dạy ${countLabel}tuần chẵn rồi về · Tuần lẻ nghỉ`
          : `Dạy ${countLabel}tuần chẵn · Tuần lẻ nghỉ`,
        shortNote: isFridayAfternoon ? 'C6: 2t tuần chẵn về' : `Dạy ${countLabel}tuần chẵn`,
      };
    }
    return {
      isPrimaryParity: true,
      note: isFridayAfternoon
        ? `Chiều T6 · Dạy ${countLabel}tuần lẻ rồi về · Tuần chẵn nghỉ`
        : `Dạy ${countLabel}tuần lẻ · Tuần chẵn nghỉ`,
      shortNote: isFridayAfternoon ? 'C6: 2t tuần lẻ về' : `Dạy ${countLabel}tuần lẻ`,
    };
  };

  const getSameSlotSpecialistPeers = (entry: TimetableEntry): TimetableEntry[] => {
    const subj = subjectMap.get(entry.subjectId);
    if (!subj || subj.requiredRoomType === 'homeroom') return [];
    return entries.filter((other) => {
      if (other.id === entry.id || other.timeSlotId !== entry.timeSlotId) return false;
      const oSubj = subjectMap.get(other.subjectId);
      return Boolean(oSubj && oSubj.requiredRoomType === subj.requiredRoomType);
    });
  };

  const canNegotiateRoom = (entry: TimetableEntry): boolean => {
    if (bundle.schoolYear.status === 'locked') return false;
    const subj = subjectMap.get(entry.subjectId);
    if (!subj || subj.requiredRoomType === 'homeroom') return false;
    if (canEditData(user.role) || user.role === 'dept_head') return true;
    const myCode = (user.teacherCode || '').trim().toUpperCase();
    if (!myCode) return false;
    const myEntryTeacherCode = (teacherMap.get(entry.teacherId)?.code || '').trim().toUpperCase();
    if (myEntryTeacherCode === myCode) return true;
    return getSameSlotSpecialistPeers(entry).some(
      (p) => (teacherMap.get(p.teacherId)?.code || '').trim().toUpperCase() === myCode
    );
  };

  const executeRoomSwap = async (payload: {
    entryId: number;
    peerEntryId?: number;
    targetRoomId?: number;
  }) => {
    if (!runDetail) return;
    setBusyRoomSwap(true);
    try {
      const res = await apiRequest<{
        run: TimetableRun;
        entries: TimetableEntry[];
        message?: string;
      }>(`/api/runs/${runDetail.id}/swap-room`, {
        method: 'POST',
        body: payload,
      });
      setRunDetail(res.run);
      setEntries(res.entries);
      setRoomSwapEntry(null);
      await onRefreshBundle();
      onNotify(res.message || 'Đã cập nhật thỏa thuận đổi phòng học.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusyRoomSwap(false);
    }
  };

  const handleToggleLock = async (entry: TimetableEntry) => {
    if (!runDetail || !canModifyThisRun) return;
    const nextLock = entry.lockLevel === 'hard' ? 'none' : 'hard';
    try {
      const updated = await apiRequest<TimetableEntry>(`/api/runs/${runDetail.id}/toggle-lock`, {
        method: 'POST',
        body: { entryId: entry.id, lockLevel: nextLock },
      });
      setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      onNotify(nextLock === 'hard' ? 'Đã khóa cứng tiết học.' : 'Đã mở khóa tiết học.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleExportCurrentXlsx = async (overrideScope?: 'gvbm_all' | 'gvbm_one') => {
    if (!runDetail) return;
    try {
      let scope = 'school';
      let filterId: number | undefined;
      let grade: number | undefined;

      if (overrideScope === 'gvbm_all') {
        scope = 'gvbm_teachers';
      } else if (overrideScope === 'gvbm_one') {
        scope = 'gvbm_teachers';
        filterId = selectedGvbmTeacherId;
      } else if (perspective === 'class') {
        scope = 'class';
        filterId = selectedClassId;
      } else if (perspective === 'teacher') {
        scope = 'teacher';
        filterId = selectedTeacherId;
      } else if (perspective === 'gvbm_teachers') {
        scope = 'gvbm_teachers';
      } else if (perspective === 'non_homeroom_teachers') {
        scope = 'non_homeroom_teachers';
      } else if (perspective === 'grade') {
        scope = 'grade';
        grade = selectedGrade;
      } else {
        scope = 'school';
      }

      const qs = new URLSearchParams({
        scope,
        runId: String(runDetail.id),
        ...(filterId ? { filterId: String(filterId) } : {}),
        ...(grade ? { grade: String(grade) } : {}),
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

  const handleExportCurrentPdf = async (overrideScope?: 'gvbm_all' | 'gvbm_one') => {
    if (!runDetail) return;
    setBusyExportPdf(true);
    try {
      let scope: string = perspective;
      let filterId: number | undefined;
      let grade: number | undefined;

      if (overrideScope === 'gvbm_all') {
        scope = 'gvbm_teachers';
      } else if (overrideScope === 'gvbm_one') {
        scope = 'gvbm_teachers';
        filterId = selectedGvbmTeacherId;
      } else if (perspective === 'class') {
        filterId = selectedClassId;
      } else if (perspective === 'teacher') {
        filterId = selectedTeacherId;
      } else if (perspective === 'gvbm_teachers') {
        scope = 'gvbm_teachers';
      } else if (perspective === 'grade') {
        grade = selectedGrade;
      } else if (perspective === 'room') {
        filterId = selectedRoomId;
      } else if (perspective === 'subject') {
        filterId = selectedSubjectId;
      }

      const qs = new URLSearchParams({
        scope,
        runId: String(runDetail.id),
        ...(filterId ? { filterId: String(filterId) } : {}),
        ...(grade ? { grade: String(grade) } : {}),
      });
      await apiDownloadFile(
        `/api/school-years/${bundle.schoolYear.id}/export-pdf?${qs.toString()}`,
        `TKB_${bundle.schoolYear.code}_${scope}.pdf`
      );
      onNotify('Đã tải xuống tệp PDF (.pdf) thành công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusyExportPdf(false);
    }
  };

  const handleBrowserPrint = () => {
    try {
      window.print();
    } catch {
      onNotify(
        'Trình duyệt đang chặn hộp thoại in trực tiếp. Vui lòng dùng nút "Xuất PDF (.pdf)".',
        'error'
      );
    }
  };

  if (validRuns.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
        <h2 className="text-base font-semibold text-slate-900">Chưa có phương án TKB hợp lệ</h2>
        <p className="mt-1 text-sm text-slate-500">
          Vui lòng chạy phân hệ “Tự động xếp TKB” trước để khởi tạo lưới thời khóa biểu toàn trường.
        </p>
      </div>
    );
  }

  const periodRows = [
    { session: 'morning' as const, p: 1 },
    { session: 'morning' as const, p: 2 },
    { session: 'morning' as const, p: 3 },
    { session: 'morning' as const, p: 4 },
    { session: 'afternoon' as const, p: 1 },
    { session: 'afternoon' as const, p: 2 },
    { session: 'afternoon' as const, p: 3 },
  ];

  // Filter entries for single-grid views (class, teacher, gvbm_teachers, room, subject)
  const getCellEntries = (slotId: number): TimetableEntry[] => {
    if (perspective === 'class') {
      return entries.filter((e) => e.classId === selectedClassId && e.timeSlotId === slotId);
    }
    if (perspective === 'teacher') {
      return entries.filter((e) => e.teacherId === selectedTeacherId && e.timeSlotId === slotId);
    }
    if (perspective === 'gvbm_teachers') {
      return entries.filter((e) => e.teacherId === selectedGvbmTeacherId && e.timeSlotId === slotId);
    }
    if (perspective === 'room') {
      return entries.filter((e) => e.roomId === selectedRoomId && e.timeSlotId === slotId);
    }
    if (perspective === 'subject') {
      return entries.filter((e) => e.subjectId === selectedSubjectId && e.timeSlotId === slotId);
    }
    return [];
  };

  const isTeacherGridView = perspective === 'teacher' || perspective === 'gvbm_teachers';

  const matrixClasses =
    perspective === 'grade'
      ? bundle.classes.filter((c) => c.grade === selectedGrade)
      : bundle.classes;

  const activeClass = perspective === 'class' ? classMap.get(selectedClassId) || null : null;
  const activeSatelliteRule =
    activeClass?.campusType === 'satellite' && activeClass.satelliteRule?.enabled
      ? activeClass.satelliteRule
      : null;
  const activeClassHasFridayFallback = Boolean(
    activeClass &&
      activeSatelliteRule &&
      entries.some((e) => {
        if (e.classId !== activeClass.id) return false;
        const sl = slotMap.get(e.timeSlotId);
        const subj = subjectMap.get(e.subjectId);
        return Boolean(
          sl &&
            sl.dayOfWeek === 6 &&
            sl.session === 'afternoon' &&
            subj &&
            subj.code.trim().toUpperCase() === activeSatelliteRule.primarySubjectCode.toUpperCase()
        );
      })
  );
  const activeTeacher =
    perspective === 'teacher'
      ? teacherMap.get(selectedTeacherId) || null
      : perspective === 'gvbm_teachers'
      ? teacherMap.get(selectedGvbmTeacherId) || null
      : null;
  const activeTeacherMaxDay =
    activeTeacher?.teacherConstraints?.maxPeriodsPerDay !== null &&
    activeTeacher?.teacherConstraints?.maxPeriodsPerDay !== undefined
      ? Math.min(7, activeTeacher.teacherConstraints.maxPeriodsPerDay)
      : 7;
  const teacherDayStats = useMemo(() => {
    const map = new Map<number, { morning: number; afternoon: number; total: number }>();
    for (let d = 2; d <= 6; d++) map.set(d, { morning: 0, afternoon: 0, total: 0 });
    if (!activeTeacher) return map;
    for (const e of entries) {
      if (e.teacherId !== activeTeacher.id) continue;
      const sl = slotMap.get(e.timeSlotId);
      if (!sl) continue;
      const rec = map.get(sl.dayOfWeek);
      if (!rec) continue;
      if (sl.session === 'morning') rec.morning++;
      else rec.afternoon++;
      rec.total++;
    }
    return map;
  }, [activeTeacher, entries, slotMap]);
  const subjectByCode = useMemo(
    () => new Map(bundle.subjects.map((s) => [s.code.toUpperCase(), s])),
    [bundle.subjects]
  );

  const printTitle = (() => {
    if (perspective === 'class') {
      const c = classMap.get(selectedClassId);
      const hr = c?.homeroomTeacherId ? teacherMap.get(c.homeroomTeacherId) : null;
      return `THỜI KHÓA BIỂU ${c?.name.toUpperCase() || ''}${c?.campusType === 'satellite' ? ` (${c.campusName || 'Điểm lẻ'})` : ''} – GVCN: ${hr?.fullName || ''}`;
    }
    if (perspective === 'teacher') {
      const t = teacherMap.get(selectedTeacherId);
      return `THỜI KHÓA BIỂU GIÁO VIÊN: ${t?.fullName.toUpperCase() || ''} (${t?.code || ''})`;
    }
    if (perspective === 'gvbm_teachers') {
      const t = teacherMap.get(selectedGvbmTeacherId);
      return `THỜI KHÓA BIỂU GIÁO VIÊN BỘ MÔN: ${t?.fullName.toUpperCase() || ''} (${t?.code || ''})`;
    }
    if (perspective === 'non_homeroom_teachers') {
      return 'THỜI KHÓA BIỂU CHUNG TOÀN THỂ GIÁO VIÊN (TRỪ GIÁO VIÊN CHỦ NHIỆM)';
    }
    if (perspective === 'grade') return `THỜI KHÓA BIỂU KHỐI ${selectedGrade}`;
    if (perspective === 'room') return `LỊCH SỬ DỤNG PHÒNG: ${roomMap.get(selectedRoomId)?.name || ''}`;
    if (perspective === 'subject') return `THỜI KHÓA BIỂU MÔN: ${subjectMap.get(selectedSubjectId)?.name || ''}`;
    return 'THỜI KHÓA BIỂU TOÀN TRƯỜNG';
  })();

  return (
    <div className="space-y-5">
      {/* Print-only header */}
      <div className="hidden print-only mb-4 text-center">
        <div className="text-lg font-bold uppercase">{printTitle}</div>
        <div className="text-xs text-slate-600">
          {bundle.schoolYear.name} · Phương án: {runDetail?.name} (v{runDetail?.versionNumber}) · Ngày in:{' '}
          {new Date().toLocaleDateString('vi-VN')}
        </div>
      </div>

      {/* Header + Action bar (hidden when printing) */}
      <div className="no-print flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Xem & Chỉnh sửa Thời khóa biểu</h1>
          <p className="mt-1 text-sm text-slate-600">
            {runDetail && (
              <>
                Điểm tối ưu <span className="font-mono-num font-semibold text-slate-900">{runDetail.score}/100</span> ·{' '}
                Tiết trống GV <span className="font-mono-num font-semibold text-slate-900">{runDetail.totalGaps}</span> ·{' '}
                Toán/TV chiều <span className="font-mono-num font-semibold text-slate-900">{runDetail.morningCoreViolations}</span> ·{' '}
                <span className={APPROVAL_LABELS[runDetail.approvalStatus]?.colorClass}>
                  {APPROVAL_LABELS[runDetail.approvalStatus]?.label}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeRunId || ''}
            onChange={(e) => onSelectRun(Number(e.target.value))}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
          >
            {validRuns.map((r) => (
              <option key={r.id} value={r.id}>
                v{r.versionNumber} – {r.name} ({r.score}đ)
              </option>
            ))}
          </select>

          {canModifyThisRun && undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              disabled={busyMove}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Hoàn tác ({undoStack.length})
            </button>
          )}

          <button
            type="button"
            onClick={() => handleExportCurrentXlsx()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" /> Xuất Excel
          </button>

          <button
            type="button"
            onClick={() => handleExportCurrentPdf()}
            disabled={busyExportPdf}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-2 text-xs font-medium text-white hover:bg-[#162d4a] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" /> {busyExportPdf ? 'Đang tạo PDF...' : 'Xuất PDF (.pdf)'}
          </button>

          <button
            type="button"
            onClick={handleBrowserPrint}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" /> In trang
          </button>
        </div>
      </div>

      {/* Perspective Tabs + Entity Selector */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {[
            { id: 'class', label: 'Theo lớp' },
            { id: 'teacher', label: 'Theo giáo viên' },
            { id: 'gvbm_teachers', label: `Riêng từng GVBM (${gvbmTeachers.length})` },
            { id: 'non_homeroom_teachers', label: `Chung GV trừ GVCN (${nonHomeroomTeachers.length})` },
            { id: 'school', label: 'Toàn trường' },
            { id: 'grade', label: 'Theo khối' },
            { id: 'room', label: 'Theo phòng' },
            { id: 'subject', label: 'Theo môn' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setPerspective(tab.id as Perspective);
                setSelectedEntryId(null);
                setConflictErrors([]);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                perspective === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {perspective === 'class' && (
            <select
              value={selectedClassId}
              onChange={(e) => {
                setSelectedClassId(Number(e.target.value));
                setSelectedEntryId(null);
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {bundle.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Khối {c.grade}{c.campusType === 'satellite' ? ` · ${c.campusName || 'Điểm lẻ'}` : ''})
                </option>
              ))}
            </select>
          )}
          {perspective === 'teacher' && (
            <select
              value={selectedTeacherId}
              onChange={(e) => setSelectedTeacherId(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {bundle.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} – {t.fullName} ({t.position})
                </option>
              ))}
            </select>
          )}
          {perspective === 'gvbm_teachers' && (
            <>
              <select
                value={selectedGvbmTeacherId}
                onChange={(e) => setSelectedGvbmTeacherId(Number(e.target.value))}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
              >
                {gvbmTeachers.length === 0 && <option value={0}>(Chưa có GVBM)</option>}
                {gvbmTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} – {t.fullName} ({t.position})
                  </option>
                ))}
              </select>
              {gvbmTeachers.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleExportCurrentXlsx('gvbm_one')}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Excel GVBM này
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportCurrentPdf('gvbm_one')}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    PDF GVBM này
                  </button>
                </>
              )}
            </>
          )}
          {perspective === 'grade' && (
            <select
              value={selectedGrade}
              onChange={(e) => setSelectedGrade(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {[1, 2, 3, 4, 5].map((g) => (
                <option key={g} value={g}>
                  Khối {g}
                </option>
              ))}
            </select>
          )}
          {perspective === 'room' && (
            <select
              value={selectedRoomId}
              onChange={(e) => setSelectedRoomId(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {bundle.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} – {r.name}
                </option>
              ))}
            </select>
          )}
          {perspective === 'subject' && (
            <select
              value={selectedSubjectId}
              onChange={(e) => setSelectedSubjectId(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium"
            >
              {bundle.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Satellite campus schedule rule banner (also visible when printing!) */}
      {activeClass && activeSatelliteRule && (
        <div className="rounded-md border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 leading-relaxed">
          <div className="font-bold text-amber-900">
            Quy định di chuyển điểm trường – {activeClass.name} ({activeClass.campusName || 'Điểm lẻ'})
          </div>
          <div className="mt-1">
            {activeSatelliteRule.weekParity === 'even'
              ? 'Các tuần chẵn (2, 4, 6...): '
              : activeSatelliteRule.weekParity === 'odd'
              ? 'Các tuần lẻ (1, 3, 5...): '
              : 'Hàng tuần: '}
            <strong>
              {activeSatelliteRule.visitDay === 0
                ? 'Linh hoạt từ Sáng Thứ 2 đến Sáng Thứ 6'
                : `${activeSatelliteRule.visitSession === 'morning' ? 'Sáng' : 'Chiều'} Thứ ${activeSatelliteRule.visitDay}`}
            </strong>{' '}
            học sinh đến <strong>Điểm chính</strong> học bắt buộc{' '}
            <strong>
              {activeSatelliteRule.allowDoubleConsecutive
                ? `${activeSatelliteRule.consecutivePeriods} tiết ${
                    subjectByCode.get(activeSatelliteRule.primarySubjectCode.toUpperCase())?.name ||
                    activeSatelliteRule.primarySubjectCode
                  } liên tục (Tiết 1–${activeSatelliteRule.consecutivePeriods})`
                : subjectByCode.get(activeSatelliteRule.primarySubjectCode.toUpperCase())?.name ||
                  activeSatelliteRule.primarySubjectCode}
            </strong>
            {activeSatelliteRule.visitDay >= 2 &&
              activeSatelliteRule.companionSubjectCodes.length > 0 && (
                <>
                  , rồi mới học tiếp{' '}
                  <strong>
                    {activeSatelliteRule.companionSubjectCodes
                      .map((c) => subjectByCode.get(c.toUpperCase())?.name || c)
                      .join(', ')}
                  </strong>{' '}
                  (Tiết 3+) cho đến hết buổi
                </>
              )}
            {activeSatelliteRule.visitDay >= 2
              ? `; buổi ${
                  activeSatelliteRule.visitSession === 'morning' ? 'Chiều' : 'Sáng'
                } trở về ${activeClass.campusName || 'điểm lẻ'} học bình thường.`
              : `; buổi còn lại trở về ${activeClass.campusName || 'điểm lẻ'} học bình thường.`}
            {activeSatelliteRule.weekParity === 'even'
              ? ' Các tuần lẻ (1, 3, 5...) được nghỉ môn này tại điểm chính.'
              : activeSatelliteRule.weekParity === 'odd'
              ? ' Các tuần chẵn (2, 4, 6...) được nghỉ môn này tại điểm chính.'
              : ''}
            {activeSatelliteRule.allowFridayAfternoonFallback !== false && (
              <>
                {' '}
                Riêng Chiều Thứ 6 nếu học Tin học thì chỉ học{' '}
                <strong>2 tiết liên tục (Tiết 1–2, tuần chẵn) rồi về</strong>, không học môn khác.
              </>
            )}
          </div>
          {activeClassHasFridayFallback && (
            <div className="mt-1.5 font-semibold text-amber-900">
              Đang áp dụng lịch dự phòng đặc biệt: Lớp {activeClass.name} học 2 tiết{' '}
              {subjectByCode.get(activeSatelliteRule.primarySubjectCode.toUpperCase())?.name ||
                activeSatelliteRule.primarySubjectCode}{' '}
              tại Điểm chính vào Chiều Thứ 6 các tuần chẵn rồi về (Tiết 3 nghỉ, tuần lẻ nghỉ).
            </div>
          )}
        </div>
      )}

      {/* Teacher personal constraints & daily load cap banner */}
      {activeTeacher && (
        <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
          <span className="font-semibold text-[#1E3A5F]">
            Giới hạn & Ràng buộc của {activeTeacher.fullName}:{' '}
          </span>
          {[
            `Tối đa ${activeTeacherMaxDay} tiết/ngày (4 tiết sáng + 3 tiết chiều)`,
            activeTeacher.teacherConstraints?.blockedDays?.length
              ? `Trống cả ngày ${activeTeacher.teacherConstraints.blockedDays
                  .map((d) => `Thứ ${d}`)
                  .join(', ')}`
              : null,
            activeTeacher.teacherConstraints?.blockedSessions?.length
              ? `Trống buổi ${activeTeacher.teacherConstraints.blockedSessions
                  .map((sk) => {
                    const [d, s] = sk.split('-');
                    return `${s === 'morning' ? 'Sáng' : 'Chiều'} T${d}`;
                  })
                  .join(', ')}`
              : null,
            activeTeacher.teacherConstraints?.compactDays
              ? 'Dồn tiết vào các ngày dạy còn lại'
              : null,
            activeTeacher.teacherConstraints?.maxTeachingDays !== null &&
            activeTeacher.teacherConstraints?.maxTeachingDays !== undefined
              ? `Tối đa ${activeTeacher.teacherConstraints.maxTeachingDays} ngày/tuần`
              : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}

      {/* Interactive editing guide & live conflict banner */}
      {perspective === 'class' && canModifyThisRun && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
          <span>
            {selectedEntryId
              ? 'Đang chọn 1 tiết học: Nhấn vào ô đích bất kỳ để hoán đổi/di chuyển (hệ thống tự kiểm tra HC01–HC18), hoặc nhấn lại ô đang chọn để hủy.'
              : 'Chỉnh sửa thủ công: Kéo thả hoặc nhấn vào 1 tiết học bất kỳ trên lưới lớp rồi nhấn ô đích để hoán đổi tiết.'}
          </span>
          {selectedEntryId && (
            <button
              type="button"
              onClick={() => setSelectedEntryId(null)}
              className="font-medium text-[#1E3A5F] hover:underline"
            >
              Bỏ chọn
            </button>
          )}
        </div>
      )}

      {conflictErrors.length > 0 && (
        <div className="no-print rounded-md border border-red-200 bg-red-50 p-4 text-xs text-red-800">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4" />
            Phát hiện xung đột ràng buộc cứng – Thay đổi bị chặn
          </div>
          <ul className="mt-1.5 list-disc pl-5 space-y-0.5">
            {conflictErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          Đang tải dữ liệu thời khóa biểu...
        </div>
      ) : perspective === 'non_homeroom_teachers' ? (
        /* COMBINED MASTER TABLE FOR ALL TEACHERS EXCLUDING HOMEROOM TEACHERS (TRỪ GVCN) */
        <div className="print-surface overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <div className="no-print border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
            Bảng thời khóa biểu chung dành cho toàn thể giáo viên không làm công tác chủ nhiệm ({nonHomeroomTeachers.length} giáo viên: GVBM, Kiêm nhiệm, TPT Đội, BGH giảng dạy).
          </div>
          {nonHomeroomTeachers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Chưa có giáo viên không chủ nhiệm nào trong danh sách năm học này.
            </div>
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-3 py-2.5 text-left">
                    Thứ / Buổi / Tiết
                  </th>
                  {nonHomeroomTeachers.map((t) => (
                    <th
                      key={t.id}
                      className="min-w-[130px] border-r border-slate-200 px-2 py-2 text-center font-semibold"
                    >
                      <div className="text-slate-900">{t.fullName}</div>
                      <div className="mt-0.5 text-[10px] font-normal text-slate-500">
                        {t.position}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {[2, 3, 4, 5, 6].map((day) =>
                  periodRows.map((row) => {
                    const sl = findSlot(day, row.session, row.p);
                    if (!sl) return null;
                    const rowHasAnyEntry = entries.some(
                      (en) =>
                        en.timeSlotId === sl.id &&
                        nonHomeroomTeachers.some((t) => t.id === en.teacherId)
                    );
                    if (!sl.isActive && !rowHasAnyEntry) return null;
                    return (
                      <tr
                        key={sl.id}
                        className={!sl.isActive ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50/70'}
                      >
                        <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 whitespace-nowrap">
                          <div>
                            Thứ {day} · {row.session === 'morning' ? 'Sáng' : 'Chiều'} T{row.p}
                          </div>
                          {!sl.isActive && (
                            <div className="text-[10px] font-semibold text-amber-800">
                              Dự phòng điểm lẻ
                            </div>
                          )}
                        </td>
                        {nonHomeroomTeachers.map((t) => {
                          const e = entries.find(
                            (en) => en.teacherId === t.id && en.timeSlotId === sl.id
                          );
                          if (!e) {
                            return (
                              <td
                                key={t.id}
                                className="border-r border-slate-100 px-2 py-2 text-center text-slate-300"
                              >
                                —
                              </td>
                            );
                          }
                          const subj = subjectMap.get(e.subjectId);
                          const cls = classMap.get(e.classId);
                          const rm = e.roomId ? roomMap.get(e.roomId) : null;
                          const isHrFallback = isHomeroomFallbackEntry(e);
                          const satInfo = getSatelliteParityBadge(e, sl);
                          return (
                            <td
                              key={t.id}
                              className={`print-cell border-r border-slate-200 px-2 py-1.5 text-center ${
                                satInfo.isPrimaryParity ? 'ring-1 ring-inset ring-sky-500/70' : ''
                              }`}
                              style={{
                                backgroundColor: satInfo.isPrimaryParity
                                  ? '#BAE6FD'
                                  : `${subj?.colorHex || '#F8FAFC'}99`,
                              }}
                            >
                              <div className="font-semibold text-slate-900">
                                {cls?.code} · {subj?.name}
                              </div>
                              {rm && (
                                <div className="text-[10px] text-slate-600">
                                  {rm.code}
                                  {isHrFallback ? ' (P.GVCN)' : ''}
                                </div>
                              )}
                              {satInfo.isPrimaryParity && (
                                <div className="mt-0.5 text-[10px] font-semibold text-sky-900">
                                  [{satInfo.shortNote}]
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      ) : perspective === 'school' || perspective === 'grade' ? (
        /* MASTER WHOLE-SCHOOL / GRADE MATRIX */
        <div className="print-surface overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <th className="sticky left-0 z-10 border-r border-slate-200 bg-slate-50 px-3 py-2.5 text-left">
                  Thứ / Buổi / Tiết
                </th>
                {matrixClasses.map((c) => (
                  <th key={c.id} className="min-w-[110px] border-r border-slate-200 px-2 py-2.5 text-center font-semibold">
                    {c.code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {[2, 3, 4, 5, 6].map((day) =>
                periodRows.map((row) => {
                  const sl = findSlot(day, row.session, row.p);
                  if (!sl) return null;
                  const rowHasAnyEntry = entries.some((en) => en.timeSlotId === sl.id);
                  if (!sl.isActive && !rowHasAnyEntry) return null;
                  return (
                    <tr
                      key={sl.id}
                      className={!sl.isActive ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'hover:bg-slate-50/70'}
                    >
                      <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 whitespace-nowrap">
                        <div>
                          Thứ {day} · {row.session === 'morning' ? 'Sáng' : 'Chiều'} T{row.p}
                        </div>
                        {!sl.isActive && (
                          <div className="text-[10px] font-semibold text-amber-800">
                            Dự phòng điểm lẻ (tuần chẵn)
                          </div>
                        )}
                      </td>
                      {matrixClasses.map((c) => {
                        const e = entries.find(
                          (en) => en.classId === c.id && en.timeSlotId === sl.id
                        );
                        if (!e) {
                          return (
                            <td
                              key={c.id}
                              className="border-r border-slate-100 px-2 py-2 text-center text-slate-300"
                            >
                              —
                            </td>
                          );
                        }
                        const subj = subjectMap.get(e.subjectId);
                        const t = teacherMap.get(e.teacherId);
                        const satInfo = getSatelliteParityBadge(e, sl);
                        return (
                          <td
                            key={c.id}
                            title={t ? `${subj?.name || ''} – ${t.fullName}` : subj?.name}
                            className={`print-cell border-r border-slate-200 px-2 py-1.5 text-center ${
                              satInfo.isPrimaryParity ? 'ring-1 ring-inset ring-sky-500/70' : ''
                            }`}
                            style={{
                              backgroundColor: satInfo.isPrimaryParity
                                ? '#BAE6FD'
                                : `${subj?.colorHex || '#F8FAFC'}99`,
                            }}
                          >
                            <div className="font-semibold text-slate-900">{subj?.name}</div>
                            <div className="text-[11px] font-medium text-slate-700">
                              {formatShortTeacherName(t?.fullName)}
                            </div>
                            {satInfo.isPrimaryParity && (
                              <div className="mt-0.5 text-[10px] font-semibold text-sky-900">
                                [{satInfo.shortNote}]
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* 5-DAY WEEKLY GRID (CLASS, TEACHER, ROOM, SUBJECT) */
        <div className="print-surface overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                <th className="w-28 border-r border-slate-200 px-3 py-3 text-left">Buổi / Tiết</th>
                {[2, 3, 4, 5, 6].map((day) => {
                  const st = activeTeacher ? teacherDayStats.get(day) : null;
                  const overDay = Boolean(st && st.total > activeTeacherMaxDay);
                  return (
                    <th key={day} className="w-[17%] border-r border-slate-200 px-3 py-3 text-center">
                      <div>Thứ {day}</div>
                      {st && (
                        <div
                          className={`mt-0.5 font-mono-num text-[10px] font-medium ${
                            overDay ? 'text-red-700' : 'text-slate-500'
                          }`}
                        >
                          S:{st.morning}/4 · C:{st.afternoon}/3 ({st.total}/{activeTeacherMaxDay}t)
                        </div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {periodRows.map((row) => {
                const sampleSl = findSlot(2, row.session, row.p);
                return (
                  <tr
                    key={`${row.session}-${row.p}`}
                    className={row.session === 'afternoon' && row.p === 1 ? 'border-t-2 border-slate-300' : ''}
                  >
                    <td className="border-r border-slate-200 bg-slate-50/70 px-3 py-3">
                      <div className="text-xs font-semibold text-slate-900">
                        {row.session === 'morning' ? 'Sáng' : 'Chiều'} · Tiết {row.p}
                      </div>
                      {sampleSl && (
                        <div className="font-mono-num text-[11px] text-slate-500">
                          {sampleSl.startTime}–{sampleSl.endTime}
                        </div>
                      )}
                    </td>
                    {[2, 3, 4, 5, 6].map((day) => {
                      const sl = findSlot(day, row.session, row.p);
                      const cellEntries = sl ? getCellEntries(sl.id) : [];
                      const isSatFridayFallbackSlot = Boolean(
                        sl &&
                          day === 6 &&
                          row.session === 'afternoon' &&
                          row.p <= Math.max(2, activeSatelliteRule?.consecutivePeriods || 2) &&
                          activeSatelliteRule &&
                          activeSatelliteRule.allowFridayAfternoonFallback !== false
                      );
                      const canDrop = perspective === 'class' && canModifyThisRun && !busyMove;

                      if (!sl || (!sl.isActive && cellEntries.length === 0 && !(canDrop && isSatFridayFallbackSlot))) {
                        return (
                          <td
                            key={day}
                            className="border-r border-slate-200 bg-slate-100/70 px-3 py-3 text-center text-xs text-slate-400"
                          >
                            Nghỉ
                          </td>
                        );
                      }

                      const primary = cellEntries[0] || null;
                      const isSelected = Boolean(primary && selectedEntryId === primary.id);
                      const isInactiveFallbackCell = !sl.isActive;
                      const hasSatParityCell = cellEntries.some(
                        (en) => getSatelliteParityBadge(en, sl).isPrimaryParity
                      );
                      const isSatVisitCell = Boolean(
                        activeSatelliteRule &&
                          activeSatelliteRule.visitDay >= 2 &&
                          day === activeSatelliteRule.visitDay &&
                          row.session === activeSatelliteRule.visitSession
                      );
                      const isTeacherBlockedCell = Boolean(
                        activeTeacher &&
                          (activeTeacher.teacherConstraints?.blockedDays.includes(day) ||
                            activeTeacher.teacherConstraints?.blockedSessions.includes(
                              `${day}-${row.session}`
                            ))
                      );

                      return (
                        <td
                          key={day}
                          onDragOver={(ev) => {
                            if (canDrop) ev.preventDefault();
                          }}
                          onDrop={(ev) => {
                            if (!canDrop) return;
                            ev.preventDefault();
                            const draggedId = Number(ev.dataTransfer.getData('text/plain'));
                            if (draggedId) executeMove(draggedId, sl.id);
                          }}
                          onClick={() => {
                            if (!canDrop) return;
                            if (selectedEntryId) {
                              if (primary && primary.id === selectedEntryId) {
                                setSelectedEntryId(null);
                              } else {
                                executeMove(selectedEntryId, sl.id);
                              }
                            } else if (primary && primary.lockLevel !== 'hard') {
                              setSelectedEntryId(primary.id);
                              setConflictErrors([]);
                            }
                          }}
                          className={`print-cell border-r border-slate-200 p-2 align-top transition-colors ${
                            canDrop ? 'cursor-pointer' : ''
                          } ${isSelected ? 'ring-2 ring-inset ring-[#1E3A5F]' : ''} ${
                            hasSatParityCell
                              ? 'ring-1 ring-inset ring-sky-500/75'
                              : isSatVisitCell || (isInactiveFallbackCell && cellEntries.length > 0)
                              ? 'ring-1 ring-inset ring-amber-400/90'
                              : ''
                          } ${
                            !primary && isInactiveFallbackCell
                              ? 'bg-amber-50/40'
                              : !primary && isTeacherBlockedCell
                              ? 'bg-red-50/40'
                              : ''
                          }`}
                          style={
                            primary
                              ? {
                                  backgroundColor: hasSatParityCell
                                    ? '#BAE6FD'
                                    : `${subjectMap.get(primary.subjectId)?.colorHex || '#F8FAFC'}B0`,
                                }
                              : undefined
                          }
                        >
                          {cellEntries.length === 0 ? (
                            <div className="flex h-14 flex-col items-center justify-center text-center text-xs text-slate-300">
                              {isInactiveFallbackCell ? (
                                <span className="text-[10px] font-medium text-amber-700/80">
                                  {selectedEntryId && canDrop
                                    ? 'Dự phòng C6 tuần chẵn'
                                    : 'Nghỉ (Dự phòng C6)'}
                                </span>
                              ) : isTeacherBlockedCell ? (
                                <span className="text-[11px] font-medium text-red-400">
                                  Nghỉ đăng ký
                                </span>
                              ) : selectedEntryId && canDrop ? (
                                'Đặt vào đây'
                              ) : (
                                '—'
                              )}
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              {cellEntries.map((entry) => {
                                const subj = subjectMap.get(entry.subjectId);
                                const t = teacherMap.get(entry.teacherId);
                                const cls = classMap.get(entry.classId);
                                const rm = entry.roomId ? roomMap.get(entry.roomId) : null;
                                const isHrFallback = isHomeroomFallbackEntry(entry);
                                const roomPeers = getSameSlotSpecialistPeers(entry);
                                const showRoomSwapBtn =
                                  canNegotiateRoom(entry) &&
                                  Boolean(
                                    isHrFallback ||
                                      roomPeers.length > 0 ||
                                      subj?.allowHomeroomFallback
                                  );
                                return (
                                  <div
                                    key={entry.id}
                                    draggable={canDrop && entry.lockLevel !== 'hard'}
                                    onDragStart={(ev) => {
                                      ev.dataTransfer.setData('text/plain', String(entry.id));
                                      setSelectedEntryId(entry.id);
                                    }}
                                    className="relative"
                                  >
                                    <div className="flex items-start justify-between gap-1">
                                      <span className="text-xs font-bold text-slate-900 leading-snug">
                                        {perspective === 'class'
                                          ? subj?.name
                                          : `${cls?.code} · ${subj?.name}`}
                                      </span>
                                      <div className="no-print flex items-center gap-0.5 shrink-0">
                                        {showRoomSwapBtn && (
                                          <button
                                            type="button"
                                            onClick={(ev) => {
                                              ev.stopPropagation();
                                              setRoomSwapEntry(entry);
                                            }}
                                            title="Thỏa thuận đổi phòng chức năng / phòng của GVCN"
                                            className={`rounded p-0.5 hover:bg-white/80 ${
                                              isHrFallback || roomPeers.length > 0
                                                ? 'text-amber-800'
                                                : 'text-slate-500 opacity-60 hover:opacity-100'
                                            }`}
                                          >
                                            <ArrowLeftRight className="h-3 w-3" />
                                          </button>
                                        )}
                                        {canModifyThisRun && perspective === 'class' && (
                                          <button
                                            type="button"
                                            onClick={(ev) => {
                                              ev.stopPropagation();
                                              handleToggleLock(entry);
                                            }}
                                            title={
                                              entry.lockLevel === 'hard'
                                                ? 'Đang khóa cứng – Nhấn để mở khóa'
                                                : 'Khóa cứng tiết này'
                                            }
                                            className="rounded p-0.5 text-slate-500 hover:bg-white/70 hover:text-slate-900"
                                          >
                                            {entry.lockLevel === 'hard' ? (
                                              <Lock className="h-3 w-3 text-red-700" />
                                            ) : (
                                              <Unlock className="h-3 w-3 opacity-40 hover:opacity-100" />
                                            )}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                    <div className="mt-0.5 text-[11px] text-slate-700 truncate">
                                      {isTeacherGridView
                                        ? `Lớp ${cls?.code}${rm ? ` · ${rm.code}` : ''}`
                                        : `${t?.fullName || ''}`}
                                    </div>
                                    {!isTeacherGridView && rm && (
                                      <div className="font-mono-num text-[10px] text-slate-500">
                                        {t?.code} · {rm.code}
                                      </div>
                                    )}
                                    {isHrFallback && (
                                      <div className="mt-0.5 text-[10px] font-semibold text-amber-800">
                                        Dạy tại phòng GVCN
                                        {roomPeers.length > 0 ? ' · Có thể đổi phòng' : ''}
                                      </div>
                                    )}
                                    {!isHrFallback && roomPeers.some((p) => isHomeroomFallbackEntry(p)) && (
                                      <div className="mt-0.5 text-[10px] font-medium text-[#1E3A5F]">
                                        Phòng chức năng · Có thể đổi phòng
                                      </div>
                                    )}
                                    {(() => {
                                      const satInfo = getSatelliteParityBadge(entry, sl);
                                      if (satInfo.isPrimaryParity) {
                                        return (
                                          <div className="mt-0.5 text-[10px] font-semibold text-sky-900">
                                            {satInfo.note}
                                          </div>
                                        );
                                      }
                                      if (isInactiveFallbackCell) {
                                        return (
                                          <div className="mt-0.5 text-[10px] font-semibold text-amber-800">
                                            Chiều T6 · Tuần chẵn học 2t rồi về (Tuần lẻ nghỉ)
                                          </div>
                                        );
                                      }
                                      if (isSatVisitCell && activeSatelliteRule) {
                                        return (
                                          <div className="mt-0.5 text-[10px] font-semibold text-amber-800">
                                            Điểm chính ·{' '}
                                            {activeSatelliteRule.allowDoubleConsecutive
                                              ? 'Học sau 2 tiết Tin (Tiết 3)'
                                              : activeSatelliteRule.weekParity === 'even'
                                              ? 'Tuần chẵn học (Tuần lẻ nghỉ)'
                                              : activeSatelliteRule.weekParity === 'odd'
                                              ? 'Tuần lẻ học (Tuần chẵn nghỉ)'
                                              : 'Mọi tuần'}
                                          </div>
                                        );
                                      }
                                      return null;
                                    })()}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Room Negotiation Modal: Functional Room <-> Homeroom (Phòng của GVCN) */}
      {roomSwapEntry && (() => {
        const entrySubj = subjectMap.get(roomSwapEntry.subjectId);
        const entryCls = classMap.get(roomSwapEntry.classId);
        const entryTeacher = teacherMap.get(roomSwapEntry.teacherId);
        const entryRoom = roomSwapEntry.roomId ? roomMap.get(roomSwapEntry.roomId) : null;
        const entrySlot = slotMap.get(roomSwapEntry.timeSlotId);
        const entryIsHr = isHomeroomFallbackEntry(roomSwapEntry);
        const peers = getSameSlotSpecialistPeers(roomSwapEntry);

        const occupiedRoomIds = new Set(
          entries
            .filter((e) => e.timeSlotId === roomSwapEntry.timeSlotId && e.id !== roomSwapEntry.id && e.roomId)
            .map((e) => e.roomId!)
        );
        const freeFunctionalRooms = entrySubj
          ? bundle.rooms.filter(
              (r) =>
                r.status === 'active' &&
                r.roomType === entrySubj.requiredRoomType &&
                r.id !== roomSwapEntry.roomId &&
                !occupiedRoomIds.has(r.id)
            )
          : [];
        const ownHomeroom =
          entryCls?.homeroomRoomId ? roomMap.get(entryCls.homeroomRoomId) || null : null;
        const canSwitchToOwnHomeroom = Boolean(
          ownHomeroom &&
            !entryIsHr &&
            entrySubj?.allowHomeroomFallback !== false &&
            !occupiedRoomIds.has(ownHomeroom.id)
        );

        return (
          <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
            <div className="w-full max-w-xl rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Thỏa thuận đổi phòng chức năng / Phòng của GVCN
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {entrySlot?.label || `Khung giờ #${roomSwapEntry.timeSlotId}`} · Môn{' '}
                    <strong>{entrySubj?.name}</strong> (
                    {entrySubj ? ROOM_TYPE_LABELS[entrySubj.requiredRoomType] : ''})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRoomSwapEntry(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                <div className="font-semibold text-slate-900">
                  Tiết đang chọn: {entryTeacher?.fullName} ({entryTeacher?.code}) · Lớp{' '}
                  {entryCls?.name}
                </div>
                <div className="mt-1 text-slate-700">
                  Phòng hiện tại:{' '}
                  <strong className={entryIsHr ? 'text-amber-800' : 'text-[#1E3A5F]'}>
                    {entryRoom
                      ? `${entryRoom.name} (${entryRoom.code})`
                      : 'Chưa gán phòng'}
                    {entryIsHr ? ' – Phòng của GVCN' : ' – Phòng chức năng'}
                  </strong>
                </div>
              </div>

              {peers.length > 0 && (
                <div className="mt-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Giáo viên đang dạy cùng phân môn vào tiết này (chọn để thỏa thuận đổi phòng):
                  </div>
                  {peers.map((peer) => {
                    const pTeacher = teacherMap.get(peer.teacherId);
                    const pCls = classMap.get(peer.classId);
                    const pRoom = peer.roomId ? roomMap.get(peer.roomId) : null;
                    const pIsHr = isHomeroomFallbackEntry(peer);
                    const canSwapWithPeer = !(entryIsHr && pIsHr);
                    return (
                      <div
                        key={peer.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">
                            {pTeacher?.fullName} ({pTeacher?.code}) · Lớp {pCls?.name}
                          </div>
                          <div className="mt-0.5 text-slate-600">
                            Hiện đang dạy tại:{' '}
                            <strong className={pIsHr ? 'text-amber-800' : 'text-[#1E3A5F]'}>
                              {pRoom ? `${pRoom.name} (${pRoom.code})` : 'Chưa gán'}
                              {pIsHr ? ' – Phòng của GVCN' : ' – Phòng chức năng'}
                            </strong>
                          </div>
                          {canSwapWithPeer && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              Sau khi đổi:{' '}
                              {entryIsHr
                                ? `${entryTeacher?.fullName} → ${pRoom?.name}; ${pTeacher?.fullName} → phòng GVCN lớp ${pCls?.code}`
                                : pIsHr
                                ? `${pTeacher?.fullName} → ${entryRoom?.name}; ${entryTeacher?.fullName} → phòng GVCN lớp ${entryCls?.code}`
                                : `Hai giáo viên hoán đổi trực tiếp ${entryRoom?.code} ↔ ${pRoom?.code}`}
                            </div>
                          )}
                        </div>
                        {canSwapWithPeer && (
                          <button
                            type="button"
                            disabled={busyRoomSwap}
                            onClick={() =>
                              executeRoomSwap({
                                entryId: roomSwapEntry.id,
                                peerEntryId: peer.id,
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                            Đổi phòng
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {(freeFunctionalRooms.length > 0 || canSwitchToOwnHomeroom) && (
                <div className="mt-4 space-y-2 border-t border-slate-200 pt-3">
                  <div className="text-xs font-semibold text-slate-800">
                    Hoặc chuyển trực tiếp sang phòng đang trống cùng tiết:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {freeFunctionalRooms.map((fr) => (
                      <button
                        key={fr.id}
                        type="button"
                        disabled={busyRoomSwap}
                        onClick={() =>
                          executeRoomSwap({
                            entryId: roomSwapEntry.id,
                            targetRoomId: fr.id,
                          })
                        }
                        className="rounded-md border border-[#1E3A5F]/30 bg-slate-50 px-3 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-slate-100 disabled:opacity-50"
                      >
                        Chuyển sang {fr.name} ({fr.code})
                      </button>
                    ))}
                    {canSwitchToOwnHomeroom && ownHomeroom && (
                      <button
                        type="button"
                        disabled={busyRoomSwap}
                        onClick={() =>
                          executeRoomSwap({
                            entryId: roomSwapEntry.id,
                            targetRoomId: ownHomeroom.id,
                          })
                        }
                        className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                      >
                        Chuyển về phòng của GVCN ({ownHomeroom.code})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {peers.length === 0 && freeFunctionalRooms.length === 0 && !canSwitchToOwnHomeroom && (
                <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
                  Không có giáo viên nào khác dạy cùng phân môn vào tiết này và cũng không có phòng
                  trống khác để chuyển.
                </div>
              )}

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setRoomSwapEntry(null)}
                  className="rounded-md border border-slate-300 px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
