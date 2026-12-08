import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import {
  ASSIGNMENT_TYPE_LABELS,
  AppUser,
  canApprove,
  canEditData,
  ClassItem,
  DEFAULT_TEACHER_CONSTRAINTS,
  Room,
  ROOM_TYPE_LABELS,
  SatelliteCampusRule,
  Subject,
  SUBJECT_TYPE_LABELS,
  Teacher,
  TeacherConstraintRule,
  TeacherDutyReduction,
  TeacherOtherDuty,
  TeachingAssignment,
  YearBundle,
} from '../../types/tkb';
import {
  calculateTeacherQuotaBreakdown,
  isSpecialLeadershipRole,
  PRIMARY_STANDARD_QUOTA,
} from '../../lib/quotaRules';
import {
  buildHomeroomTeacherIdSet,
  isSubjectTeacherGVBM,
} from '../../lib/teacherFormat';
import { apiDownloadFile, apiRequest } from '../../lib/api';
import { ConfirmDialog } from '../ConfirmDialog';
import { TeacherExcelImportModal } from '../TeacherExcelImportModal';
import { ClassExcelImportModal } from '../ClassExcelImportModal';

interface BaseViewProps {
  bundle: YearBundle;
  user: AppUser;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const ROLE_OPTIONS = [
  'GVCN',
  'GVBM',
  'Kiêm nhiệm',
  'Tổng phụ trách',
  'Tổ trưởng',
  'Tổ phó',
  'Hiệu phó',
  'Hiệu trưởng',
  'BGH',
];

// =========================================================================
// SCREEN 3: QUẢN LÝ GIÁO VIÊN
// =========================================================================
export const TeachersView: React.FC<BaseViewProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const canManageDutyReductions = canApprove(user.role) && bundle.schoolYear.status !== 'locked';
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Teacher | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoCalcQuota, setAutoCalcQuota] = useState(true);
  const [newDutyTitle, setNewDutyTitle] = useState('');
  const [newDutyPeriods, setNewDutyPeriods] = useState(2);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    code: '',
    fullName: '',
    department: 'Tổ Khối 1',
    position: 'Giáo viên',
    roles: ['GVCN'] as string[],
    capableSubjects: [] as string[],
    baseQuotaPeriods: PRIMARY_STANDARD_QUOTA,
    quotaPeriods: 20,
    dutyReductions: [] as TeacherDutyReduction[],
    maxConsecutive: 4,
    unavailableSlotKeys: [] as string[],
    teacherConstraints: { ...DEFAULT_TEACHER_CONSTRAINTS } as TeacherConstraintRule,
    preferences: '',
    status: 'active' as 'active' | 'inactive',
  });

  const assignedPeriodsMap = useMemo(() => {
    const map = new Map<number, number>();
    bundle.assignments.forEach((a) => {
      map.set(a.teacherId, (map.get(a.teacherId) || 0) + a.periodsPerWeek);
    });
    return map;
  }, [bundle.assignments]);

  const homeroomClassMap = useMemo(() => {
    const map = new Map<number, string>();
    bundle.classes.forEach((c) => {
      if (c.homeroomTeacherId) map.set(c.homeroomTeacherId, c.code);
    });
    return map;
  }, [bundle.classes]);

  const departments = useMemo(
    () => Array.from(new Set(bundle.teachers.map((t) => t.department))).sort(),
    [bundle.teachers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bundle.teachers.filter((t) => {
      if (deptFilter !== 'all' && t.department !== deptFilter) return false;
      if (!q) return true;
      return (
        t.code.toLowerCase().includes(q) ||
        t.fullName.toLowerCase().includes(q) ||
        t.position.toLowerCase().includes(q) ||
        t.roles.join(' ').toLowerCase().includes(q)
      );
    });
  }, [bundle.teachers, search, deptFilter]);

  useEffect(() => {
    const validIds = new Set(bundle.teachers.map((t) => t.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [bundle.teachers, bundle.schoolYear.id]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedTeachers = useMemo(
    () => bundle.teachers.filter((t) => selectedIdSet.has(t.id)),
    [bundle.teachers, selectedIdSet]
  );
  const filteredSelectedCount = useMemo(
    () => filtered.filter((t) => selectedIdSet.has(t.id)).length,
    [filtered, selectedIdSet]
  );
  const allFilteredSelected = filtered.length > 0 && filteredSelectedCount === filtered.length;
  const someFilteredSelected = filteredSelectedCount > 0 && !allFilteredSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllFiltered = () => {
    const filteredIds = filtered.map((t) => t.id);
    if (allFilteredSelected) {
      const removeSet = new Set(filteredIds);
      setSelectedIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const openNew = () => {
    setEditing(null);
    setAutoCalcQuota(true);
    setNewDutyTitle('');
    setNewDutyPeriods(2);
    setForm({
      code: `GV${String(bundle.teachers.length + 1).padStart(2, '0')}`,
      fullName: '',
      department: 'Tổ Chuyên biệt',
      position: 'Giáo viên',
      roles: ['GVBM'],
      capableSubjects: [],
      baseQuotaPeriods: PRIMARY_STANDARD_QUOTA,
      quotaPeriods: PRIMARY_STANDARD_QUOTA,
      dutyReductions: [],
      maxConsecutive: 4,
      unavailableSlotKeys: [],
      teacherConstraints: {
        blockedDays: [],
        blockedSessions: [],
        compactDays: false,
        maxTeachingDays: null,
        maxPeriodsPerDay: null,
      },
      preferences: '',
      status: 'active',
    });
    setShowModal(true);
  };

  const openEdit = (t: Teacher) => {
    setEditing(t);
    const tc = t.teacherConstraints;
    const baseQuota =
      typeof t.baseQuotaPeriods === 'number' ? t.baseQuotaPeriods : PRIMARY_STANDARD_QUOTA;
    const dutyReductions = Array.isArray(t.dutyReductions) ? t.dutyReductions.map((d) => ({ ...d })) : [];
    const breakdown = calculateTeacherQuotaBreakdown({
      roles: t.roles,
      position: t.position,
      baseQuotaPeriods: baseQuota,
      dutyReductions,
    });
    const isSpecial = isSpecialLeadershipRole(t.roles, t.position);
    setAutoCalcQuota(!isSpecial && t.quotaPeriods === breakdown.effectiveQuota);
    setNewDutyTitle('');
    setNewDutyPeriods(2);
    setForm({
      code: t.code,
      fullName: t.fullName,
      department: t.department,
      position: t.position,
      roles: [...t.roles],
      capableSubjects: [...t.capableSubjects],
      baseQuotaPeriods: baseQuota,
      quotaPeriods: t.quotaPeriods,
      dutyReductions,
      maxConsecutive: t.maxConsecutive,
      unavailableSlotKeys: [...(t.unavailableSlotKeys || [])],
      teacherConstraints: {
        blockedDays: [...(tc?.blockedDays || [])],
        blockedSessions: [...(tc?.blockedSessions || [])],
        compactDays: Boolean(tc?.compactDays),
        maxTeachingDays: tc?.maxTeachingDays ?? null,
        maxPeriodsPerDay: tc?.maxPeriodsPerDay ?? null,
      },
      preferences: t.preferences || '',
      status: t.status,
    });
    setShowModal(true);
  };

  const toggleArr = (arr: string[], val: string) =>
    arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];

  const formQuotaBreakdown = useMemo(
    () =>
      calculateTeacherQuotaBreakdown({
        roles: form.roles,
        position: form.position,
        baseQuotaPeriods: form.baseQuotaPeriods,
        dutyReductions: form.dutyReductions,
      }),
    [form.roles, form.position, form.baseQuotaPeriods, form.dutyReductions]
  );

  const updateFormWithQuota = (
    updater: (prev: typeof form) => typeof form,
    forceAutoCalc?: boolean
  ) => {
    setForm((prev) => {
      const next = updater(prev);
      const shouldAuto = forceAutoCalc !== undefined ? forceAutoCalc : autoCalcQuota;
      if (shouldAuto) {
        const b = calculateTeacherQuotaBreakdown({
          roles: next.roles,
          position: next.position,
          baseQuotaPeriods: next.baseQuotaPeriods,
          dutyReductions: next.dutyReductions,
        });
        return { ...next, quotaPeriods: b.effectiveQuota };
      }
      return next;
    });
  };

  const handleAddDutyReduction = () => {
    if (!canManageDutyReductions) return;
    const title = newDutyTitle.trim();
    const periods = Math.round(Number(newDutyPeriods));
    if (title.length < 2) {
      onNotify('Vui lòng nhập tên nhiệm vụ kiêm nhiệm (tối thiểu 2 ký tự).', 'error');
      return;
    }
    if (!Number.isFinite(periods) || periods < 1 || periods > 24) {
      onNotify('Số tiết giảm phải nằm trong khoảng từ 1 đến 24 tiết/tuần.', 'error');
      return;
    }
    updateFormWithQuota((prev) => ({
      ...prev,
      dutyReductions: [...prev.dutyReductions, { title: title.slice(0, 160), periodsReduced: periods }],
    }));
    setNewDutyTitle('');
    setNewDutyPeriods(2);
  };

  const handleRemoveDutyReduction = (idx: number) => {
    if (!canManageDutyReductions) return;
    updateFormWithQuota((prev) => ({
      ...prev,
      dutyReductions: prev.dutyReductions.filter((_, i) => i !== idx),
    }));
  };

  const toggleBlockedDay = (day: number) => {
    const cur = form.teacherConstraints.blockedDays;
    const nextDays = cur.includes(day)
      ? cur.filter((d) => d !== day)
      : [...cur, day].sort((a, b) => a - b);
    setForm({
      ...form,
      teacherConstraints: {
        ...form.teacherConstraints,
        blockedDays: nextDays,
      },
    });
  };

  const toggleBlockedSession = (sessKey: string) => {
    const cur = form.teacherConstraints.blockedSessions;
    const nextSessions = cur.includes(sessKey)
      ? cur.filter((s) => s !== sessKey)
      : [...cur, sessKey];
    setForm({
      ...form,
      teacherConstraints: {
        ...form.teacherConstraints,
        blockedSessions: nextSessions,
      },
    });
  };

  const summarizeTeacherConstraints = (t: Teacher): string => {
    const parts: string[] = [];
    const tc = t.teacherConstraints;
    if (tc?.blockedDays && tc.blockedDays.length > 0) {
      parts.push(`Nghỉ ${tc.blockedDays.map((d) => `T${d}`).join(', ')}`);
    }
    if (tc?.blockedSessions && tc.blockedSessions.length > 0) {
      const labels = tc.blockedSessions.map((sk) => {
        const [d, s] = sk.split('-');
        return `${s === 'morning' ? 'S' : 'C'}${d}`;
      });
      parts.push(`Trống ${labels.join(', ')}`);
    }
    if (tc?.compactDays) parts.push('Dồn tiết');
    if (tc?.maxTeachingDays) parts.push(`≤${tc.maxTeachingDays} ngày`);
    if (tc?.maxPeriodsPerDay) parts.push(`≤${tc.maxPeriodsPerDay} t/ngày`);
    if (t.unavailableSlotKeys?.length) parts.push(`${t.unavailableSlotKeys.length} tiết bận`);
    return parts.length > 0 ? parts.join(' · ') : 'Mặc định';
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing
        ? `/api/school-years/${bundle.schoolYear.id}/teachers/${editing.id}`
        : `/api/school-years/${bundle.schoolYear.id}/teachers`;
      await apiRequest(url, { method: editing ? 'PUT' : 'POST', body: form });
      await onRefresh();
      setShowModal(false);
      onNotify(editing ? 'Đã cập nhật hồ sơ giáo viên.' : 'Đã thêm giáo viên mới.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/teachers/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      await onRefresh();
      setDeleteTarget(null);
      onNotify(`Đã xóa giáo viên ${deleteTarget.code}.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedTeachers.length === 0) return;
    setSaving(true);
    try {
      const result = await apiRequest<{ deletedCount: number }>(
        `/api/school-years/${bundle.schoolYear.id}/teachers/bulk-delete`,
        {
          method: 'POST',
          body: { ids: selectedTeachers.map((t) => t.id) },
        }
      );
      setSelectedIds([]);
      setShowBulkDeleteConfirm(false);
      await onRefresh();
      onNotify(`Đã xóa ${result.deletedCount} giáo viên.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const bulkDeletePreviewCodes = useMemo(() => {
    const preview = selectedTeachers
      .slice(0, 5)
      .map((t) => t.code)
      .join(', ');
    return selectedTeachers.length > 5
      ? `${preview} và ${selectedTeachers.length - 5} giáo viên khác`
      : preview;
  }, [selectedTeachers]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Giáo viên</h1>
          <p className="mt-1 text-sm text-slate-600">
            Mỗi người có một mã giáo viên duy nhất, quản lý đa vai trò (GVCN, GVBM, kiêm nhiệm, Tổng phụ trách, BGH) và khung giờ không thể dạy.
          </p>
        </div>
        {editable && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4 text-[#1E3A5F]" />
              Nhập từ Excel
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Thêm giáo viên
            </button>
          </div>
        )}
      </div>

      {/* Quy định định mức & giảm tiết chuẩn Bộ GD&ĐT + BGH */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-4 py-2.5 text-xs text-slate-700 space-y-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold text-[#1E3A5F]">Định mức chuẩn Tiểu học (Bộ GD&ĐT):</span>
          <span>
            Tiết chuẩn: <strong className="font-mono-num text-slate-900">24 tiết/tuần</strong>
          </span>
          <span>
            GVCN: <strong className="font-mono-num text-emerald-700">-4 tiết</strong>
          </span>
          <span>
            Tổ trưởng: <strong className="font-mono-num text-emerald-700">-3 tiết</strong>
          </span>
          <span>
            Tổ phó: <strong className="font-mono-num text-emerald-700">-1 tiết</strong>
          </span>
          <span className="text-slate-600">
            · Nhiệm vụ kiêm nhiệm khác của trường: giảm tiết theo quy định của <strong className="text-slate-800">Ban giám hiệu</strong>.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-600">
          <span className="font-semibold text-[#1E3A5F]">Giới hạn giảng dạy trong ngày:</span>
          <span>
            Mỗi giáo viên dạy tối đa <strong className="font-mono-num text-slate-900">7 tiết/ngày</strong> (gồm tối đa <strong className="font-mono-num text-slate-900">4 tiết buổi sáng</strong> và <strong className="font-mono-num text-slate-900">3 tiết buổi chiều</strong>).
          </span>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[260px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã GV, họ tên, vai trò..."
            className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="all">Tất cả tổ chuyên môn ({bundle.teachers.length})</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      {editable && selectedTeachers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50/80 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-red-900">
            <span className="font-semibold">
              Đã chọn <span className="font-mono-num">{selectedTeachers.length}</span> giáo viên
            </span>
            {filtered.length > filteredSelectedCount && (
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="text-xs font-medium text-[#1E3A5F] underline underline-offset-2 hover:text-[#162d4a]"
              >
                Chọn tất cả {filtered.length} giáo viên đang hiển thị
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Bỏ chọn
            </button>
            <button
              type="button"
              onClick={() => setShowBulkDeleteConfirm(true)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xóa {selectedTeachers.length} giáo viên đã chọn
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              {editable && (
                <th className="w-10 px-3 py-3 text-center">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allFilteredSelected}
                    disabled={filtered.length === 0}
                    onChange={toggleSelectAllFiltered}
                    aria-label="Chọn tất cả giáo viên đang hiển thị"
                    className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-[#1E3A5F]"
                  />
                </th>
              )}
              <th className="px-4 py-3">Mã GV</th>
              <th className="px-4 py-3">Họ và tên</th>
              <th className="px-4 py-3">Tổ / Chức vụ</th>
              <th className="px-4 py-3">Vai trò & Chủ nhiệm</th>
              <th className="px-4 py-3">Môn năng lực</th>
              <th className="px-4 py-3 text-right">Thực dạy / Định mức</th>
              <th className="px-4 py-3">Ràng buộc riêng</th>
              {editable && <th className="px-4 py-3 text-right">Thao tác</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={editable ? 9 : 7}
                  className="px-4 py-8 text-center text-sm text-slate-500"
                >
                  Không tìm thấy giáo viên phù hợp với bộ lọc hiện tại.
                </td>
              </tr>
            ) : (
              filtered.map((t) => {
                const assigned = assignedPeriodsMap.get(t.id) || 0;
                const hrCls = homeroomClassMap.get(t.id);
                const overQuota = assigned > t.quotaPeriods;
                const isSelected = selectedIdSet.has(t.id);
                const constraintSummary = summarizeTeacherConstraints(t);
                const hasCustomRule = constraintSummary !== 'Mặc định';
                const breakdown = calculateTeacherQuotaBreakdown({
                  roles: t.roles,
                  position: t.position,
                  baseQuotaPeriods: t.baseQuotaPeriods ?? PRIMARY_STANDARD_QUOTA,
                  dutyReductions: t.dutyReductions ?? [],
                });
                const customDuties = breakdown.customItems;
                return (
                  <tr
                    key={t.id}
                    className={isSelected ? 'bg-blue-50/50 hover:bg-blue-50/80' : 'hover:bg-slate-50'}
                  >
                    {editable && (
                      <td className="w-10 px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectOne(t.id)}
                          aria-label={`Chọn giáo viên ${t.code} ${t.fullName}`}
                          className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-[#1E3A5F]"
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">
                      {t.code}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{t.fullName}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {t.department} · {t.position}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">
                      <div>
                        {t.roles.join(' · ')}
                        {hrCls ? ` (CN ${hrCls})` : ''}
                      </div>
                      {customDuties.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-[#1E3A5F]">
                          Kiêm nhiệm BGH:{' '}
                          {customDuties
                            .map((d) => `${d.title} (-${d.periodsReduced}t)`)
                            .join('; ')}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-xs text-slate-600">
                      {t.capableSubjects.join(', ') || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num">
                      <div>
                        <span className={overQuota ? 'font-semibold text-amber-700' : 'text-slate-900'}>
                          {assigned}
                        </span>
                        <span className="text-slate-400"> / {t.quotaPeriods}</span>
                      </div>
                      {breakdown.totalReduction > 0 && !breakdown.isSpecialLeadership && (
                        <div className="text-[11px] text-slate-500">
                          Chuẩn {breakdown.baseQuota} − {breakdown.totalReduction}t
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <span className={hasCustomRule ? 'font-medium text-[#1E3A5F]' : 'text-slate-400'}>
                        {constraintSummary}
                      </span>
                    </td>
                    {editable && (
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(t)}
                            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            title="Chỉnh sửa"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(t)}
                            className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                            title="Xóa"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Teacher Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleSave}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                {editing ? `Cập nhật giáo viên ${editing.code}` : 'Thêm giáo viên mới'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">Mã GV duy nhất *</label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Họ và tên *</label>
                <input
                  required
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tổ chuyên môn</label>
                <input
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Chức vụ</label>
                <input
                  value={form.position}
                  onChange={(e) =>
                    updateFormWithQuota((prev) => ({ ...prev, position: e.target.value }))
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tối đa tiết liên tiếp</label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={form.maxConsecutive}
                  onChange={(e) => setForm({ ...form, maxConsecutive: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Trạng thái giảng dạy</label>
                <select
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as 'active' | 'inactive' })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="active">Đang giảng dạy</option>
                  <option value="inactive">Tạm nghỉ / Ngừng dạy</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Vai trò (có thể chọn nhiều cho người kiêm nhiệm)</label>
                <div className="mt-1.5 flex flex-wrap gap-3">
                  {ROLE_OPTIONS.map((r) => (
                    <label key={r} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={form.roles.includes(r)}
                        onChange={() =>
                          updateFormWithQuota((prev) => ({
                            ...prev,
                            roles: toggleArr(prev.roles, r),
                          }))
                        }
                      />
                      {r}
                    </label>
                  ))}
                </div>
              </div>

              {/* Định mức giảng dạy & Giảm tiết (Bộ GD&ĐT + BGH) */}
              <div className="sm:col-span-2 rounded-md border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E3A5F]">
                      Định mức giảng dạy & Giảm tiết (Bộ GD&ĐT + Ban giám hiệu)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Chuẩn tiểu học: 24 tiết/tuần · GVCN (-4 tiết) · Tổ trưởng (-3 tiết) · Tổ phó (-1 tiết) · Nhiệm vụ khác do BGH quy định.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoCalcQuota}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setAutoCalcQuota(checked);
                        if (checked) {
                          updateFormWithQuota((prev) => prev, true);
                        }
                      }}
                      className="h-4 w-4 rounded border-slate-300 accent-[#1E3A5F]"
                    />
                    Tự động tính định mức
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Tiết chuẩn / tuần
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={35}
                      value={form.baseQuotaPeriods}
                      onChange={(e) =>
                        updateFormWithQuota((prev) => ({
                          ...prev,
                          baseQuotaPeriods: Math.max(0, Math.min(35, Number(e.target.value) || 0)),
                        }))
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Tổng tiết được giảm
                    </label>
                    <div className="mt-1 flex h-[34px] items-center justify-between rounded-md border border-slate-200 bg-white px-3 text-sm font-mono-num">
                      <span className="font-semibold text-emerald-700">
                        -{formQuotaBreakdown.totalReduction} tiết
                      </span>
                      <span className="text-[11px] text-slate-500">
                        CV -{formQuotaBreakdown.statutoryReduction} · BGH -{formQuotaBreakdown.customReduction}
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Định mức thực dạy / tuần
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={35}
                      value={form.quotaPeriods}
                      onChange={(e) => {
                        setAutoCalcQuota(false);
                        setForm({
                          ...form,
                          quotaPeriods: Math.max(0, Math.min(35, Number(e.target.value) || 0)),
                        });
                      }}
                      className="mt-1 w-full rounded-md border border-[#1E3A5F]/40 bg-white px-3 py-1.5 text-sm font-mono-num font-semibold text-[#1E3A5F]"
                    />
                  </div>
                </div>

                {/* Statutory reductions breakdown */}
                <div className="rounded border border-slate-200 bg-white px-3 py-2 text-xs">
                  <div className="font-medium text-slate-700">
                    Giảm tiết tự động theo quy định Bộ GD&ĐT:
                  </div>
                  {formQuotaBreakdown.statutoryItems.length > 0 ? (
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-slate-700">
                      {formQuotaBreakdown.statutoryItems.map((item) => (
                        <span key={item.code}>
                          {item.label}:{' '}
                          <strong className="font-mono-num text-emerald-700">
                            -{item.periodsReduced} tiết/tuần
                          </strong>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {formQuotaBreakdown.isSpecialLeadership
                        ? 'Vai trò Ban giám hiệu / Tổng phụ trách Đội — có thể nhập trực tiếp định mức thực dạy theo quy định.'
                        : 'Chưa chọn vai trò GVCN, Tổ trưởng hoặc Tổ phó (áp dụng định mức chuẩn 24 tiết/tuần).'}
                    </p>
                  )}
                </div>

                {/* BGH custom school duty reductions */}
                <div className="rounded border border-slate-200 bg-white p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-slate-800">
                      Nhiệm vụ kiêm nhiệm khác của trường (do Ban giám hiệu quy định)
                    </span>
                    {!canManageDutyReductions && (
                      <span className="text-[11px] text-amber-700">
                        Chỉ Ban giám hiệu / Quản trị được chỉnh sửa
                      </span>
                    )}
                  </div>

                  {form.dutyReductions.length > 0 ? (
                    <div className="divide-y divide-slate-100 rounded border border-slate-200">
                      {form.dutyReductions.map((item, idx) => (
                        <div
                          key={`${item.title}-${idx}`}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <span className="text-slate-800">{item.title}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono-num font-semibold text-emerald-700">
                              -{item.periodsReduced} tiết/tuần
                            </span>
                            {canManageDutyReductions && (
                              <button
                                type="button"
                                onClick={() => handleRemoveDutyReduction(idx)}
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                title="Xóa nhiệm vụ giảm tiết"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Chưa có nhiệm vụ kiêm nhiệm giảm tiết nào do Ban giám hiệu phân công.
                    </p>
                  )}

                  {canManageDutyReductions && (
                    <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-[1fr_110px_auto]">
                      <input
                        type="text"
                        value={newDutyTitle}
                        onChange={(e) => setNewDutyTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddDutyReduction();
                          }
                        }}
                        placeholder="VD: Quản lý phần mềm hồ sơ cán bộ công chức"
                        className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={newDutyPeriods}
                        onChange={(e) => setNewDutyPeriods(Number(e.target.value))}
                        placeholder="Số tiết giảm"
                        aria-label="Số tiết giảm mỗi tuần"
                        className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono-num"
                      />
                      <button
                        type="button"
                        onClick={handleAddDutyReduction}
                        className="inline-flex items-center justify-center gap-1 rounded-md border border-[#1E3A5F] bg-white px-3 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Thêm giảm tiết
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Môn có thể giảng dạy</label>
                <div className="mt-1.5 flex flex-wrap gap-3">
                  {bundle.subjects.map((s) => (
                    <label key={s.id} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={form.capableSubjects.includes(s.code)}
                        onChange={() =>
                          setForm({ ...form, capableSubjects: toggleArr(form.capableSubjects, s.code) })
                        }
                      />
                      {s.name} ({s.code})
                    </label>
                  ))}
                </div>
              </div>

              {/* Per-teacher constraint rules */}
              <div className="sm:col-span-2 rounded-md border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E3A5F]">
                    Điều kiện ràng buộc riêng của giáo viên
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Ví dụ: đăng ký trống cả ngày Thứ 5 (sáng & chiều) và dồn tiết dạy sang các ngày còn lại.
                  </p>
                </div>

                {/* Full-day off selector */}
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Trống cả ngày (nghỉ cả Sáng & Chiều)
                  </label>
                  <div className="mt-1.5 grid grid-cols-5 gap-2">
                    {[2, 3, 4, 5, 6].map((day) => {
                      const active = form.teacherConstraints.blockedDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => toggleBlockedDay(day)}
                          className={`rounded-md border px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-red-700 bg-red-700 text-white'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {active ? `Nghỉ T${day}` : `Thứ ${day}`}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Session-off quick toggles */}
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Trống theo buổi (Sáng hoặc Chiều)
                  </label>
                  <div className="mt-1.5 space-y-1.5">
                    {(
                      [
                        { sess: 'morning', label: 'Sáng' },
                        { sess: 'afternoon', label: 'Chiều' },
                      ] as const
                    ).map((s) => (
                      <div key={s.sess} className="grid grid-cols-5 gap-2">
                        {[2, 3, 4, 5, 6].map((day) => {
                          const key = `${day}-${s.sess}`;
                          const dayBlocked = form.teacherConstraints.blockedDays.includes(day);
                          const sessBlocked = form.teacherConstraints.blockedSessions.includes(key);
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={dayBlocked}
                              onClick={() => toggleBlockedSession(key)}
                              className={`rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
                                dayBlocked
                                  ? 'border-red-200 bg-red-50 text-red-400 cursor-not-allowed'
                                  : sessBlocked
                                  ? 'border-amber-600 bg-amber-600 text-white'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {s.label} T{day}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Compact days + max limits */}
                <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-3">
                  <label className="sm:col-span-3 inline-flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.teacherConstraints.compactDays}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          teacherConstraints: {
                            ...form.teacherConstraints,
                            compactDays: e.target.checked,
                          },
                        })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#1E3A5F]"
                    />
                    <span>
                      <strong className="font-semibold">Dồn tiết dạy vào các ngày còn lại</strong>
                      <span className="block text-[11px] text-slate-500">
                        Thuật toán ưu tiên gom tiết vào ít ngày nhất và bỏ qua cảnh báo lệch tải giữa các ngày.
                      </span>
                    </span>
                  </label>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Số ngày dạy tối đa / tuần
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      placeholder="Không giới hạn"
                      value={form.teacherConstraints.maxTeachingDays ?? ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          teacherConstraints: {
                            ...form.teacherConstraints,
                            maxTeachingDays: e.target.value ? Number(e.target.value) : null,
                          },
                        })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Số tiết tối đa / ngày (tối đa 7)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={7}
                      placeholder="Mặc định 7 (4 sáng + 3 chiều)"
                      value={form.teacherConstraints.maxPeriodsPerDay ?? ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          teacherConstraints: {
                            ...form.teacherConstraints,
                            maxPeriodsPerDay: e.target.value
                              ? Math.min(7, Math.max(1, Number(e.target.value)))
                              : null,
                          },
                        })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num"
                    />
                    <span className="mt-1 block text-[11px] text-slate-500">
                      Mặc định hệ thống: tối đa 7 tiết/ngày (4 sáng + 3 chiều).
                    </span>
                  </div>
                </div>
              </div>

              {/* Unavailability matrix */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Khung giờ chi tiết KHÔNG thể dạy (nhấn từng tiết nếu chỉ bận lẻ)
                </label>
                <div className="mt-2 overflow-x-auto rounded border border-slate-200">
                  <table className="w-full text-center text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="p-1.5 text-left">Buổi / Tiết</th>
                        {[2, 3, 4, 5, 6].map((d) => (
                          <th key={d} className="p-1.5">
                            Thứ {d}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {[
                        { sess: 'morning', p: 1, label: 'Sáng T1' },
                        { sess: 'morning', p: 2, label: 'Sáng T2' },
                        { sess: 'morning', p: 3, label: 'Sáng T3' },
                        { sess: 'morning', p: 4, label: 'Sáng T4' },
                        { sess: 'afternoon', p: 1, label: 'Chiều T1' },
                        { sess: 'afternoon', p: 2, label: 'Chiều T2' },
                        { sess: 'afternoon', p: 3, label: 'Chiều T3' },
                      ].map((row) => (
                        <tr key={`${row.sess}-${row.p}`}>
                          <td className="p-1.5 text-left font-medium text-slate-600">{row.label}</td>
                          {[2, 3, 4, 5, 6].map((d) => {
                            const key = `${d}-${row.sess}-${row.p}`;
                            const dayOff = form.teacherConstraints.blockedDays.includes(d);
                            const sessOff = form.teacherConstraints.blockedSessions.includes(`${d}-${row.sess}`);
                            const busy = form.unavailableSlotKeys.includes(key);
                            return (
                              <td key={d} className="p-1">
                                <button
                                  type="button"
                                  disabled={dayOff || sessOff}
                                  onClick={() =>
                                    setForm({
                                      ...form,
                                      unavailableSlotKeys: toggleArr(form.unavailableSlotKeys, key),
                                    })
                                  }
                                  className={`w-full rounded py-1 text-xs font-medium ${
                                    dayOff
                                      ? 'bg-red-100 text-red-800 cursor-not-allowed'
                                      : sessOff
                                      ? 'bg-amber-100 text-amber-800 cursor-not-allowed'
                                      : busy
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-slate-50 text-slate-400 hover:bg-slate-100'
                                  }`}
                                >
                                  {dayOff ? 'Nghỉ ngày' : sessOff ? 'Nghỉ buổi' : busy ? 'Bận' : 'Trống'}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700">Nguyện vọng / Ghi chú</label>
                <input
                  value={form.preferences}
                  onChange={(e) => setForm({ ...form, preferences: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50"
              >
                {saving ? 'Đang lưu...' : 'Lưu giáo viên'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Xóa giáo viên ${deleteTarget?.code}?`}
        description="Thao tác này sẽ xóa hồ sơ giáo viên và các phân công giảng dạy liên quan trong năm học hiện tại."
        confirmLabel="Xóa giáo viên"
        danger
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={showBulkDeleteConfirm}
        title={`Xóa ${selectedTeachers.length} giáo viên đã chọn?`}
        description={`Bạn sắp xóa hồ sơ của ${selectedTeachers.length} giáo viên (${bulkDeletePreviewCodes}) cùng các phân công giảng dạy liên quan trong năm học hiện tại. Thao tác này không thể hoàn tác.`}
        confirmLabel={`Xóa ${selectedTeachers.length} giáo viên`}
        danger
        loading={saving}
        onConfirm={handleBulkDelete}
        onCancel={() => setShowBulkDeleteConfirm(false)}
      />

      <TeacherExcelImportModal
        open={showImportModal}
        schoolYearId={bundle.schoolYear.id}
        schoolYearCode={bundle.schoolYear.code}
        onClose={() => setShowImportModal(false)}
        onSuccess={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
};

// =========================================================================
// SCREEN 4: LỚP VÀ GIÁO VIÊN CHỦ NHIỆM
// =========================================================================
export const ClassesView: React.FC<BaseViewProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [gradeFilter, setGradeFilter] = useState<number>(0);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editing, setEditing] = useState<ClassItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClassItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const defaultSatelliteRule = (): SatelliteCampusRule => ({
    enabled: true,
    visitDay: 3,
    visitSession: 'morning',
    weekParity: 'even',
    primarySubjectCode: bundle.subjects.some((s) => s.code === 'TIN')
      ? 'TIN'
      : bundle.subjects[0]?.code || 'TIN',
    allowDoubleConsecutive: true,
    consecutivePeriods: 2,
    companionSubjectCodes: bundle.subjects.some((s) => s.code === 'GDTC') ? ['GDTC'] : [],
    allowFridayAfternoonFallback: true,
  });

  const [form, setForm] = useState({
    code: '',
    name: '',
    grade: 1,
    studentCount: 35,
    homeroomTeacherId: '' as string,
    homeroomRoomId: '' as string,
    campusType: 'main' as 'main' | 'satellite',
    campusName: 'Điểm chính',
    satelliteRule: defaultSatelliteRule(),
    notes: '',
  });

  const teacherMap = new Map(bundle.teachers.map((t) => [t.id, t]));
  const roomMap = new Map(bundle.rooms.map((r) => [r.id, r]));
  const subjectByCode = useMemo(
    () => new Map(bundle.subjects.map((s) => [s.code.toUpperCase(), s])),
    [bundle.subjects]
  );
  const classPeriodMap = useMemo(() => {
    const m = new Map<number, number>();
    bundle.assignments.forEach((a) => m.set(a.classId, (m.get(a.classId) || 0) + a.periodsPerWeek));
    return m;
  }, [bundle.assignments]);

  const filtered = useMemo(
    () => bundle.classes.filter((c) => gradeFilter === 0 || c.grade === gradeFilter),
    [bundle.classes, gradeFilter]
  );

  useEffect(() => {
    const validIds = new Set(bundle.classes.map((c) => c.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [bundle.classes, bundle.schoolYear.id]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedClasses = useMemo(
    () => bundle.classes.filter((c) => selectedIdSet.has(c.id)),
    [bundle.classes, selectedIdSet]
  );
  const filteredSelectedCount = useMemo(
    () => filtered.filter((c) => selectedIdSet.has(c.id)).length,
    [filtered, selectedIdSet]
  );
  const allFilteredSelected = filtered.length > 0 && filteredSelectedCount === filtered.length;
  const someFilteredSelected = filteredSelectedCount > 0 && !allFilteredSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllFiltered = () => {
    const filteredIds = filtered.map((c) => c.id);
    if (allFilteredSelected) {
      const removeSet = new Set(filteredIds);
      setSelectedIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const bulkDeletePreviewCodes = useMemo(() => {
    const preview = selectedClasses
      .slice(0, 6)
      .map((c) => c.code)
      .join(', ');
    return selectedClasses.length > 6
      ? `${preview} và ${selectedClasses.length - 6} lớp khác`
      : preview;
  }, [selectedClasses]);

  const openNew = () => {
    setEditing(null);
    setForm({
      code: '',
      name: '',
      grade: 1,
      studentCount: 35,
      homeroomTeacherId: '',
      homeroomRoomId: '',
      campusType: 'main',
      campusName: 'Điểm chính',
      satelliteRule: defaultSatelliteRule(),
      notes: '',
    });
    setShowModal(true);
  };

  const openEdit = (c: ClassItem) => {
    setEditing(c);
    const baseRule = defaultSatelliteRule();
    setForm({
      code: c.code,
      name: c.name,
      grade: c.grade,
      studentCount: c.studentCount,
      homeroomTeacherId: c.homeroomTeacherId ? String(c.homeroomTeacherId) : '',
      homeroomRoomId: c.homeroomRoomId ? String(c.homeroomRoomId) : '',
      campusType: c.campusType === 'satellite' ? 'satellite' : 'main',
      campusName: c.campusName || (c.campusType === 'satellite' ? 'Điểm lẻ' : 'Điểm chính'),
      satelliteRule: c.satelliteRule
        ? {
            enabled: Boolean(c.satelliteRule.enabled),
            visitDay:
              typeof c.satelliteRule.visitDay === 'number' ? c.satelliteRule.visitDay : 3,
            visitSession: c.satelliteRule.visitSession === 'afternoon' ? 'afternoon' : 'morning',
            weekParity:
              c.satelliteRule.weekParity === 'odd' || c.satelliteRule.weekParity === 'all'
                ? c.satelliteRule.weekParity
                : 'even',
            primarySubjectCode: c.satelliteRule.primarySubjectCode || baseRule.primarySubjectCode,
            allowDoubleConsecutive: Boolean(c.satelliteRule.allowDoubleConsecutive),
            consecutivePeriods: c.satelliteRule.consecutivePeriods || 2,
            companionSubjectCodes: [...(c.satelliteRule.companionSubjectCodes || [])],
            allowFridayAfternoonFallback: c.satelliteRule.allowFridayAfternoonFallback !== false,
          }
        : baseRule,
      notes: c.notes || '',
    });
    setShowModal(true);
  };

  const toggleCompanionSubject = (code: string) => {
    const cur = form.satelliteRule.companionSubjectCodes;
    const next = cur.includes(code) ? cur.filter((x) => x !== code) : [...cur, code];
    setForm({
      ...form,
      satelliteRule: { ...form.satelliteRule, companionSubjectCodes: next },
    });
  };

  const formatSatelliteSummary = (c: ClassItem): string | null => {
    if (c.campusType !== 'satellite' || !c.satelliteRule?.enabled) return null;
    const r = c.satelliteRule;
    const sess = r.visitSession === 'morning' ? 'Sáng' : 'Chiều';
    const timeLabel = r.visitDay === 0 ? 'Sáng T2–Sáng T6' : `${sess} T${r.visitDay}`;
    const parity =
      r.weekParity === 'even'
        ? 'Tuần chẵn'
        : r.weekParity === 'odd'
        ? 'Tuần lẻ'
        : 'Mọi tuần';
    const primaryLabel = r.allowDoubleConsecutive
      ? `${r.consecutivePeriods}t ${r.primarySubjectCode}`
      : r.primarySubjectCode;
    const compLabel =
      r.companionSubjectCodes.length > 0 ? ` + ${r.companionSubjectCodes.join(', ')}` : '';
    const fallbackLabel =
      r.allowFridayAfternoonFallback !== false ? ' · Dự phòng C6 (tuần chẵn)' : '';
    return `${timeLabel} (${parity}) · ${primaryLabel}${compLabel}${fallbackLabel}`;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        code: form.code,
        name: form.name,
        grade: Number(form.grade),
        studentCount: Number(form.studentCount),
        homeroomTeacherId: form.homeroomTeacherId ? Number(form.homeroomTeacherId) : null,
        homeroomRoomId: form.homeroomRoomId ? Number(form.homeroomRoomId) : null,
        campusType: form.campusType,
        campusName:
          form.campusName.trim() || (form.campusType === 'satellite' ? 'Điểm lẻ' : 'Điểm chính'),
        satelliteRule: form.campusType === 'satellite' ? form.satelliteRule : null,
        notes: form.notes,
      };
      const url = editing
        ? `/api/school-years/${bundle.schoolYear.id}/classes/${editing.id}`
        : `/api/school-years/${bundle.schoolYear.id}/classes`;
      await apiRequest(url, { method: editing ? 'PUT' : 'POST', body: payload });
      await onRefresh();
      setShowModal(false);
      onNotify(editing ? 'Đã cập nhật lớp học.' : 'Đã thêm lớp học mới.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/classes/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      await onRefresh();
      setDeleteTarget(null);
      onNotify(`Đã xóa lớp ${deleteTarget.name}.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedClasses.length === 0) return;
    setSaving(true);
    try {
      const result = await apiRequest<{ deletedCount: number }>(
        `/api/school-years/${bundle.schoolYear.id}/classes/bulk-delete`,
        {
          method: 'POST',
          body: { ids: selectedClasses.map((c) => c.id) },
        }
      );
      setSelectedIds([]);
      setShowBulkDeleteConfirm(false);
      await onRefresh();
      onNotify(`Đã xóa đồng loạt ${result.deletedCount} lớp học.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Lớp học và Giáo viên chủ nhiệm</h1>
          <p className="mt-1 text-sm text-slate-600">
            Quản lý GVCN, phòng của GVCN và quy tắc điểm lẻ sang điểm chính học môn chuyên biệt (VD: Tin học 2 tiết liên tục + môn kèm theo theo tuần chẵn/lẻ).
          </p>
        </div>
        {editable && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4 text-[#1E3A5F]" />
              Nhập từ Excel
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Thêm lớp học
            </button>
          </div>
        )}
      </div>

      {/* Grade segmented filter */}
      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
        {[0, 1, 2, 3, 4, 5].map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGradeFilter(g)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              gradeFilter === g
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {g === 0 ? `Tất cả (${bundle.classes.length})` : `Khối ${g}`}
          </button>
        ))}
      </div>

      {editable && selectedClasses.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50/80 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-sm text-red-900">
            <span className="font-semibold">
              Đã chọn <span className="font-mono-num">{selectedClasses.length}</span> lớp học
            </span>
            {filtered.length > filteredSelectedCount && (
              <button
                type="button"
                onClick={toggleSelectAllFiltered}
                className="text-xs font-medium text-[#1E3A5F] underline underline-offset-2 hover:text-[#162d4a]"
              >
                Chọn tất cả {filtered.length} lớp đang hiển thị
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Bỏ chọn
            </button>
            <button
              type="button"
              onClick={() => setShowBulkDeleteConfirm(true)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Xóa {selectedClasses.length} lớp đã chọn
            </button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              {editable && (
                <th className="w-10 px-3 py-3 text-center">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allFilteredSelected}
                    disabled={filtered.length === 0}
                    onChange={toggleSelectAllFiltered}
                    aria-label="Chọn tất cả lớp đang hiển thị"
                    className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-[#1E3A5F]"
                  />
                </th>
              )}
              <th className="px-4 py-3">Mã lớp</th>
              <th className="px-4 py-3">Tên lớp</th>
              <th className="px-4 py-3 text-right">Khối</th>
              <th className="px-4 py-3 text-right">Sĩ số</th>
              <th className="px-4 py-3">Giáo viên chủ nhiệm</th>
              <th className="px-4 py-3">Phòng của GVCN</th>
              <th className="px-4 py-3">Điểm trường & Quy tắc</th>
              <th className="px-4 py-3 text-right">Tổng tiết PC</th>
              {editable && <th className="px-4 py-3 text-right">Thao tác</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={editable ? 10 : 8}
                  className="px-4 py-8 text-center text-sm text-slate-500"
                >
                  Chưa có lớp học nào trong bộ lọc hiện tại.
                </td>
              </tr>
            ) : (
              filtered.map((c) => {
                const hrT = c.homeroomTeacherId ? teacherMap.get(c.homeroomTeacherId) : null;
                const hrR = c.homeroomRoomId ? roomMap.get(c.homeroomRoomId) : null;
                const satSummary = formatSatelliteSummary(c);
                const isSelected = selectedIdSet.has(c.id);
                return (
                  <tr
                    key={c.id}
                    className={isSelected ? 'bg-blue-50/50 hover:bg-blue-50/80' : 'hover:bg-slate-50'}
                  >
                    {editable && (
                      <td className="w-10 px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectOne(c.id)}
                          aria-label={`Chọn lớp ${c.name}`}
                          className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-[#1E3A5F]"
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">
                      {c.code}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">{c.grade}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                      {c.studentCount}
                    </td>
                    <td className="px-4 py-2.5 text-slate-800">
                      {hrT ? `${hrT.fullName} (${hrT.code})` : <span className="text-amber-700">Chưa gán</span>}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {hrR ? `${hrR.code} – ${hrR.name}` : <span className="text-red-700">Chưa gán</span>}
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      {c.campusType === 'satellite' ? (
                        <div>
                          <div className="font-semibold text-amber-800">
                            {c.campusName || 'Điểm lẻ'}
                          </div>
                          {satSummary && (
                            <div className="mt-0.5 text-[11px] text-slate-600">{satSummary}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">{c.campusName || 'Điểm chính'}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-medium text-slate-900">
                      {classPeriodMap.get(c.id) || 0} tiết
                    </td>
                    {editable && (
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            title="Chỉnh sửa lớp & quy tắc điểm trường"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(c)}
                            className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                            title="Xóa lớp"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleSave}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                {editing ? `Cập nhật ${editing.name}` : 'Thêm lớp học mới'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Mã lớp *</label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="3E"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tên lớp *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="Lớp 3E"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Khối (1–5)</label>
                <select
                  value={form.grade}
                  onChange={(e) => setForm({ ...form, grade: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {[1, 2, 3, 4, 5].map((g) => (
                    <option key={g} value={g}>
                      Khối {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Sĩ số</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={form.studentCount}
                  onChange={(e) => setForm({ ...form, studentCount: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">Giáo viên chủ nhiệm</label>
                <select
                  value={form.homeroomTeacherId}
                  onChange={(e) => setForm({ ...form, homeroomTeacherId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">— Chưa gán GVCN —</option>
                  {bundle.teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} – {t.fullName} ({t.department})
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">Phòng của GVCN</label>
                <select
                  value={form.homeroomRoomId}
                  onChange={(e) => setForm({ ...form, homeroomRoomId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">— Chưa gán phòng của GVCN —</option>
                  {bundle.rooms
                    .filter((r) => r.roomType === 'homeroom')
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} – {r.name} (Sức chứa {r.capacity})
                      </option>
                    ))}
                </select>
              </div>

              {/* Campus Type & Satellite Campus Scheduling Rules */}
              <div className="col-span-2 rounded-md border border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#1E3A5F]">
                    Điểm trường & Quy tắc học tại điểm chính
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Cấu hình cho các lớp học tại điểm lẻ (không có phòng Tin học) phải ra điểm chính học trọn 1 buổi theo quy luật tuần chẵn/lẻ.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Loại điểm trường</label>
                    <div className="mt-1 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            campusType: 'main',
                            campusName:
                              form.campusName === 'Điểm lẻ' || !form.campusName
                                ? 'Điểm chính'
                                : form.campusName,
                          })
                        }
                        className={`rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                          form.campusType === 'main'
                            ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Điểm chính
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            campusType: 'satellite',
                            campusName:
                              form.campusName === 'Điểm chính' || !form.campusName
                                ? 'Điểm lẻ'
                                : form.campusName,
                          })
                        }
                        className={`rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                          form.campusType === 'satellite'
                            ? 'border-amber-700 bg-amber-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Điểm lẻ
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Tên điểm trường</label>
                    <input
                      value={form.campusName}
                      onChange={(e) => setForm({ ...form, campusName: e.target.value })}
                      placeholder={form.campusType === 'satellite' ? 'VD: Điểm lẻ Thôn 2' : 'Điểm chính'}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>

                {form.campusType === 'satellite' && (
                  <div className="space-y-3 border-t border-slate-200 pt-3">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.satelliteRule.enabled}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            satelliteRule: { ...form.satelliteRule, enabled: e.target.checked },
                          })
                        }
                        className="h-4 w-4 rounded border-slate-300 accent-[#1E3A5F]"
                      />
                      Áp dụng quy tắc ra điểm chính học môn chuyên biệt (ghép trọn buổi, tránh đưa rước nhiều lần)
                    </label>

                    {form.satelliteRule.enabled && (
                      <>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Ngày ra điểm chính
                            </label>
                            <select
                              value={form.satelliteRule.visitDay}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  satelliteRule: {
                                    ...form.satelliteRule,
                                    visitDay: Number(e.target.value),
                                  },
                                })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value={0}>Linh hoạt (Sáng T2 → Sáng T6)</option>
                              {[2, 3, 4, 5, 6].map((d) => (
                                <option key={d} value={d}>
                                  Thứ {d}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Buổi ra điểm chính
                            </label>
                            <select
                              value={form.satelliteRule.visitSession}
                              disabled={form.satelliteRule.visitDay === 0}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  satelliteRule: {
                                    ...form.satelliteRule,
                                    visitSession: e.target.value as 'morning' | 'afternoon',
                                  },
                                })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-500"
                            >
                              <option value="morning">Buổi Sáng</option>
                              <option value="afternoon">Buổi Chiều</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Quy luật tuần
                            </label>
                            <select
                              value={form.satelliteRule.weekParity}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  satelliteRule: {
                                    ...form.satelliteRule,
                                    weekParity: e.target.value as 'all' | 'even' | 'odd',
                                  },
                                })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              <option value="even">Tuần chẵn (2, 4, 6...) ra điểm chính</option>
                              <option value="odd">Tuần lẻ (1, 3, 5...) ra điểm chính</option>
                              <option value="all">Mọi tuần đều ra điểm chính</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Môn chính học tại điểm chính
                            </label>
                            <select
                              value={form.satelliteRule.primarySubjectCode}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  satelliteRule: {
                                    ...form.satelliteRule,
                                    primarySubjectCode: e.target.value,
                                    companionSubjectCodes: form.satelliteRule.companionSubjectCodes.filter(
                                      (c) => c !== e.target.value
                                    ),
                                  },
                                })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            >
                              {bundle.subjects.map((s) => (
                                <option key={s.id} value={s.code}>
                                  {s.name} ({s.code})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex flex-col justify-end">
                            <div className="flex items-center gap-2">
                              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={form.satelliteRule.allowDoubleConsecutive}
                                  onChange={(e) =>
                                    setForm({
                                      ...form,
                                      satelliteRule: {
                                        ...form.satelliteRule,
                                        allowDoubleConsecutive: e.target.checked,
                                      },
                                    })
                                  }
                                  className="h-4 w-4 rounded border-slate-300 accent-[#1E3A5F]"
                                />
                                Học liên tục
                              </label>
                              {form.satelliteRule.allowDoubleConsecutive && (
                                <select
                                  value={form.satelliteRule.consecutivePeriods}
                                  onChange={(e) =>
                                    setForm({
                                      ...form,
                                      satelliteRule: {
                                        ...form.satelliteRule,
                                        consecutivePeriods: Number(e.target.value),
                                      },
                                    })
                                  }
                                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono-num"
                                >
                                  <option value={2}>2 tiết liền</option>
                                  <option value={3}>3 tiết liền</option>
                                </select>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="rounded border border-slate-200 bg-white px-3 py-2">
                          <label className="inline-flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={form.satelliteRule.allowFridayAfternoonFallback !== false}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  satelliteRule: {
                                    ...form.satelliteRule,
                                    allowFridayAfternoonFallback: e.target.checked,
                                  },
                                })
                              }
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#1E3A5F]"
                            />
                            <span>
                              <strong className="font-semibold text-slate-900">
                                Trường hợp đặc biệt – Dự phòng Chiều Thứ 6 (tuần chẵn):
                              </strong>{' '}
                              Nếu không xếp được lịch học môn{' '}
                              <strong>
                                {subjectByCode.get(
                                  form.satelliteRule.primarySubjectCode.toUpperCase()
                                )?.name || form.satelliteRule.primarySubjectCode}
                              </strong>{' '}
                              từ Sáng Thứ 2 đến Sáng Thứ 6 tại điểm chính, tự động cho phép lớp đến
                              điểm chính học <strong>2 tiết liên tục (Tiết 1–2) vào Chiều Thứ 6 các tuần chẵn rồi về</strong> (không học thêm môn khác trong buổi Chiều Thứ 6).
                            </span>
                          </label>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700">
                            Môn học kèm theo sau 2 tiết Tin học tại điểm chính (Tiết 3+)
                          </label>
                          <div className="mt-1.5 flex flex-wrap gap-3">
                            {bundle.subjects
                              .filter((s) => s.code !== form.satelliteRule.primarySubjectCode)
                              .map((s) => (
                                <label
                                  key={s.id}
                                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={form.satelliteRule.companionSubjectCodes.includes(s.code)}
                                    onChange={() => toggleCompanionSubject(s.code)}
                                  />
                                  {s.name} ({s.code})
                                </label>
                              ))}
                          </div>
                        </div>

                        {/* Live Vietnamese summary preview */}
                        <div className="rounded border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-950 leading-relaxed">
                          <span className="font-semibold">Tóm tắt quy tắc: </span>
                          {form.name || form.code || 'Lớp này'} học tại{' '}
                          <strong>{form.campusName || 'Điểm lẻ'}</strong>.{' '}
                          {form.satelliteRule.weekParity === 'even'
                            ? 'Các tuần chẵn (2, 4, 6...), '
                            : form.satelliteRule.weekParity === 'odd'
                            ? 'Các tuần lẻ (1, 3, 5...), '
                            : 'Hàng tuần, '}
                          <strong>
                            {form.satelliteRule.visitDay === 0
                              ? 'tự chọn 1 buổi từ Sáng Thứ 2 đến Sáng Thứ 6'
                              : `${form.satelliteRule.visitSession === 'morning' ? 'Sáng' : 'Chiều'} Thứ ${form.satelliteRule.visitDay}`}
                          </strong>{' '}
                          học sinh ra điểm chính học bắt buộc{' '}
                          <strong>
                            {form.satelliteRule.allowDoubleConsecutive
                              ? `${form.satelliteRule.consecutivePeriods} tiết ${
                                  subjectByCode.get(form.satelliteRule.primarySubjectCode.toUpperCase())
                                    ?.name || form.satelliteRule.primarySubjectCode
                                } liên tục (Tiết 1–${form.satelliteRule.consecutivePeriods})`
                              : subjectByCode.get(form.satelliteRule.primarySubjectCode.toUpperCase())
                                  ?.name || form.satelliteRule.primarySubjectCode}
                          </strong>
                          {form.satelliteRule.visitDay >= 2 &&
                            form.satelliteRule.companionSubjectCodes.length > 0 && (
                              <>
                                , rồi mới học tiếp{' '}
                                <strong>
                                  {form.satelliteRule.companionSubjectCodes
                                    .map((c) => subjectByCode.get(c.toUpperCase())?.name || c)
                                    .join(', ')}
                                </strong>{' '}
                                (Tiết 3+) cho đến hết buổi
                              </>
                            )}
                          {form.satelliteRule.visitDay >= 2
                            ? `; buổi ${
                                form.satelliteRule.visitSession === 'morning' ? 'Chiều' : 'Sáng'
                              } trở về điểm lẻ học đủ tiết.`
                            : '; buổi còn lại học tại điểm lẻ bình thường.'}
                          {form.satelliteRule.weekParity === 'even'
                            ? ' Các tuần lẻ (1, 3, 5...) được nghỉ môn này tại điểm chính.'
                            : form.satelliteRule.weekParity === 'odd'
                            ? ' Các tuần chẵn (2, 4, 6...) được nghỉ môn này tại điểm chính.'
                            : ''}
                          {form.satelliteRule.allowFridayAfternoonFallback !== false && (
                            <>
                              {' '}
                              <strong>Riêng Chiều Thứ 6:</strong> nếu lớp học Tin học vào Chiều Thứ 6 thì chỉ học{' '}
                              <strong>2 tiết liên tục (Tiết 1–2, tuần chẵn) rồi về</strong>, không học môn khác.
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? 'Đang lưu...' : 'Lưu lớp học'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Xóa ${deleteTarget?.name}?`}
        description="Toàn bộ phân công giảng dạy của lớp này trong năm học sẽ bị xóa kèm."
        confirmLabel="Xóa lớp"
        danger
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={showBulkDeleteConfirm}
        title={`Xóa đồng loạt ${selectedClasses.length} lớp học đã chọn?`}
        description={`Bạn sắp xóa ${selectedClasses.length} lớp học (${bulkDeletePreviewCodes}) cùng toàn bộ phân công giảng dạy và tiết TKB liên quan trong năm học hiện tại. Thao tác này không thể hoàn tác.`}
        confirmLabel={`Xóa ${selectedClasses.length} lớp`}
        danger
        loading={saving}
        onConfirm={handleBulkDelete}
        onCancel={() => setShowBulkDeleteConfirm(false)}
      />

      <ClassExcelImportModal
        open={showImportModal}
        schoolYearId={bundle.schoolYear.id}
        schoolYearCode={bundle.schoolYear.code}
        onClose={() => setShowImportModal(false)}
        onSuccess={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
};

// =========================================================================
// SCREEN 5: MÔN HỌC VÀ ĐỊNH MỨC THEO KHỐI
// =========================================================================
export const SubjectsView: React.FC<BaseViewProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Subject | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: '',
    name: '',
    subjectType: 'core' as Subject['subjectType'],
    allowedSession: 'both' as Subject['allowedSession'],
    preferredSession: 'none' as Subject['preferredSession'],
    maxPerDay: 2,
    allowConsecutive: true,
    maxConsecutive: 2,
    requiredRoomType: 'homeroom' as Subject['requiredRoomType'],
    allowHomeroomFallback: true,
    avoidLastPeriod: false,
    colorHex: '#E2E8F0',
  });

  const reqLookup = useMemo(() => {
    const m = new Map<string, number>();
    bundle.requirements.forEach((r) => m.set(`${r.grade}:${r.subjectId}`, r.periodsPerWeek));
    return m;
  }, [bundle.requirements]);

  const gradeTotals = useMemo(() => {
    return [1, 2, 3, 4, 5].map((g) =>
      bundle.subjects.reduce((sum, s) => sum + (reqLookup.get(`${g}:${s.id}`) || 0), 0)
    );
  }, [bundle.subjects, reqLookup]);

  const updateReq = async (grade: number, subjectId: number, periodsPerWeek: number) => {
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/requirements`, {
        method: 'PUT',
        body: { grade, subjectId, periodsPerWeek: Math.max(0, Math.min(15, periodsPerWeek)) },
      });
      await onRefresh();
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    }
  };

  const openEdit = (s: Subject) => {
    setEditing(s);
    setForm({
      code: s.code,
      name: s.name,
      subjectType: s.subjectType,
      allowedSession: s.allowedSession,
      preferredSession: s.preferredSession,
      maxPerDay: s.maxPerDay,
      allowConsecutive: s.allowConsecutive,
      maxConsecutive: s.maxConsecutive,
      requiredRoomType: s.requiredRoomType,
      allowHomeroomFallback: s.allowHomeroomFallback !== false,
      avoidLastPeriod: s.avoidLastPeriod,
      colorHex: s.colorHex,
    });
    setShowModal(true);
  };

  const openNew = () => {
    setEditing(null);
    setForm({
      code: '',
      name: '',
      subjectType: 'core',
      allowedSession: 'both',
      preferredSession: 'none',
      maxPerDay: 2,
      allowConsecutive: true,
      maxConsecutive: 2,
      requiredRoomType: 'homeroom',
      allowHomeroomFallback: true,
      avoidLastPeriod: false,
      colorHex: '#E2E8F0',
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing
        ? `/api/school-years/${bundle.schoolYear.id}/subjects/${editing.id}`
        : `/api/school-years/${bundle.schoolYear.id}/subjects`;
      await apiRequest(url, {
        method: editing ? 'PUT' : 'POST',
        body: { ...form, applicableGrades: [1, 2, 3, 4, 5] },
      });
      await onRefresh();
      setShowModal(false);
      onNotify(editing ? 'Đã cập nhật quy tắc môn học.' : 'Đã thêm môn học mới.');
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
          <h1 className="text-xl font-bold text-slate-900">Môn học và Định mức tiết theo khối</h1>
          <p className="mt-1 text-sm text-slate-600">
            Cấu hình buổi ưu tiên (Toán & Tiếng Việt sáng), phòng chuyên biệt, giới hạn tiết/ngày và định mức số tiết/tuần cho từng khối 1–5.
          </p>
        </div>
        {editable && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Thêm môn học
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Môn học</th>
              <th className="px-3 py-3">Loại & Ưu tiên buổi</th>
              <th className="px-3 py-3">Phòng yêu cầu</th>
              <th className="px-2 py-3 text-center">K1</th>
              <th className="px-2 py-3 text-center">K2</th>
              <th className="px-2 py-3 text-center">K3</th>
              <th className="px-2 py-3 text-center">K4</th>
              <th className="px-2 py-3 text-center">K5</th>
              {editable && <th className="px-3 py-3 text-right">Cấu hình</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {bundle.subjects.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3.5 w-3.5 rounded-sm border border-slate-300 shrink-0"
                      style={{ backgroundColor: s.colorHex }}
                    />
                    <span className="font-medium text-slate-900">{s.name}</span>
                    <span className="font-mono-num text-xs text-slate-400">{s.code}</span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-600">
                  {SUBJECT_TYPE_LABELS[s.subjectType]} ·{' '}
                  {s.preferredSession === 'morning'
                    ? 'Ưu tiên sáng'
                    : s.preferredSession === 'afternoon'
                    ? 'Ưu tiên chiều'
                    : 'Linh hoạt'}{' '}
                  · Tối đa {s.maxPerDay}t/ngày
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-600">
                  <div>{ROOM_TYPE_LABELS[s.requiredRoomType]}</div>
                  {s.requiredRoomType !== 'homeroom' && (
                    <div
                      className={`mt-0.5 text-[11px] ${
                        s.allowHomeroomFallback !== false ? 'text-amber-700' : 'text-slate-400'
                      }`}
                    >
                      {s.allowHomeroomFallback !== false
                        ? 'Thiếu phòng → dạy tại phòng GVCN'
                        : 'Bắt buộc phòng chức năng riêng'}
                    </div>
                  )}
                </td>
                {[1, 2, 3, 4, 5].map((g) => {
                  const val = reqLookup.get(`${g}:${s.id}`) || 0;
                  return (
                    <td key={g} className="px-2 py-2 text-center">
                      {editable ? (
                        <input
                          type="number"
                          min={0}
                          max={15}
                          defaultValue={val}
                          onBlur={(e) => {
                            const next = Number(e.target.value);
                            if (next !== val) updateReq(g, s.id, next);
                          }}
                          className="w-12 rounded border border-slate-200 px-1.5 py-1 text-center font-mono-num text-xs focus:border-[#1E3A5F] focus:outline-none"
                        />
                      ) : (
                        <span className="font-mono-num text-xs text-slate-700">{val}</span>
                      )}
                    </td>
                  );
                })}
                {editable && (
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => openEdit(s)}
                      className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
            <tr>
              <td colSpan={3} className="px-4 py-2.5 text-xs">
                Tổng định mức tiết / tuần (tối đa khung 32 tiết)
              </td>
              {gradeTotals.map((tot, idx) => (
                <td key={idx} className="px-2 py-2.5 text-center font-mono-num text-xs">
                  {tot}
                </td>
              ))}
              {editable && <td />}
            </tr>
          </tfoot>
        </table>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <h2 className="text-lg font-bold text-slate-900">
              {editing ? `Cấu hình môn ${editing.name}` : 'Thêm môn học mới'}
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Mã môn *</label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tên môn *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Loại môn</label>
                <select
                  value={form.subjectType}
                  onChange={(e) => setForm({ ...form, subjectType: e.target.value as Subject['subjectType'] })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="core">Môn văn hóa</option>
                  <option value="specialist">Môn chuyên biệt</option>
                  <option value="activity">Hoạt động giáo dục</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Phòng yêu cầu</label>
                <select
                  value={form.requiredRoomType}
                  onChange={(e) => {
                    const nextType = e.target.value as Subject['requiredRoomType'];
                    setForm({
                      ...form,
                      requiredRoomType: nextType,
                      allowHomeroomFallback:
                        nextType === 'it' ? false : nextType === 'homeroom' ? true : form.allowHomeroomFallback,
                    });
                  }}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {Object.entries(ROOM_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Buổi được phép</label>
                <select
                  value={form.allowedSession}
                  onChange={(e) =>
                    setForm({ ...form, allowedSession: e.target.value as Subject['allowedSession'] })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="both">Cả sáng và chiều</option>
                  <option value="morning">Chỉ buổi sáng</option>
                  <option value="afternoon">Chỉ buổi chiều</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Ưu tiên buổi</label>
                <select
                  value={form.preferredSession}
                  onChange={(e) =>
                    setForm({ ...form, preferredSession: e.target.value as Subject['preferredSession'] })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="none">Không ưu tiên</option>
                  <option value="morning">Ưu tiên buổi sáng</option>
                  <option value="afternoon">Ưu tiên buổi chiều</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tối đa tiết/ngày</label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={form.maxPerDay}
                  onChange={(e) => setForm({ ...form, maxPerDay: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Màu hiển thị lưới</label>
                <input
                  type="color"
                  value={form.colorHex}
                  onChange={(e) => setForm({ ...form, colorHex: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 px-1 py-1"
                />
              </div>
              <div className="col-span-2 flex items-center gap-6">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.allowConsecutive}
                    onChange={(e) => setForm({ ...form, allowConsecutive: e.target.checked })}
                  />
                  Cho phép 2 tiết liên tiếp
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.avoidLastPeriod}
                    onChange={(e) => setForm({ ...form, avoidLastPeriod: e.target.checked })}
                  />
                  Tránh xếp tiết cuối buổi
                </label>
              </div>
              {form.requiredRoomType !== 'homeroom' && (
                <div className="col-span-2 rounded-md border border-amber-200 bg-amber-50/70 p-3">
                  <label className="inline-flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.allowHomeroomFallback}
                      onChange={(e) =>
                        setForm({ ...form, allowHomeroomFallback: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#1E3A5F]"
                    />
                    <span>
                      <strong className="font-semibold text-slate-900">
                        Thiếu phòng chức năng thì giáo viên đến phòng của GVCN dạy
                      </strong>
                      <span className="mt-0.5 block text-[11px] text-slate-600 leading-relaxed">
                        Khi nhiều giáo viên dạy cùng tiết vượt quá số phòng chức năng (VD: chỉ có 1
                        phòng Tiếng Anh nhưng sáng Thứ 2 có 2 GV dạy), hệ thống tự xếp giáo viên còn
                        lại về phòng của GVCN và cho phép 2 giáo viên tự thỏa thuận đổi phòng trực
                        tiếp trên lưới thời khóa biểu.
                      </span>
                    </span>
                  </label>
                </div>
              )}
            </div>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                Lưu môn học
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// =========================================================================
// SCREEN 6: PHÂN CÔNG CHUYÊN MÔN
// =========================================================================
const OTHER_DUTY_SUGGESTIONS = [
  'Trực thư viện',
  'Câu lạc bộ Thể dục',
  'Mở và chủ nhiệm câu lạc bộ Mĩ thuật',
  'Câu lạc bộ Âm nhạc',
  'Câu lạc bộ Tiếng Anh',
  'Câu lạc bộ Tin học',
  'Phụ đạo học sinh chưa hoàn thành',
  'Bồi dưỡng học sinh năng khiếu',
  'Hỗ trợ công tác Đội / Phong trào',
];

export const AssignmentsView: React.FC<BaseViewProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [tab, setTab] = useState<'list' | 'other_duties' | 'by_teacher' | 'by_class'>('list');
  const [filterClassId, setFilterClassId] = useState<string>('all');
  const [filterTeacherId, setFilterTeacherId] = useState<string>('all');
  const [dutyScopeFilter, setDutyScopeFilter] = useState<'shortfall' | 'gvbm_under24' | 'all'>('shortfall');
  const [editing, setEditing] = useState<TeachingAssignment | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TeachingAssignment | null>(null);
  const [saving, setSaving] = useState(false);
  const formPanelRef = useRef<HTMLFormElement | null>(null);
  const otherDutyPanelRef = useRef<HTMLFormElement | null>(null);

  // Other duties (bù tiết thiếu cho GVBM / GV dạy chưa đủ định mức hoặc < 24 tiết/tuần)
  const [editingOtherDuty, setEditingOtherDuty] = useState<TeacherOtherDuty | null>(null);
  const [deleteOtherDutyTarget, setDeleteOtherDutyTarget] = useState<TeacherOtherDuty | null>(null);
  const [otherDutyForm, setOtherDutyForm] = useState({
    teacherId: '',
    dutyName: '',
    equivalentPeriods: 1,
    notes: '',
  });

  // Step-by-step assignment creation state:
  // 1. Chọn giáo viên -> 2. Chọn môn dạy -> 3. Định mức tiết/tuần (mặc định = 1) -> 4. Chọn loại phân công -> 5. Tích chọn các lớp -> Chấp nhận
  const [stepForm, setStepForm] = useState({
    teacherId: String(bundle.teachers[0]?.id || ''),
    subjectId: String(bundle.subjects[0]?.id || ''),
    periodsPerWeek: 1,
    assignmentType: 'specialist' as TeachingAssignment['assignmentType'],
    notes: '',
  });
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>([]);

  // Edit single existing assignment modal state
  const [editForm, setEditForm] = useState({
    teacherId: '',
    subjectId: '',
    classId: '',
    periodsPerWeek: 1,
    assignmentType: 'specialist' as TeachingAssignment['assignmentType'],
    notes: '',
  });

  useEffect(() => {
    setStepForm((prev) => ({
      ...prev,
      teacherId:
        prev.teacherId && bundle.teachers.some((t) => String(t.id) === prev.teacherId)
          ? prev.teacherId
          : String(bundle.teachers[0]?.id || ''),
      subjectId:
        prev.subjectId && bundle.subjects.some((s) => String(s.id) === prev.subjectId)
          ? prev.subjectId
          : String(bundle.subjects[0]?.id || ''),
    }));
  }, [bundle.teachers, bundle.subjects]);

  const teacherMap = useMemo(
    () => new Map(bundle.teachers.map((t) => [t.id, t])),
    [bundle.teachers]
  );
  const subjectMap = useMemo(
    () => new Map(bundle.subjects.map((s) => [s.id, s])),
    [bundle.subjects]
  );
  const classMap = useMemo(
    () => new Map(bundle.classes.map((c) => [c.id, c])),
    [bundle.classes]
  );

  const otherDuties = useMemo(() => bundle.otherDuties || [], [bundle.otherDuties]);

  const homeroomTeacherIds = useMemo(
    () => buildHomeroomTeacherIdSet(bundle.classes, bundle.teachers),
    [bundle.classes, bundle.teachers]
  );

  const teacherAssignedTotalMap = useMemo(() => {
    const m = new Map<number, number>();
    for (const a of bundle.assignments) {
      m.set(a.teacherId, (m.get(a.teacherId) || 0) + a.periodsPerWeek);
    }
    return m;
  }, [bundle.assignments]);

  const otherDutiesByTeacher = useMemo(() => {
    const map = new Map<number, TeacherOtherDuty[]>();
    for (const d of otherDuties) {
      const list = map.get(d.teacherId) || [];
      list.push(d);
      map.set(d.teacherId, list);
    }
    return map;
  }, [otherDuties]);

  const otherDutyTotalMap = useMemo(() => {
    const m = new Map<number, number>();
    for (const d of otherDuties) {
      m.set(d.teacherId, (m.get(d.teacherId) || 0) + d.equivalentPeriods);
    }
    return m;
  }, [otherDuties]);

  const teacherWorkloadRows = useMemo(() => {
    return bundle.teachers.map((t) => {
      const teachingPeriods = teacherAssignedTotalMap.get(t.id) || 0;
      const dutyList = otherDutiesByTeacher.get(t.id) || [];
      const otherDutyPeriods = otherDutyTotalMap.get(t.id) || 0;
      const teachingShortfall = Math.max(0, t.quotaPeriods - teachingPeriods);
      const remainingShortfall = Math.max(0, t.quotaPeriods - (teachingPeriods + otherDutyPeriods));
      const under24 = teachingPeriods < PRIMARY_STANDARD_QUOTA;
      const isGvbm = isSubjectTeacherGVBM(t, homeroomTeacherIds);
      return {
        teacher: t,
        teachingPeriods,
        dutyList,
        otherDutyPeriods,
        totalPeriods: teachingPeriods + otherDutyPeriods,
        teachingShortfall,
        remainingShortfall,
        under24,
        isGvbm,
      };
    });
  }, [bundle.teachers, teacherAssignedTotalMap, otherDutiesByTeacher, otherDutyTotalMap, homeroomTeacherIds]);

  const teachersNeedingDuty = useMemo(
    () => teacherWorkloadRows.filter((row) => row.remainingShortfall > 0),
    [teacherWorkloadRows]
  );

  useEffect(() => {
    setOtherDutyForm((prev) => {
      if (prev.teacherId && bundle.teachers.some((t) => String(t.id) === prev.teacherId)) {
        return prev;
      }
      const firstShort = teachersNeedingDuty[0] || teacherWorkloadRows[0];
      if (!firstShort) return prev;
      return {
        ...prev,
        teacherId: String(firstShort.teacher.id),
        equivalentPeriods: Math.max(1, firstShort.remainingShortfall || firstShort.teachingShortfall || 1),
      };
    });
  }, [bundle.teachers, teachersNeedingDuty, teacherWorkloadRows]);

  const sortedClasses = useMemo(
    () =>
      [...bundle.classes].sort(
        (a, b) => a.grade - b.grade || a.code.localeCompare(b.code, 'vi')
      ),
    [bundle.classes]
  );

  const classesByGrade = useMemo(() => {
    const groups = new Map<number, ClassItem[]>();
    for (const c of sortedClasses) {
      const list = groups.get(c.grade) || [];
      list.push(c);
      groups.set(c.grade, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0] - b[0]);
  }, [sortedClasses]);

  const selectedTeacher = teacherMap.get(Number(stepForm.teacherId));
  const selectedSubject = subjectMap.get(Number(stepForm.subjectId));

  // Existing assignments for the currently chosen subject (to show status badges on class checkboxes)
  const existingForSubjectByClass = useMemo(() => {
    const subjId = Number(stepForm.subjectId);
    const map = new Map<number, TeachingAssignment[]>();
    if (!subjId) return map;
    for (const a of bundle.assignments) {
      if (a.subjectId === subjId) {
        const list = map.get(a.classId) || [];
        list.push(a);
        map.set(a.classId, list);
      }
    }
    return map;
  }, [bundle.assignments, stepForm.subjectId]);

  const filtered = useMemo(() => {
    return bundle.assignments.filter((a) => {
      if (filterClassId !== 'all' && a.classId !== Number(filterClassId)) return false;
      if (filterTeacherId !== 'all' && a.teacherId !== Number(filterTeacherId)) return false;
      return true;
    });
  }, [bundle.assignments, filterClassId, filterTeacherId]);

  const toggleClassId = (classId: number) => {
    setSelectedClassIds((prev) =>
      prev.includes(classId) ? prev.filter((id) => id !== classId) : [...prev, classId]
    );
  };

  const toggleGradeClasses = (gradeClasses: ClassItem[]) => {
    const ids = gradeClasses.map((c) => c.id);
    const allChecked = ids.length > 0 && ids.every((id) => selectedClassIds.includes(id));
    if (allChecked) {
      setSelectedClassIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedClassIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const focusStepFormForTeacher = (teacherId: number) => {
    const t = teacherMap.get(teacherId);
    const defaultType: TeachingAssignment['assignmentType'] = t?.roles.includes('GVCN')
      ? 'homeroom'
      : 'specialist';
    setStepForm((prev) => ({
      ...prev,
      teacherId: String(teacherId),
      assignmentType: defaultType,
      periodsPerWeek: 1,
    }));
    setSelectedClassIds([]);
    formPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleBulkAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepForm.teacherId || !stepForm.subjectId) {
      onNotify('Vui lòng chọn giáo viên và môn học.', 'error');
      return;
    }
    if (selectedClassIds.length === 0) {
      onNotify('Vui lòng tích chọn ít nhất 1 lớp dạy trong danh sách lớp.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ count: number }>(
        `/api/school-years/${bundle.schoolYear.id}/assignments/bulk`,
        {
          method: 'POST',
          body: {
            teacherId: Number(stepForm.teacherId),
            subjectId: Number(stepForm.subjectId),
            periodsPerWeek: Number(stepForm.periodsPerWeek) || 1,
            assignmentType: stepForm.assignmentType,
            classIds: selectedClassIds,
            notes: stepForm.notes,
          },
        }
      );
      await onRefresh();
      setSelectedClassIds([]);
      setStepForm((prev) => ({ ...prev, notes: '' }));
      onNotify(
        `Đã chấp nhận phân công môn ${selectedSubject?.name || ''} (${stepForm.periodsPerWeek} tiết/tuần) cho ${res.count} lớp.`
      );
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (a: TeachingAssignment) => {
    setEditing(a);
    setEditForm({
      teacherId: String(a.teacherId),
      subjectId: String(a.subjectId),
      classId: String(a.classId),
      periodsPerWeek: a.periodsPerWeek,
      assignmentType: a.assignmentType,
      notes: a.notes || '',
    });
  };

  const handleUpdateSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/assignments/${editing.id}`, {
        method: 'PUT',
        body: {
          teacherId: Number(editForm.teacherId),
          subjectId: Number(editForm.subjectId),
          classId: Number(editForm.classId),
          periodsPerWeek: Number(editForm.periodsPerWeek),
          assignmentType: editForm.assignmentType,
          notes: editForm.notes,
        },
      });
      await onRefresh();
      setEditing(null);
      onNotify('Đã cập nhật phân công chuyên môn.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/assignments/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      await onRefresh();
      setDeleteTarget(null);
      onNotify('Đã xóa bản ghi phân công.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const focusOtherDutyFormForTeacher = (teacherId: number) => {
    const row = teacherWorkloadRows.find((r) => r.teacher.id === teacherId);
    const defaultPeriods = Math.max(1, row?.remainingShortfall || row?.teachingShortfall || 1);
    setEditingOtherDuty(null);
    setOtherDutyForm({
      teacherId: String(teacherId),
      dutyName: '',
      equivalentPeriods: defaultPeriods,
      notes: '',
    });
    setTab('other_duties');
    setTimeout(() => {
      otherDutyPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const openEditOtherDuty = (duty: TeacherOtherDuty) => {
    setEditingOtherDuty(duty);
    setOtherDutyForm({
      teacherId: String(duty.teacherId),
      dutyName: duty.dutyName,
      equivalentPeriods: duty.equivalentPeriods,
      notes: duty.notes || '',
    });
    setTab('other_duties');
    setTimeout(() => {
      otherDutyPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleSaveOtherDuty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otherDutyForm.teacherId || !otherDutyForm.dutyName.trim()) {
      onNotify('Vui lòng chọn giáo viên và nhập tên nhiệm vụ khác.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        teacherId: Number(otherDutyForm.teacherId),
        dutyName: otherDutyForm.dutyName.trim(),
        equivalentPeriods: Math.max(1, Math.min(24, Number(otherDutyForm.equivalentPeriods) || 1)),
        notes: otherDutyForm.notes.trim(),
      };
      if (editingOtherDuty) {
        await apiRequest(
          `/api/school-years/${bundle.schoolYear.id}/other-duties/${editingOtherDuty.id}`,
          { method: 'PUT', body: payload }
        );
        onNotify('Đã cập nhật phân công nhiệm vụ khác.');
      } else {
        await apiRequest(`/api/school-years/${bundle.schoolYear.id}/other-duties`, {
          method: 'POST',
          body: payload,
        });
        onNotify('Đã giao nhiệm vụ khác bù tiết thiếu cho giáo viên.');
      }
      setEditingOtherDuty(null);
      setOtherDutyForm((prev) => ({ ...prev, dutyName: '', notes: '' }));
      await onRefresh();
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOtherDuty = async () => {
    if (!deleteOtherDutyTarget) return;
    setSaving(true);
    try {
      await apiRequest(
        `/api/school-years/${bundle.schoolYear.id}/other-duties/${deleteOtherDutyTarget.id}`,
        { method: 'DELETE' }
      );
      await onRefresh();
      setDeleteOtherDutyTarget(null);
      onNotify('Đã xóa nhiệm vụ khác.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const selectedDutyTeacherRow = teacherWorkloadRows.find(
    (r) => String(r.teacher.id) === otherDutyForm.teacherId
  );

  const displayedDutyRows = useMemo(() => {
    if (dutyScopeFilter === 'shortfall') {
      return teacherWorkloadRows.filter(
        (r) => r.teachingShortfall > 0 || r.dutyList.length > 0
      );
    }
    if (dutyScopeFilter === 'gvbm_under24') {
      return teacherWorkloadRows.filter(
        (r) => (r.isGvbm && r.under24) || r.dutyList.length > 0
      );
    }
    return teacherWorkloadRows;
  }, [teacherWorkloadRows, dutyScopeFilter]);

  const selectedClassesPeriodDelta = selectedClassIds.length * (Number(stepForm.periodsPerWeek) || 1);

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900">Phân công chuyên môn</h1>
        <p className="mt-1 text-sm text-slate-600">
          Thực hiện phân công theo 5 bước: Chọn giáo viên → Chọn môn dạy → Định mức tiết/tuần (mặc định 1 tiết, có thể sửa sau) → Chọn loại phân công → Tích chọn lớp dạy → Chấp nhận.
        </p>
      </div>

      {/* Step-by-step Assignment Builder */}
      {editable && (
        <form
          ref={formPanelRef}
          onSubmit={handleBulkAccept}
          className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Thiết lập phân công chuyên môn theo bước
              </h2>
              <p className="text-xs text-slate-500">
                Có thể tích chọn nhiều lớp cùng lúc cho một giáo viên và một môn dạy; số tiết mặc định là 1 tiết/tuần và có thể chỉnh sửa lại bất kỳ lúc nào.
              </p>
            </div>
            {selectedTeacher && (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                Tải hiện tại của <strong className="text-slate-900">{selectedTeacher.fullName}</strong>:{' '}
                <span className="font-mono-num font-bold text-[#1E3A5F]">
                  {teacherAssignedTotalMap.get(selectedTeacher.id) || 0}/{selectedTeacher.quotaPeriods}
                </span>{' '}
                tiết/tuần
              </div>
            )}
          </div>

          {/* Steps 1 to 4 */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            {/* Bước 1: Chọn giáo viên */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1E3A5F] text-[11px] font-bold text-white">
                  1
                </span>
                Chọn giáo viên
              </label>
              <select
                value={stepForm.teacherId}
                onChange={(e) => {
                  const nextTid = Number(e.target.value);
                  const nextT = teacherMap.get(nextTid);
                  setStepForm((prev) => ({
                    ...prev,
                    teacherId: e.target.value,
                    assignmentType: nextT?.roles.includes('GVCN') ? 'homeroom' : prev.assignmentType,
                  }));
                }}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
              >
                {bundle.teachers.map((t) => {
                  const assigned = teacherAssignedTotalMap.get(t.id) || 0;
                  return (
                    <option key={t.id} value={t.id}>
                      {t.code} – {t.fullName} ({assigned}/{t.quotaPeriods}t)
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Bước 2: Chọn môn dạy */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1E3A5F] text-[11px] font-bold text-white">
                  2
                </span>
                Chọn môn dạy
              </label>
              <select
                value={stepForm.subjectId}
                onChange={(e) =>
                  setStepForm((prev) => ({
                    ...prev,
                    subjectId: e.target.value,
                    periodsPerWeek: 1,
                  }))
                }
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
              >
                {bundle.subjects.map((s) => {
                  const isCapable = selectedTeacher?.capableSubjects.includes(s.code);
                  return (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code}){isCapable ? ' ★' : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Bước 3: Định mức tiết dạy / tuần (mặc định = 1) */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1E3A5F] text-[11px] font-bold text-white">
                  3
                </span>
                Định mức tiết / tuần
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={stepForm.periodsPerWeek}
                onChange={(e) =>
                  setStepForm((prev) => ({
                    ...prev,
                    periodsPerWeek: Math.max(1, Math.min(20, Number(e.target.value) || 1)),
                  }))
                }
                className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-[#1E3A5F] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Mặc định 1 tiết/tuần (có thể sửa ngay hoặc thay đổi sau).
              </p>
            </div>

            {/* Bước 4: Chọn loại phân công */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1E3A5F] text-[11px] font-bold text-white">
                  4
                </span>
                Chọn loại phân công
              </label>
              <select
                value={stepForm.assignmentType}
                onChange={(e) =>
                  setStepForm((prev) => ({
                    ...prev,
                    assignmentType: e.target.value as TeachingAssignment['assignmentType'],
                  }))
                }
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
              >
                {Object.entries(ASSIGNMENT_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bước 5: Tích chọn lớp dạy */}
          <div className="rounded-md border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1E3A5F] text-[11px] font-bold text-white">
                  5
                </span>
                Chọn lớp dạy (tích chọn trong danh sách các lớp của trường)
                <span className="ml-1 font-mono-num text-[#1E3A5F]">
                  · Đã chọn {selectedClassIds.length}/{sortedClasses.length} lớp
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedClassIds(sortedClasses.map((c) => c.id))}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedClassIds([])}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>

            {sortedClasses.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">
                Chưa có lớp học nào trong năm học này. Vui lòng tạo lớp học trước.
              </div>
            ) : (
              <div className="space-y-3">
                {classesByGrade.map(([grade, gradeClasses]) => {
                  const allGradeChecked = gradeClasses.every((c) =>
                    selectedClassIds.includes(c.id)
                  );
                  return (
                    <div key={grade} className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          Khối {grade} ({gradeClasses.length} lớp)
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleGradeClasses(gradeClasses)}
                          className="text-[11px] font-medium text-[#1E3A5F] hover:underline"
                        >
                          {allGradeChecked ? `Bỏ chọn Khối ${grade}` : `Chọn cả Khối ${grade}`}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                        {gradeClasses.map((cls) => {
                          const checked = selectedClassIds.includes(cls.id);
                          const existingList = existingForSubjectByClass.get(cls.id) || [];
                          const sameTeacherAssign = existingList.find(
                            (a) => a.teacherId === Number(stepForm.teacherId)
                          );
                          const otherTeacherAssign = existingList.find(
                            (a) => a.teacherId !== Number(stepForm.teacherId)
                          );
                          return (
                            <label
                              key={cls.id}
                              className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                                checked
                                  ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-slate-900'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleClassId(cls.id)}
                                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#1E3A5F] shrink-0"
                              />
                              <div className="min-w-0 leading-tight">
                                <div className="font-semibold text-slate-900 truncate">
                                  {cls.name}
                                </div>
                                {sameTeacherAssign ? (
                                  <div className="mt-0.5 text-[10px] font-medium text-emerald-700 truncate">
                                    Đang dạy ({sameTeacherAssign.periodsPerWeek}t)
                                  </div>
                                ) : otherTeacherAssign ? (
                                  <div className="mt-0.5 text-[10px] text-amber-700 truncate">
                                    Đã có: {teacherMap.get(otherTeacherAssign.teacherId)?.code || 'GV khác'}
                                  </div>
                                ) : (
                                  <div className="mt-0.5 text-[10px] text-slate-400">Chưa PC môn này</div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Ghi chú + Nút Chấp nhận */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex-1 min-w-[220px]">
              <input
                value={stepForm.notes}
                onChange={(e) => setStepForm((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="Ghi chú thêm (không bắt buộc)..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-[#1E3A5F] focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3">
              {selectedClassIds.length > 0 && (
                <span className="text-xs text-slate-600">
                  Sẽ lưu <strong className="font-mono-num text-slate-900">{selectedClassIds.length}</strong> lớp (
                  <strong className="font-mono-num text-[#1E3A5F]">{selectedClassesPeriodDelta}</strong> tiết/tuần)
                </span>
              )}
              <button
                type="submit"
                disabled={saving || selectedClassIds.length === 0}
                className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-5 py-2 text-sm font-semibold text-white hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                {saving ? 'Đang lưu...' : 'Chấp nhận'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Mode tabs + filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {[
            { id: 'list', label: `Chi tiết (${bundle.assignments.length})` },
            {
              id: 'other_duties',
              label: `Nhiệm vụ khác bù tiết (${otherDuties.length}${
                teachersNeedingDuty.length > 0 ? ` · ${teachersNeedingDuty.length} GV thiếu` : ''
              })`,
            },
            { id: 'by_teacher', label: 'Tổng hợp theo Giáo viên' },
            { id: 'by_class', label: 'Tổng hợp theo Lớp' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'list' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={filterClassId}
              onChange={(e) => setFilterClassId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="all">Tất cả lớp</option>
              {sortedClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={filterTeacherId}
              onChange={(e) => setFilterTeacherId(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="all">Tất cả giáo viên</option>
              {bundle.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} – {t.fullName}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {tab === 'list' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Lớp</th>
                <th className="px-4 py-3">Môn học</th>
                <th className="px-4 py-3">Giáo viên phụ trách</th>
                <th className="px-4 py-3 text-right">Số tiết/tuần</th>
                <th className="px-4 py-3">Loại phân công</th>
                {editable && <th className="px-4 py-3 text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={editable ? 6 : 5}
                    className="px-4 py-8 text-center text-sm text-slate-500"
                  >
                    Chưa có phân công chuyên môn phù hợp với bộ lọc hiện tại.
                  </td>
                </tr>
              ) : (
                filtered.map((a) => {
                  const c = classMap.get(a.classId);
                  const s = subjectMap.get(a.subjectId);
                  const t = teacherMap.get(a.teacherId);
                  return (
                    <tr key={a.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">
                        {c?.code}
                      </td>
                      <td className="px-4 py-2.5 text-slate-900">{s?.name}</td>
                      <td className="px-4 py-2.5 text-slate-800">
                        {t ? `${t.code} – ${t.fullName}` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                        {a.periodsPerWeek}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">
                        {ASSIGNMENT_TYPE_LABELS[a.assignmentType] || a.assignmentType}
                        {a.notes ? ` · ${a.notes}` : ''}
                      </td>
                      {editable && (
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEdit(a)}
                              className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              title="Chỉnh sửa số tiết / phân công"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(a)}
                              className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                              title="Xóa phân công"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'other_duties' && (
        <div className="space-y-5">
          {editable && (
            <form
              ref={otherDutyPanelRef}
              onSubmit={handleSaveOtherDuty}
              className="rounded-lg border border-slate-200 bg-white p-5 shadow-xs space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {editingOtherDuty
                      ? 'Chỉnh sửa phân công nhiệm vụ khác'
                      : 'Phân công nhiệm vụ khác kèm ghi chú (bù tiết dạy thiếu)'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Dành cho giáo viên bộ môn / giáo viên dạy chưa đủ định mức hoặc chưa đủ 24 tiết/tuần (VD: Tổng phụ trách dạy 10/11 tiết → Trực thư viện 1 tiết; GVBM dạy 18/24 tiết → Câu lạc bộ Thể dục 6 tiết...). Nhiệm vụ khác không xếp lên lưới giờ học của lớp.
                  </p>
                </div>
                {selectedDutyTeacherRow && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                    <strong className="text-slate-900">{selectedDutyTeacherRow.teacher.fullName}</strong>: Giảng dạy{' '}
                    <span className="font-mono-num font-bold text-[#1E3A5F]">
                      {selectedDutyTeacherRow.teachingPeriods}/{selectedDutyTeacherRow.teacher.quotaPeriods}t
                    </span>
                    {selectedDutyTeacherRow.otherDutyPeriods > 0 && (
                      <>
                        {' '}+ Nhiệm vụ khác{' '}
                        <span className="font-mono-num font-bold text-emerald-700">
                          {selectedDutyTeacherRow.otherDutyPeriods}t
                        </span>
                      </>
                    )}
                    {selectedDutyTeacherRow.remainingShortfall > 0 ? (
                      <span className="ml-1.5 font-semibold text-amber-700">
                        (Còn thiếu {selectedDutyTeacherRow.remainingShortfall}t)
                      </span>
                    ) : (
                      <span className="ml-1.5 font-semibold text-emerald-700">(Đã đủ định mức)</span>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label className="block text-xs font-semibold text-slate-800">
                    1. Chọn giáo viên thiếu tiết
                  </label>
                  <select
                    value={otherDutyForm.teacherId}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      const row = teacherWorkloadRows.find((r) => r.teacher.id === nextId);
                      setOtherDutyForm((prev) => ({
                        ...prev,
                        teacherId: e.target.value,
                        equivalentPeriods: editingOtherDuty
                          ? prev.equivalentPeriods
                          : Math.max(1, row?.remainingShortfall || row?.teachingShortfall || 1),
                      }));
                    }}
                    className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
                  >
                    {teacherWorkloadRows.map((r) => {
                      const tag =
                        r.remainingShortfall > 0
                          ? `Thiếu ${r.remainingShortfall}t`
                          : r.under24
                          ? `<24t (${r.teachingPeriods}/${r.teacher.quotaPeriods}t)`
                          : 'Đủ định mức';
                      return (
                        <option key={r.teacher.id} value={r.teacher.id}>
                          {r.teacher.code} – {r.teacher.fullName} ({r.teachingPeriods}/{r.teacher.quotaPeriods}t · {tag})
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="md:col-span-4">
                  <label className="block text-xs font-semibold text-slate-800">
                    2. Nhiệm vụ khác do BGH phân công
                  </label>
                  <input
                    value={otherDutyForm.dutyName}
                    onChange={(e) => setOtherDutyForm((prev) => ({ ...prev, dutyName: e.target.value }))}
                    placeholder="VD: Trực thư viện, Câu lạc bộ Thể dục..."
                    className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#1E3A5F] focus:outline-none"
                    required
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-800">
                    3. Số tiết quy đổi / tuần
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={otherDutyForm.equivalentPeriods}
                    onChange={(e) =>
                      setOtherDutyForm((prev) => ({
                        ...prev,
                        equivalentPeriods: Math.max(1, Math.min(24, Number(e.target.value) || 1)),
                      }))
                    }
                    className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num focus:border-[#1E3A5F] focus:outline-none"
                    required
                  />
                </div>

                <div className="md:col-span-2 flex items-end gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-[#1E3A5F] px-3 py-2 text-sm font-semibold text-white hover:bg-[#162d4a] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    {saving ? 'Đang lưu...' : editingOtherDuty ? 'Cập nhật' : 'Giao nhiệm vụ'}
                  </button>
                  {editingOtherDuty && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingOtherDuty(null);
                        setOtherDutyForm((prev) => ({ ...prev, dutyName: '', notes: '' }));
                      }}
                      className="rounded-md border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Hủy
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">Gợi ý nhanh:</span>
                  {OTHER_DUTY_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setOtherDutyForm((prev) => ({ ...prev, dutyName: s }))}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:border-[#1E3A5F] hover:bg-[#1E3A5F]/5"
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    4. Ghi chú phân công của Ban giám hiệu
                  </label>
                  <input
                    value={otherDutyForm.notes}
                    onChange={(e) => setOtherDutyForm((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="VD: Tổng phụ trách dạy 10/11 tiết, thiếu 1 tiết phân công trực thư viện; hoặc GVBM thiếu 6 tiết mở CLB Thể dục..."
                    className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-[#1E3A5F] focus:outline-none"
                  />
                </div>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-700">
              Theo dõi & phân công nhiệm vụ khác cho giáo viên thiếu tiết ({displayedDutyRows.length} giáo viên)
            </div>
            <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white p-1 text-xs">
              {[
                { id: 'shortfall', label: 'GV thiếu định mức / Đã giao NV' },
                { id: 'gvbm_under24', label: 'GVBM dạy < 24 tiết/tuần' },
                { id: 'all', label: `Tất cả GV (${bundle.teachers.length})` },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDutyScopeFilter(opt.id as typeof dutyScopeFilter)}
                  className={`rounded px-2.5 py-1 font-medium ${
                    dutyScopeFilter === opt.id
                      ? 'bg-[#1E3A5F] text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3">Giáo viên</th>
                  <th className="px-4 py-3 text-right">Định mức</th>
                  <th className="px-4 py-3 text-right">Đã dạy</th>
                  <th className="px-4 py-3 text-right">Thiếu dạy</th>
                  <th className="px-4 py-3">Nhiệm vụ khác được BGH giao & Ghi chú</th>
                  <th className="px-4 py-3 text-right">Tổng quy đổi</th>
                  <th className="px-4 py-3 text-right">Trạng thái</th>
                  {editable && <th className="px-4 py-3 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedDutyRows.length === 0 ? (
                  <tr>
                    <td colSpan={editable ? 8 : 7} className="px-4 py-8 text-center text-xs text-slate-500">
                      Không có giáo viên nào trong bộ lọc hiện tại.
                    </td>
                  </tr>
                ) : (
                  displayedDutyRows.map((row) => {
                    const t = row.teacher;
                    const diffAfterDuty = row.totalPeriods - t.quotaPeriods;
                    return (
                      <tr key={t.id} className="hover:bg-slate-50 align-top">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">
                            <span className="font-mono-num text-[#1E3A5F] mr-1.5">{t.code}</span>
                            {t.fullName}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {t.position} · {t.roles.join(' · ')}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                          <div>{t.quotaPeriods}t</div>
                          {t.quotaPeriods < PRIMARY_STANDARD_QUOTA && (
                            <div className="text-[10px] text-slate-400">Chuẩn {PRIMARY_STANDARD_QUOTA}t</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900">
                          {row.teachingPeriods}t
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono-num text-xs font-semibold ${
                            row.teachingShortfall > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {row.teachingShortfall > 0 ? `Thiếu ${row.teachingShortfall}t` : 'Đủ'}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {row.dutyList.length === 0 ? (
                            <span className="text-slate-400 italic">Chưa phân công nhiệm vụ khác</span>
                          ) : (
                            <div className="space-y-1.5">
                              {row.dutyList.map((d) => (
                                <div
                                  key={d.id}
                                  className="flex items-start justify-between gap-2 rounded border border-slate-200 bg-slate-50/70 px-2.5 py-1.5"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900">
                                      {d.dutyName}{' '}
                                      <span className="font-mono-num text-[#1E3A5F]">
                                        (+{d.equivalentPeriods}t)
                                      </span>
                                    </div>
                                    {d.notes && (
                                      <div className="mt-0.5 text-[11px] text-slate-600">
                                        Ghi chú: {d.notes}
                                      </div>
                                    )}
                                  </div>
                                  {editable && (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => openEditOtherDuty(d)}
                                        className="rounded p-1 text-slate-500 hover:bg-white hover:text-slate-900"
                                        title="Sửa nhiệm vụ khác"
                                      >
                                        <Pencil className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setDeleteOtherDutyTarget(d)}
                                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                        title="Xóa nhiệm vụ khác"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                          <div>{row.totalPeriods}t</div>
                          {row.otherDutyPeriods > 0 && (
                            <div className="text-[10px] font-normal text-slate-500">
                              {row.teachingPeriods} + {row.otherDutyPeriods}
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-4 py-3 text-right text-xs font-semibold ${
                            diffAfterDuty === 0
                              ? 'text-emerald-700'
                              : diffAfterDuty > 0
                              ? 'text-blue-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {diffAfterDuty === 0
                            ? 'Đủ định mức'
                            : diffAfterDuty > 0
                            ? `Vượt +${diffAfterDuty}t`
                            : `Còn thiếu ${-diffAfterDuty}t`}
                        </td>
                        {editable && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => focusOtherDutyFormForTeacher(t.id)}
                              className="rounded bg-[#1E3A5F] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#162d4a] whitespace-nowrap"
                            >
                              + Giao NV khác
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'by_teacher' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Mã GV</th>
                <th className="px-4 py-3">Họ và tên</th>
                <th className="px-4 py-3">Vai trò</th>
                <th className="px-4 py-3 text-right">Định mức</th>
                <th className="px-4 py-3 text-right">Tiết giảng dạy</th>
                <th className="px-4 py-3">Nhiệm vụ khác bù tiết</th>
                <th className="px-4 py-3 text-right">Chênh lệch</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {teacherWorkloadRows.map((row) => {
                const t = row.teacher;
                const totalTeaching = row.teachingPeriods;
                const totalAll = row.totalPeriods;
                const diff = totalAll - t.quotaPeriods;
                const breakdown = calculateTeacherQuotaBreakdown({
                  roles: t.roles,
                  position: t.position,
                  baseQuotaPeriods: t.baseQuotaPeriods ?? PRIMARY_STANDARD_QUOTA,
                  dutyReductions: t.dutyReductions ?? [],
                });
                return (
                  <tr key={t.id} className="hover:bg-slate-50 align-top">
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">
                      {t.code}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{t.fullName}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      <div>{t.roles.join(' · ')}</div>
                      {breakdown.customItems.length > 0 && (
                        <div className="mt-0.5 text-[11px] text-[#1E3A5F]">
                          {breakdown.customItems
                            .map((d) => `${d.title} (-${d.periodsReduced}t)`)
                            .join('; ')}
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
                      <div>{totalTeaching}</div>
                      {row.otherDutyPeriods > 0 && (
                        <div className="text-[11px] font-normal text-emerald-700">
                          Tổng: {totalAll}t
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">
                      {row.dutyList.length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <div className="space-y-1">
                          {row.dutyList.map((d) => (
                            <div key={d.id}>
                              <span className="font-medium text-slate-900">{d.dutyName}</span>{' '}
                              <span className="font-mono-num text-[#1E3A5F]">(+{d.equivalentPeriods}t)</span>
                              {d.notes && (
                                <div className="text-[11px] text-slate-500">{d.notes}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono-num text-xs font-semibold ${
                        diff > 0 ? 'text-amber-700' : diff < 0 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {diff > 0 ? `+${diff} vượt` : diff === 0 ? 'Đủ chuẩn' : `Thiếu ${-diff}t`}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setFilterTeacherId(String(t.id));
                            setFilterClassId('all');
                            setTab('list');
                          }}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {editable ? 'Xem & sửa' : 'Xem chi tiết'}
                        </button>
                        {editable && (
                          <>
                            <button
                              type="button"
                              onClick={() => focusStepFormForTeacher(t.id)}
                              className="rounded bg-[#1E3A5F] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#162d4a] whitespace-nowrap"
                            >
                              + Giao tiết
                            </button>
                            {(row.teachingShortfall > 0 || row.under24) && (
                              <button
                                type="button"
                                onClick={() => focusOtherDutyFormForTeacher(t.id)}
                                className="rounded border border-[#1E3A5F] bg-white px-2.5 py-1 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/5 whitespace-nowrap"
                              >
                                + NV khác
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'by_class' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Lớp</th>
                <th className="px-4 py-3 text-right">Khối</th>
                <th className="px-4 py-3 text-right">Định mức khối</th>
                <th className="px-4 py-3 text-right">Đã phân công</th>
                <th className="px-4 py-3 text-right">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedClasses.map((c) => {
                const reqSum = bundle.requirements
                  .filter((r) => r.grade === c.grade)
                  .reduce((s, r) => s + r.periodsPerWeek, 0);
                const assignSum = bundle.assignments
                  .filter((a) => a.classId === c.id)
                  .reduce((s, a) => s + a.periodsPerWeek, 0);
                const diff = assignSum - reqSum;
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                      Khối {c.grade}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">{reqSum}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold text-slate-900">
                      {assignSum}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right text-xs font-medium ${
                        diff === 0 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {diff === 0 ? 'Khớp định mức' : diff < 0 ? `Thiếu ${-diff} tiết` : `Thừa ${diff} tiết`}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setFilterClassId(String(c.id));
                          setFilterTeacherId('all');
                          setTab('list');
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {editable ? 'Xem & sửa' : 'Xem chi tiết'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit single assignment modal (for updating periodsPerWeek or details later) */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleUpdateSingle}
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                Chỉnh sửa phân công chuyên môn
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">1. Giáo viên</label>
                <select
                  value={editForm.teacherId}
                  onChange={(e) => setEditForm({ ...editForm, teacherId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {bundle.teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} – {t.fullName} ({t.position})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">2. Môn dạy</label>
                <select
                  value={editForm.subjectId}
                  onChange={(e) => setEditForm({ ...editForm, subjectId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {bundle.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">3. Số tiết / tuần</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={editForm.periodsPerWeek}
                  onChange={(e) =>
                    setEditForm({ ...editForm, periodsPerWeek: Number(e.target.value) })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">4. Loại phân công</label>
                <select
                  value={editForm.assignmentType}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      assignmentType: e.target.value as TeachingAssignment['assignmentType'],
                    })
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {Object.entries(ASSIGNMENT_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">5. Lớp học</label>
                <select
                  value={editForm.classId}
                  onChange={(e) => setEditForm({ ...editForm, classId: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {sortedClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700">Ghi chú</label>
                <input
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] disabled:opacity-50"
              >
                {saving ? 'Đang lưu...' : 'Chấp nhận'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa bản ghi phân công chuyên môn?"
        description={
          deleteTarget
            ? `Bạn sắp xóa phân công môn ${subjectMap.get(deleteTarget.subjectId)?.name || ''} (${deleteTarget.periodsPerWeek} tiết/tuần) lớp ${classMap.get(deleteTarget.classId)?.name || ''} của giáo viên ${teacherMap.get(deleteTarget.teacherId)?.fullName || ''}.`
            : ''
        }
        confirmLabel="Xóa phân công"
        danger
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteOtherDutyTarget)}
        title="Xóa phân công nhiệm vụ khác?"
        description={
          deleteOtherDutyTarget
            ? `Bạn sắp xóa nhiệm vụ "${deleteOtherDutyTarget.dutyName}" (+${deleteOtherDutyTarget.equivalentPeriods} tiết/tuần) của giáo viên ${teacherMap.get(deleteOtherDutyTarget.teacherId)?.fullName || ''}.`
            : ''
        }
        confirmLabel="Xóa nhiệm vụ"
        danger
        loading={saving}
        onConfirm={handleDeleteOtherDuty}
        onCancel={() => setDeleteOtherDutyTarget(null)}
      />
    </div>
  );
};

// =========================================================================
// SCREEN 7: QUẢN LÝ PHÒNG HỌC
// =========================================================================
export const RoomsView: React.FC<BaseViewProps> = ({ bundle, user, onRefresh, onNotify }) => {
  const editable = canEditData(user.role) && bundle.schoolYear.status !== 'locked';
  const [typeFilter, setTypeFilter] = useState('all');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Room | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    code: '',
    name: '',
    roomType: 'homeroom' as Room['roomType'],
    capacity: 40,
    status: 'active' as Room['status'],
    notes: '',
  });

  const filtered = bundle.rooms.filter((r) => typeFilter === 'all' || r.roomType === typeFilter);
  const classByRoom = new Map(
    bundle.classes.filter((c) => c.homeroomRoomId).map((c) => [c.homeroomRoomId!, c.name])
  );

  const openNew = () => {
    setEditing(null);
    setForm({ code: '', name: '', roomType: 'homeroom', capacity: 40, status: 'active', notes: '' });
    setShowModal(true);
  };

  const openEdit = (r: Room) => {
    setEditing(r);
    setForm({
      code: r.code,
      name: r.name,
      roomType: r.roomType,
      capacity: r.capacity,
      status: r.status,
      notes: r.notes || '',
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing
        ? `/api/school-years/${bundle.schoolYear.id}/rooms/${editing.id}`
        : `/api/school-years/${bundle.schoolYear.id}/rooms`;
      await apiRequest(url, { method: editing ? 'PUT' : 'POST', body: form });
      await onRefresh();
      setShowModal(false);
      onNotify(editing ? 'Đã cập nhật phòng học.' : 'Đã thêm phòng học mới.');
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiRequest(`/api/school-years/${bundle.schoolYear.id}/rooms/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      await onRefresh();
      setDeleteTarget(null);
      onNotify(`Đã xóa phòng ${deleteTarget.code}.`);
    } catch (err: unknown) {
      onNotify((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Quản lý Phòng học & Phòng chức năng</h1>
          <p className="mt-1 text-sm text-slate-600">
            Quản lý phòng của GVCN theo từng lớp và phòng chức năng (Tin học, Ngoại ngữ, Âm nhạc, Mỹ thuật, Sân Thể dục).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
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
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileText className="h-4 w-4 text-[#1E3A5F]" />
            Hướng dẫn đánh mã phòng (.docx)
          </button>
          {editable && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162d4a] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Thêm phòng học
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="all">Tất cả loại phòng ({bundle.rooms.length})</option>
          {Object.entries(ROOM_TYPE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Mã phòng</th>
              <th className="px-4 py-3">Tên phòng</th>
              <th className="px-4 py-3">Loại phòng</th>
              <th className="px-4 py-3">Lớp sử dụng chính</th>
              <th className="px-4 py-3 text-right">Sức chứa</th>
              <th className="px-4 py-3">Trạng thái</th>
              {editable && <th className="px-4 py-3 text-right">Thao tác</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-mono-num font-semibold text-slate-900">{r.code}</td>
                <td className="px-4 py-2.5 font-medium text-slate-900">{r.name}</td>
                <td className="px-4 py-2.5 text-xs text-slate-600">
                  {ROOM_TYPE_LABELS[r.roomType]}
                </td>
                <td className="px-4 py-2.5 text-xs text-slate-700">
                  {classByRoom.get(r.id) || (r.roomType === 'homeroom' ? 'Chưa gán' : 'Dùng chung chuyên biệt')}
                </td>
                <td className="px-4 py-2.5 text-right font-mono-num text-slate-700">
                  {r.capacity}
                </td>
                <td className="px-4 py-2.5 text-xs font-medium">
                  {r.status === 'active' ? (
                    <span className="text-emerald-700">Đang hoạt động</span>
                  ) : (
                    <span className="text-amber-700">Đang bảo trì</span>
                  )}
                </td>
                {editable && (
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(r)}
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        title="Chỉnh sửa"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(r)}
                        className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                        title="Xóa phòng"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-lg"
          >
            <h2 className="text-lg font-bold text-slate-900">
              {editing ? `Cập nhật ${editing.code}` : 'Thêm phòng học'}
            </h2>
            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Mã phòng *</label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Tên phòng *</label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Loại phòng</label>
                  <select
                    value={form.roomType}
                    onChange={(e) => setForm({ ...form, roomType: e.target.value as Room['roomType'] })}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {Object.entries(ROOM_TYPE_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Sức chứa</label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono-num"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Trạng thái</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as Room['status'] })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="active">Đang hoạt động</option>
                  <option value="maintenance">Đang bảo trì</option>
                </select>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                Lưu phòng
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Xóa phòng ${deleteTarget?.code}?`}
        description={
          deleteTarget && classByRoom.get(deleteTarget.id)
            ? `Phòng ${deleteTarget.code} (${deleteTarget.name}) đang được gán làm phòng chính cho ${classByRoom.get(deleteTarget.id)}. Khi xóa, lớp sẽ được gỡ gán phòng chính và các tiết TKB gắn phòng này sẽ bỏ liên kết phòng.`
            : `Bạn sắp xóa phòng ${deleteTarget?.code} (${deleteTarget?.name}) khỏi năm học hiện tại. Thao tác này không thể hoàn tác.`
        }
        confirmLabel="Xóa phòng"
        danger
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
