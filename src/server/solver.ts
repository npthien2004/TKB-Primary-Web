import type {
  SatelliteCampusRule,
  SolverDiagnostics,
  SolverErrorDetail,
  TeacherConstraintRule,
  TeacherDutyReduction,
} from '../db/schema.ts';
import {
  calculateTeacherQuotaBreakdown,
  TEACHER_MAX_AFTERNOON_PERIODS,
  TEACHER_MAX_MORNING_PERIODS,
  TEACHER_MAX_PERIODS_PER_DAY,
} from '../lib/quotaRules.ts';

export interface SolverTeacher {
  id: number;
  code: string;
  fullName: string;
  department: string;
  position: string;
  roles: string[];
  capableSubjects: string[];
  baseQuotaPeriods?: number;
  quotaPeriods: number;
  dutyReductions?: TeacherDutyReduction[];
  maxConsecutive: number;
  unavailableSlotKeys: string[];
  teacherConstraints?: TeacherConstraintRule | null;
  status: string;
}

export interface SolverRoom {
  id: number;
  code: string;
  name: string;
  roomType: string;
  capacity: number;
  status: string;
}

export interface SolverClass {
  id: number;
  code: string;
  name: string;
  grade: number;
  studentCount: number;
  homeroomTeacherId: number | null;
  homeroomRoomId: number | null;
  campusType?: string;
  campusName?: string;
  satelliteRule?: SatelliteCampusRule | null;
}

export interface SolverSubject {
  id: number;
  code: string;
  name: string;
  subjectType: string;
  allowedSession: string;
  preferredSession: string;
  maxPerDay: number;
  allowConsecutive: boolean;
  maxConsecutive: number;
  requiredRoomType: string;
  allowHomeroomFallback?: boolean;
  avoidLastPeriod: boolean;
  colorHex?: string;
}

export function canSubjectUseHomeroomFallback(
  subj?: Pick<SolverSubject, 'requiredRoomType' | 'allowHomeroomFallback'> | null
): boolean {
  if (!subj || subj.requiredRoomType === 'homeroom') return false;
  if (typeof subj.allowHomeroomFallback === 'boolean') return subj.allowHomeroomFallback;
  return subj.requiredRoomType !== 'it';
}

export interface SolverRequirement {
  grade: number;
  subjectId: number;
  periodsPerWeek: number;
}

export interface SolverAssignment {
  id: number;
  teacherId: number;
  subjectId: number;
  classId: number;
  periodsPerWeek: number;
  assignmentType: string;
}

export interface SolverTimeSlot {
  id: number;
  dayOfWeek: number;
  session: string; // 'morning' | 'afternoon'
  periodNumber: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
  label: string | null;
}

export interface SolverConstraint {
  code: string;
  name: string;
  constraintType: string;
  weight: number;
  isEnabled: boolean;
}

export interface SolverLockedSlot {
  id: number;
  classId: number;
  subjectId: number;
  teacherId: number;
  roomId: number | null;
  timeSlotId: number;
  lockLevel: string;
  reason: string;
}

export interface SolverInput {
  teachers: SolverTeacher[];
  rooms: SolverRoom[];
  classes: SolverClass[];
  subjects: SolverSubject[];
  requirements: SolverRequirement[];
  assignments: SolverAssignment[];
  timeSlots: SolverTimeSlot[];
  constraints: SolverConstraint[];
  lockedSlots: SolverLockedSlot[];
}

export interface PlacedEntry {
  classId: number;
  subjectId: number;
  teacherId: number;
  roomId: number | null;
  timeSlotId: number;
  isLocked: boolean;
  lockLevel: 'none' | 'soft' | 'hard';
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  category: string;
  message: string;
  detail?: string;
  solution?: string;
}

export function getSolutionForIssue(issue: {
  code: string;
  category?: string;
  message?: string;
  detail?: string;
}): string {
  const code = (issue.code || '').toUpperCase();
  const msg = issue.message || '';
  switch (code) {
    case 'HC01':
      if (msg.includes('trùng 2 lớp')) {
        return 'Vào mục "Tiết khóa cứng" hoặc kiểm tra phân công của giáo viên này để gỡ trùng lịch tại cùng một tiết học.';
      }
      return 'Vào mục "Giáo viên" → chỉnh sửa lịch nghỉ/buổi không thể dạy hoặc giảm bớt số tiết trong "Phân công chuyên môn" của giáo viên này.';
    case 'HC02':
      return 'Kiểm tra lại "Tiết khóa cứng" và "Phân công chuyên môn" của lớp này để không có 2 môn xếp vào cùng một tiết.';
    case 'HC03':
      return 'Vào mục "Phòng học" để bổ sung thêm phòng chức năng đang hoạt động, hoặc vào mục "Môn học" bật tùy chọn "Thiếu phòng chức năng thì GV đến phòng của GVCN dạy" (nếu môn cho phép), hoặc giảm số tiết phân công cùng loại phòng.';
    case 'HC04':
      return 'Vào mục "Phân công chuyên môn" để kiểm tra lại danh sách phân công và đảm bảo số tiết/tuần lớn hơn 0 và khớp với định mức của từng lớp.';
    case 'HC05':
      return 'Vào mục "Giáo viên" để kích hoạt lại trạng thái "Đang giảng dạy", hoặc vào "Phân công chuyên môn" đổi sang giáo viên đang hoạt động (hoặc xóa bản ghi lỗi).';
    case 'HC06':
      return 'Vào mục "Khung thời gian" và đảm bảo mỗi buổi sáng chỉ kích hoạt tối đa 4 tiết; đồng thời kiểm tra phân công/tiết khóa của giáo viên không vượt 4 tiết buổi sáng.';
    case 'HC07':
      return 'Vào mục "Khung thời gian" và đảm bảo mỗi buổi chiều chỉ kích hoạt tối đa 3 tiết; đồng thời kiểm tra phân công/tiết khóa của giáo viên không vượt 3 tiết buổi chiều.';
    case 'HC08':
      return 'Vào mục "Khung thời gian" để bật thêm các tiết học trong tuần, hoặc giảm tổng số tiết phân công của lớp trong mục "Phân công chuyên môn".';
    case 'HC10':
      return 'Vào mục "Tiết khóa cứng" để điều chỉnh hoặc xóa các tiết khóa bị trùng giáo viên/lớp/phòng, nằm vào khung giờ tắt, trùng lịch nghỉ GV hoặc vượt số tiết phân công.';
    case 'HC11':
      if (msg.includes('phòng chính của nhiều lớp')) {
        return 'Vào mục "Lớp học" và gán cho mỗi lớp một phòng của GVCN riêng biệt (1 phòng chỉ làm phòng chính cho 1 lớp).';
      }
      if (msg.includes('phòng của GVCN')) {
        return 'Vào mục "Phòng học" tạo phòng của GVCN (homeroom) rồi vào mục "Lớp học" gán phòng đó cho lớp còn thiếu.';
      }
      return 'Vào mục "Phòng học" thêm phòng chức năng tương ứng đang hoạt động, hoặc vào mục "Môn học" cho phép dạy dự phòng tại phòng của GVCN.';
    case 'HC12':
      return 'Vào mục "Phòng học" đổi trạng thái phòng sang "Hoạt động", hoặc vào mục "Lớp học" đổi sang phòng của GVCN khác đang hoạt động.';
    case 'HC17':
      return 'Vào mục "Lớp học" → cấu hình lớp điểm lẻ để đổi buổi sang điểm chính / bật dự phòng Chiều Thứ 6 (tuần chẵn), kiểm tra phân công đủ 2 tiết Tin học và lịch dạy giáo viên môn Tin học / môn kèm theo.';
    case 'HC18':
      return 'Vào mục "Giáo viên" → Ràng buộc riêng để tăng "Số tiết tối đa/ngày" hoặc gỡ bớt ngày/buổi nghỉ; hoặc giảm bớt số tiết phân công của giáo viên này.';
    case 'HC19':
      return 'Vào mục "Phân công chuyên môn" và "Khung thời gian" để đảm bảo tổng tiết mỗi lớp đủ 4 tiết/buổi sáng và 3 tiết/buổi chiều (trừ Chiều Thứ 6 học 2 tiết Tin học rồi về); kiểm tra lại các tiết khóa cứng hoặc lịch nghỉ của giáo viên gây kẹt ghép buổi.';
    case 'HR01':
      return 'Vào mục "Lớp học" → sửa lớp để chọn Giáo viên chủ nhiệm tương ứng.';
    case 'HR02':
      return 'Vào mục "Lớp học" và phân lại Giáo viên chủ nhiệm sao cho mỗi giáo viên chỉ chủ nhiệm tối đa 1 lớp trong năm học.';
    case 'CAP01':
      return 'Vào mục "Giáo viên" để bổ sung môn học này vào danh sách môn năng lực của giáo viên, hoặc đổi sang giáo viên có chuyên môn phù hợp tại mục "Phân công chuyên môn".';
    case 'TC_DAYS':
      return 'Vào mục "Giáo viên" → Ràng buộc riêng tăng "Số ngày dạy tối đa/tuần" hoặc giảm tổng số tiết phân công của giáo viên này.';
    case 'QUOTA':
      return 'Vào mục "Phân công chuyên môn" để điều chuyển bớt tiết sang giáo viên khác, hoặc kiểm tra lại định mức/chế độ giảm trừ tại mục "Giáo viên".';
    case 'ROOM_FALLBACK':
      return 'Không bắt buộc sửa. Nếu muốn đủ phòng chuyên biệt, vào mục "Phòng học" bổ sung thêm phòng chức năng; nếu giữ nguyên, giáo viên có thể dạy tại phòng của GVCN và tự thỏa thuận đổi phòng trên lưới TKB.';
    case 'REQ_MISSING':
      return 'Vào mục "Phân công chuyên môn" để giao bổ sung đủ số tiết còn thiếu cho lớp và môn này.';
    case 'REQ_EXCESS':
      return 'Vào mục "Phân công chuyên môn" để giảm bớt số tiết bị dư hoặc cập nhật lại định mức tiết của khối tại mục "Môn học".';
    default:
      return issue.detail || 'Kiểm tra lại dữ liệu Phân công chuyên môn, Ràng buộc giáo viên, Phòng học và Tiết khóa cứng rồi chạy lại.';
  }
}

export function buildErrorDetailsFromViolations(violations: string[]): SolverErrorDetail[] {
  return violations.map((msg) => {
    const match = msg.match(/^([A-Z0-9_]+)\s*:/);
    const code = match ? match[1] : 'SOLVER_ERR';
    const categoryMap: Record<string, string> = {
      HC01: 'Xung đột giáo viên',
      HC02: 'Xung đột lớp học',
      HC03: 'Xung đột phòng học',
      HC04: 'Thiếu / sai số tiết phân công',
      HC06: 'Quá tải buổi sáng GV',
      HC07: 'Quá tải buổi chiều GV',
      HC08: 'Khung thời gian không hợp lệ',
      HC10: 'Tiết khóa cứng',
      HC17: 'Quy tắc lớp điểm lẻ ra điểm chính',
      HC18: 'Giới hạn số tiết/ngày GV',
      HC19: 'Đủ 4 tiết sáng / 3 tiết chiều & Chiều T6 Tin học',
    };
    return {
      code,
      severity: 'error',
      category: categoryMap[code] || 'Ràng buộc xếp lịch',
      message: msg,
      solution: getSolutionForIssue({ code, message: msg }),
    };
  });
}

export interface ValidationReport {
  isValid: boolean;
  errorCount: number;
  warningCount: number;
  issues: ValidationIssue[];
  summary: {
    activeSlots: number;
    morningSlots: number;
    afternoonSlots: number;
    totalTeachers: number;
    totalClasses: number;
    totalRooms: number;
    totalAssignedPeriods: number;
    totalLockedHard: number;
  };
}

export function slotKey(s: { dayOfWeek: number; session: string; periodNumber: number }): string {
  return `${s.dayOfWeek}-${s.session}-${s.periodNumber}`;
}

export function buildGvbmTeacherIdSet(
  classes: { homeroomTeacherId?: number | null }[],
  teachers: { id: number; roles?: string[] | null }[]
): Set<number> {
  const hrIds = new Set<number>();
  for (const c of classes) {
    if (c.homeroomTeacherId) hrIds.add(c.homeroomTeacherId);
  }
  for (const t of teachers) {
    if ((t.roles || []).some((r) => r.trim().toUpperCase() === 'GVCN')) {
      hrIds.add(t.id);
    }
  }
  const gvbmIds = new Set<number>();
  for (const t of teachers) {
    if (!hrIds.has(t.id)) gvbmIds.add(t.id);
  }
  return gvbmIds;
}

interface SessionPeriodItem {
  p: number;
  subjectId: number;
  grade: number;
}

function evaluateGvbmSessionMetrics(
  items: SessionPeriodItem[],
  session: 'morning' | 'afternoon',
  teacherWeeklyTotal: number
): {
  gaps: number;
  startOffset: number;
  shortBlockPenalty: number;
  cohesionPenalty: number;
  isShortBlock: boolean;
  isMixedGroup: boolean;
} {
  const sorted = [...items].sort((a, b) => a.p - b.p);
  const cnt = sorted.length;
  const minP = sorted[0].p;
  const maxP = sorted[cnt - 1].p;
  const gaps = maxP - minP + 1 - cnt;
  const startOffset = minP - 1;

  let shortBlockPenalty = 0;
  let isShortBlock = false;
  if (session === 'morning') {
    if (cnt === 1 && teacherWeeklyTotal >= 3) {
      shortBlockPenalty = 165;
      isShortBlock = true;
    } else if (cnt === 2 && teacherWeeklyTotal >= 3) {
      shortBlockPenalty = 80;
      isShortBlock = true;
    }
  } else {
    if (cnt === 1 && teacherWeeklyTotal >= 2) {
      shortBlockPenalty = 125;
      isShortBlock = true;
    }
  }

  let cohesionPenalty = 0;
  let isMixedGroup = false;
  if (cnt >= 2) {
    const subjSet = new Set<number>();
    const gradeSet = new Set<number>();
    const pairSet = new Set<string>();
    let adjacentSwitches = 0;
    for (let i = 0; i < cnt; i++) {
      subjSet.add(sorted[i].subjectId);
      gradeSet.add(sorted[i].grade);
      pairSet.add(`${sorted[i].subjectId}:${sorted[i].grade}`);
      if (
        i > 0 &&
        (sorted[i].subjectId !== sorted[i - 1].subjectId || sorted[i].grade !== sorted[i - 1].grade)
      ) {
        adjacentSwitches++;
      }
    }
    if (pairSet.size > 1) {
      isMixedGroup = true;
      cohesionPenalty =
        (subjSet.size - 1) * 90 +
        (gradeSet.size - 1) * 70 +
        (pairSet.size - 1) * 55 +
        adjacentSwitches * 35;
    }
  }

  return {
    gaps,
    startOffset,
    shortBlockPenalty,
    cohesionPenalty,
    isShortBlock,
    isMixedGroup,
  };
}

export function normalizeTeacherConstraints(tc?: TeacherConstraintRule | null): TeacherConstraintRule {
  return {
    blockedDays: Array.isArray(tc?.blockedDays)
      ? Array.from(new Set(tc.blockedDays.filter((d) => Number.isInteger(d) && d >= 2 && d <= 6)))
      : [],
    blockedSessions: Array.isArray(tc?.blockedSessions)
      ? Array.from(new Set(tc.blockedSessions.filter((s) => typeof s === 'string' && s.includes('-'))))
      : [],
    compactDays: Boolean(tc?.compactDays),
    maxTeachingDays:
      typeof tc?.maxTeachingDays === 'number' && tc.maxTeachingDays >= 1 && tc.maxTeachingDays <= 5
        ? tc.maxTeachingDays
        : null,
    maxPeriodsPerDay:
      typeof tc?.maxPeriodsPerDay === 'number' && tc.maxPeriodsPerDay >= 1 && tc.maxPeriodsPerDay <= 7
        ? tc.maxPeriodsPerDay
        : null,
  };
}

export function getTeacherBlockedSlotSet(
  teacher: SolverTeacher,
  slots: SolverTimeSlot[]
): Set<string> {
  const blocked = new Set<string>(teacher.unavailableSlotKeys || []);
  const tc = normalizeTeacherConstraints(teacher.teacherConstraints);
  const blockedDaySet = new Set(tc.blockedDays);
  const blockedSessionSet = new Set(tc.blockedSessions);
  for (const sl of slots) {
    if (blockedDaySet.has(sl.dayOfWeek) || blockedSessionSet.has(`${sl.dayOfWeek}-${sl.session}`)) {
      blocked.add(slotKey(sl));
    }
  }
  return blocked;
}

export function getActiveSatelliteRule(cls?: SolverClass | null): SatelliteCampusRule | null {
  if (!cls || cls.campusType !== 'satellite' || !cls.satelliteRule || !cls.satelliteRule.enabled) {
    return null;
  }
  const r = cls.satelliteRule;
  const parsedVisitDay =
    Number.isInteger(r.visitDay) && (r.visitDay === 0 || (r.visitDay >= 2 && r.visitDay <= 6))
      ? r.visitDay
      : 3;
  return {
    enabled: true,
    visitDay: parsedVisitDay,
    visitSession: r.visitSession === 'afternoon' ? 'afternoon' : 'morning',
    weekParity: r.weekParity === 'even' || r.weekParity === 'odd' ? r.weekParity : 'all',
    primarySubjectCode: String(r.primarySubjectCode || 'TIN').trim().toUpperCase(),
    allowDoubleConsecutive: Boolean(r.allowDoubleConsecutive),
    consecutivePeriods:
      Number.isInteger(r.consecutivePeriods) && r.consecutivePeriods >= 1 && r.consecutivePeriods <= 3
        ? r.consecutivePeriods
        : 2,
    companionSubjectCodes: Array.isArray(r.companionSubjectCodes)
      ? Array.from(new Set(r.companionSubjectCodes.map((c) => String(c).trim().toUpperCase()).filter(Boolean)))
      : [],
    allowFridayAfternoonFallback: r.allowFridayAfternoonFallback !== false,
  };
}

export function isMonAmToFriAmSlot(sl: Pick<SolverTimeSlot, 'dayOfWeek' | 'session'>): boolean {
  return (sl.dayOfWeek >= 2 && sl.dayOfWeek <= 5) || (sl.dayOfWeek === 6 && sl.session === 'morning');
}

export function isFridayAfternoonSlot(sl: Pick<SolverTimeSlot, 'dayOfWeek' | 'session'>): boolean {
  return sl.dayOfWeek === 6 && sl.session === 'afternoon';
}

export function isSatelliteFridayFallbackSlot(
  satRule: SatelliteCampusRule | null | undefined,
  subjCode: string | null | undefined,
  sl: Pick<SolverTimeSlot, 'dayOfWeek' | 'session' | 'periodNumber'> | null | undefined
): boolean {
  if (!satRule || satRule.allowFridayAfternoonFallback === false || !sl || !subjCode) return false;
  const maxFallbackPeriods = Math.max(2, satRule.consecutivePeriods || 2);
  return (
    isFridayAfternoonSlot(sl) &&
    sl.periodNumber >= 1 &&
    sl.periodNumber <= maxFallbackPeriods &&
    subjCode.trim().toUpperCase() === satRule.primarySubjectCode
  );
}

export function isSatellitePreferredVisitSlot(
  satRule: SatelliteCampusRule,
  sl: Pick<SolverTimeSlot, 'dayOfWeek' | 'session'>
): boolean {
  if (satRule.visitDay === 0) return isMonAmToFriAmSlot(sl);
  return sl.dayOfWeek === satRule.visitDay && sl.session === satRule.visitSession;
}

export function isSatellitePrimarySlotAllowed(
  satRule: SatelliteCampusRule,
  subjCode: string,
  sl: Pick<SolverTimeSlot, 'dayOfWeek' | 'session' | 'periodNumber'>
): boolean {
  if (subjCode.trim().toUpperCase() !== satRule.primarySubjectCode) return true;
  if (satRule.visitDay === 6 && satRule.visitSession === 'afternoon') {
    const maxPeriods = Math.max(2, satRule.consecutivePeriods || 2);
    return isFridayAfternoonSlot(sl) && sl.periodNumber >= 1 && sl.periodNumber <= maxPeriods;
  }
  if (isSatellitePreferredVisitSlot(satRule, sl)) return true;
  if (satRule.allowFridayAfternoonFallback !== false) {
    if (isMonAmToFriAmSlot(sl)) return true;
    if (isSatelliteFridayFallbackSlot(satRule, subjCode, sl)) return true;
  }
  return false;
}

function sessionLabelVi(session: string): string {
  return session === 'morning' ? 'Sáng' : 'Chiều';
}

export function isTinSubject(
  subj?: Pick<SolverSubject, 'code' | 'name' | 'requiredRoomType'> | null
): boolean {
  if (!subj) return false;
  const code = (subj.code || '').trim().toUpperCase();
  if (code === 'TIN') return true;
  if (subj.requiredRoomType === 'it') return true;
  const nameLower = (subj.name || '').trim().toLowerCase();
  return nameLower === 'tin học' || nameLower.startsWith('tin học ');
}

export function isTinOrSatPrimarySubject(
  subj: Pick<SolverSubject, 'code' | 'name' | 'requiredRoomType'> | null | undefined,
  satRule: SatelliteCampusRule | null | undefined
): boolean {
  if (!subj) return false;
  if (isTinSubject(subj)) return true;
  return Boolean(satRule && subj.code.trim().toUpperCase() === satRule.primarySubjectCode);
}

/**
 * Lớp điểm lẻ học Tin học theo tuần chẵn/lẻ (VD: phân công bình quân 1 tiết/tuần
 * nhưng tuần chẵn học liền 2 tiết Tiết 1–2, tuần lẻ nghỉ) sẽ chiếm đủ 2 tiết liên tiếp
 * trên lưới TKB tuần chẵn để không xếp xen môn khác hay đặt trùng giờ giáo viên.
 */
export function getSatelliteEffectiveTimetablePeriods(
  cls: Pick<SolverClass, 'campusType' | 'satelliteRule'> | null | undefined,
  subj: Pick<SolverSubject, 'code'> | null | undefined,
  assignedPeriodsPerWeek: number
): number {
  const satRule = getActiveSatelliteRule(cls as SolverClass | null | undefined);
  if (!satRule || !subj) return assignedPeriodsPerWeek;
  const codeUp = (subj.code || '').trim().toUpperCase();
  if (
    codeUp === satRule.primarySubjectCode &&
    satRule.weekParity !== 'all' &&
    satRule.allowDoubleConsecutive &&
    satRule.consecutivePeriods >= 2 &&
    assignedPeriodsPerWeek > 0 &&
    assignedPeriodsPerWeek < satRule.consecutivePeriods
  ) {
    return satRule.consecutivePeriods;
  }
  return assignedPeriodsPerWeek;
}

interface ActiveSessionMaps {
  activeMorningByDay: Map<number, number[]>;
  activeAfternoonByDay: Map<number, number[]>;
  totalActiveMorningSlots: number;
  slotByKey: Map<string, SolverTimeSlot>;
}

function buildActiveSessionMaps(timeSlots: SolverTimeSlot[]): ActiveSessionMaps {
  const activeMorningByDay = new Map<number, number[]>();
  const activeAfternoonByDay = new Map<number, number[]>();
  const slotByKey = new Map<string, SolverTimeSlot>();
  let totalActiveMorningSlots = 0;

  for (let d = 2; d <= 6; d++) {
    activeMorningByDay.set(d, []);
    activeAfternoonByDay.set(d, []);
  }
  for (const sl of timeSlots) {
    slotByKey.set(slotKey(sl), sl);
    if (!sl.isActive) continue;
    if (sl.session === 'morning') {
      activeMorningByDay.get(sl.dayOfWeek)?.push(sl.periodNumber);
      totalActiveMorningSlots++;
    } else if (sl.session === 'afternoon') {
      activeAfternoonByDay.get(sl.dayOfWeek)?.push(sl.periodNumber);
    }
  }
  for (const arr of activeMorningByDay.values()) arr.sort((a, b) => a - b);
  for (const arr of activeAfternoonByDay.values()) arr.sort((a, b) => a - b);

  return {
    activeMorningByDay,
    activeAfternoonByDay,
    totalActiveMorningSlots,
    slotByKey,
  };
}

function checkClassSessionHC19(
  cls: SolverClass,
  classEntries: PlacedEntry[],
  slotMap: Map<number, SolverTimeSlot>,
  subjectMap: Map<number, SolverSubject>,
  activeMaps: ActiveSessionMaps
): {
  violations: string[];
  gapCount: number;
  partialSessionCount: number;
  fridayTinErrors: number;
} {
  const violations: string[] = [];
  let gapCount = 0;
  let partialSessionCount = 0;
  let fridayTinErrors = 0;

  if (classEntries.length === 0) {
    return { violations, gapCount, partialSessionCount, fridayTinErrors };
  }

  const satRule = getActiveSatelliteRule(cls);
  const bySess = new Map<string, { entry: PlacedEntry; sl: SolverTimeSlot }[]>();
  for (const e of classEntries) {
    const sl = slotMap.get(e.timeSlotId);
    if (!sl) continue;
    const key = `${sl.dayOfWeek}|${sl.session}`;
    const arr = bySess.get(key) || [];
    arr.push({ entry: e, sl });
    bySess.set(key, arr);
  }

  // 1. Check Friday afternoon special Informatics rule:
  // "Riêng chiều thứ 6 lớp nào học tin học thì học 2 tiết xong rồi về mà không học tiết của môn khác."
  const friPmList = (bySess.get('6|afternoon') || []).sort(
    (a, b) => a.sl.periodNumber - b.sl.periodNumber
  );
  const hasFriPmTin = friPmList.some((x) =>
    isTinOrSatPrimarySubject(subjectMap.get(x.entry.subjectId), satRule)
  );
  if (hasFriPmTin) {
    const nonTinItems = friPmList.filter(
      (x) => !isTinOrSatPrimarySubject(subjectMap.get(x.entry.subjectId), satRule)
    );
    if (nonTinItems.length > 0) {
      fridayTinErrors += nonTinItems.length;
      const nonNames = Array.from(
        new Set(nonTinItems.map((x) => subjectMap.get(x.entry.subjectId)?.name || 'Môn khác'))
      ).join(', ');
      violations.push(
        `HC19: Lớp ${cls.name} học Tin học vào Chiều Thứ 6 thì chỉ học 2 tiết Tin học rồi về, không được xếp thêm môn khác (${nonNames}).`
      );
    }
    const periods = friPmList.map((x) => x.sl.periodNumber);
    const validFriPeriods =
      periods.length <= 2 &&
      periods.every((p, idx) => p === idx + 1 && p <= 2);
    if (!validFriPeriods) {
      fridayTinErrors++;
      violations.push(
        `HC19: Lớp ${cls.name} học Tin học vào Chiều Thứ 6 phải xếp vào Tiết 1–2 liên tục (tối đa 2 tiết, Tiết 3 nghỉ).`
      );
    }
  }

  // 2. Check contiguity from Tiết 1 (zero internal gaps) in every non-Friday-TIN session
  for (let d = 2; d <= 6; d++) {
    for (const sess of ['morning', 'afternoon'] as const) {
      if (d === 6 && sess === 'afternoon' && hasFriPmTin) continue;
      const list = bySess.get(`${d}|${sess}`) || [];
      if (list.length === 0) continue;
      const placedPeriods = list.map((x) => x.sl.periodNumber).sort((a, b) => a - b);
      const activePeriods =
        sess === 'morning'
          ? activeMaps.activeMorningByDay.get(d) || []
          : activeMaps.activeAfternoonByDay.get(d) || [];
      const expectedPrefix = activePeriods.slice(0, placedPeriods.length);
      const isContiguousPrefix =
        expectedPrefix.length === placedPeriods.length &&
        placedPeriods.every((p, idx) => p === expectedPrefix[idx]);
      if (!isContiguousPrefix) {
        gapCount++;
        violations.push(
          `HC19: Lớp ${cls.name} buổi ${sessionLabelVi(sess)} Thứ ${d} chưa xếp liên tục từ Tiết 1 hoặc bị trống tiết giữa buổi (đang xếp tiết ${placedPeriods.join(', ')}).`
        );
      }
    }
  }

  // 3. Check 4 morning periods & 3 afternoon periods completeness (GVCN + GVBM)
  const regularCount = classEntries.length - (hasFriPmTin ? friPmList.length : 0);
  if (regularCount >= activeMaps.totalActiveMorningSlots && activeMaps.totalActiveMorningSlots > 0) {
    for (let d = 2; d <= 6; d++) {
      const mCap = (activeMaps.activeMorningByDay.get(d) || []).length;
      if (mCap === 4) {
        const cnt = (bySess.get(`${d}|morning`) || []).length;
        if (cnt < 4) {
          partialSessionCount++;
          violations.push(
            `HC19: Lớp ${cls.name} buổi Sáng Thứ ${d} mới có ${cnt}/4 tiết (bắt buộc học đủ 4 tiết buổi sáng gồm cả GVCN và GVBM).`
          );
        }
      }
    }
  }

  const remainingForAfternoons = Math.max(0, regularCount - activeMaps.totalActiveMorningSlots);
  if (remainingForAfternoons > 0) {
    let fullAfternoons = 0;
    const partialAfternoons: { day: number; cnt: number }[] = [];
    for (let d = 2; d <= 6; d++) {
      if (d === 6 && hasFriPmTin) continue;
      const aCap = (activeMaps.activeAfternoonByDay.get(d) || []).length;
      if (aCap !== 3) continue;
      const cnt = (bySess.get(`${d}|afternoon`) || []).length;
      if (cnt === 3) fullAfternoons++;
      else if (cnt > 0 && cnt < 3) partialAfternoons.push({ day: d, cnt });
    }

    if (remainingForAfternoons % 3 === 0) {
      for (const p of partialAfternoons) {
        partialSessionCount++;
        violations.push(
          `HC19: Lớp ${cls.name} buổi Chiều Thứ ${p.day} mới có ${p.cnt}/3 tiết (bắt buộc học đủ 3 tiết buổi chiều gồm cả GVCN và GVBM).`
        );
      }
    } else {
      const neededFull = Math.floor(remainingForAfternoons / 3);
      if (partialAfternoons.length > 1 || fullAfternoons < neededFull) {
        partialSessionCount +=
          Math.max(0, partialAfternoons.length - 1) + Math.max(0, neededFull - fullAfternoons);
        violations.push(
          `HC19: Lớp ${cls.name} có ${partialAfternoons.length} buổi chiều chưa đủ 3 tiết (${partialAfternoons
            .map((p) => `Chiều T${p.day}: ${p.cnt}/3t`)
            .join(', ')}); cần dồn đủ 3 tiết/buổi chiều.`
        );
      }
    }
  }

  return { violations, gapCount, partialSessionCount, fridayTinErrors };
}

function checkSatelliteClassHC17(
  cls: SolverClass,
  classEntries: PlacedEntry[],
  slotMap: Map<number, SolverTimeSlot>,
  subjectMap: Map<number, SolverSubject>,
  assignments: SolverAssignment[],
  teacherBlockedMap: Map<number, Set<string>>,
  hardLocks: SolverLockedSlot[],
  activeMaps: ActiveSessionMaps
): { violations: string[]; usedFridayFallback: boolean } {
  const violations: string[] = [];
  const satRule = getActiveSatelliteRule(cls);
  if (!satRule) return { violations, usedFridayFallback: false };

  const primaryPlaced = classEntries
    .filter((e) => {
      const code = (subjectMap.get(e.subjectId)?.code || '').trim().toUpperCase();
      return code === satRule.primarySubjectCode;
    })
    .map((e) => ({ entry: e, sl: slotMap.get(e.timeSlotId)! }))
    .filter((x) => Boolean(x.sl));

  const usedFridayFallback = primaryPlaced.some((x) => isFridayAfternoonSlot(x.sl));
  if (primaryPlaced.length === 0) return { violations, usedFridayFallback };

  const primarySubjName =
    subjectMap.get(primaryPlaced[0].entry.subjectId)?.name || satRule.primarySubjectCode;

  // Must be in ONE session & consecutive starting at Tiết 1 (Tiết 1, Tiết 2...) when >= 2 periods
  const sessionKeys = new Set(primaryPlaced.map((x) => `${x.sl.dayOfWeek}-${x.sl.session}`));
  const needsConsecutive = satRule.allowDoubleConsecutive || usedFridayFallback;
  if (primaryPlaced.length >= 2 && needsConsecutive) {
    if (sessionKeys.size > 1) {
      violations.push(
        `HC17: Lớp điểm lẻ ${cls.name} phải học liên tục ${primaryPlaced.length} tiết ${primarySubjName} trong cùng một buổi tại điểm chính.`
      );
      return { violations, usedFridayFallback };
    }
    const sortedP = primaryPlaced.map((x) => x.sl.periodNumber).sort((a, b) => a - b);
    const isStart1Consecutive = sortedP.every((p, idx) => p === idx + 1);
    if (!isStart1Consecutive) {
      violations.push(
        `HC17: Lớp điểm lẻ ${cls.name} đến điểm chính học ${primarySubjName} bắt buộc phải xếp liên tục từ Tiết 1–${sortedP.length} rồi mới học môn khác (hiện xếp tiết ${sortedP.join(', ')}).`
      );
      return { violations, usedFridayFallback };
    }
  }

  // When all primary periods share 1 session and it is NOT Friday afternoon, check companion follow-up
  if (sessionKeys.size === 1) {
    const visitD = primaryPlaced[0].sl.dayOfWeek;
    const visitS = primaryPlaced[0].sl.session;
    const isFriPm = visitD === 6 && visitS === 'afternoon';
    const maxPrimaryP = Math.max(...primaryPlaced.map((x) => x.sl.periodNumber));

    if (!isFriPm && satRule.companionSubjectCodes.length > 0) {
      const visitEntries = classEntries
        .map((e) => ({
          entry: e,
          sl: slotMap.get(e.timeSlotId)!,
          code: (subjectMap.get(e.subjectId)?.code || '').trim().toUpperCase(),
        }))
        .filter((x) => x.sl && x.sl.dayOfWeek === visitD && x.sl.session === visitS)
        .sort((a, b) => a.sl.periodNumber - b.sl.periodNumber);

      for (const v of visitEntries) {
        if (satRule.companionSubjectCodes.includes(v.code) && v.sl.periodNumber < maxPrimaryP) {
          const cName = subjectMap.get(v.entry.subjectId)?.name || v.code;
          violations.push(
            `HC17: Lớp điểm lẻ ${cls.name} phải học ${primarySubjName} trước rồi mới học ${cName} (${sessionLabelVi(visitS)} Thứ ${visitD}).`
          );
        }
      }

      const nextPeriod = primaryPlaced.length + 1;
      const nextSlot = activeMaps.slotByKey.get(`${visitD}-${visitS}-${nextPeriod}`);
      if (nextSlot && nextSlot.isActive) {
        const entryAtNext = visitEntries.find((v) => v.sl.periodNumber === nextPeriod);
        const nextIsHardLockedOther = Boolean(
          entryAtNext &&
            entryAtNext.entry.lockLevel === 'hard' &&
            !satRule.companionSubjectCodes.includes(entryAtNext.code)
        );
        if (!nextIsHardLockedOther) {
          // Check whether class has any eligible companion assignment whose teacher is available at nextSlot
          const hasEligibleCompanion = assignments.some((a) => {
            if (a.classId !== cls.id) return false;
            const sCode = (subjectMap.get(a.subjectId)?.code || '').trim().toUpperCase();
            if (!satRule.companionSubjectCodes.includes(sCode)) return false;
            const lockedElsewhere = hardLocks.filter(
              (lk) =>
                lk.classId === cls.id &&
                lk.subjectId === a.subjectId &&
                lk.teacherId === a.teacherId &&
                lk.timeSlotId !== nextSlot.id
            ).length;
            if (a.periodsPerWeek - lockedElsewhere <= 0) return false;
            const tBlocked = teacherBlockedMap.get(a.teacherId);
            return !tBlocked || !tBlocked.has(slotKey(nextSlot));
          });

          if (hasEligibleCompanion) {
            if (!entryAtNext || !satRule.companionSubjectCodes.includes(entryAtNext.code)) {
              violations.push(
                `HC17: Lớp điểm lẻ ${cls.name} học ${primaryPlaced.length} tiết ${primarySubjName} (${sessionLabelVi(visitS)} Thứ ${visitD} Tiết 1–${primaryPlaced.length}) thì Tiết ${nextPeriod} liền sau phải học môn kèm theo (${satRule.companionSubjectCodes.join(' / ')}).`
              );
            }
          }
        }
      }
    }
  }

  return { violations, usedFridayFallback };
}

export function validateSchoolYearData(input: SolverInput): ValidationReport {
  const issues: ValidationIssue[] = [];
  const activeSlots = input.timeSlots.filter((s) => s.isActive);
  const monAmToFriAmActiveSlots = activeSlots.filter((s) => isMonAmToFriAmSlot(s));
  const fridayFallbackSlots = input.timeSlots
    .filter((s) => isFridayAfternoonSlot(s) && s.periodNumber >= 1 && s.periodNumber <= 2)
    .sort((a, b) => a.periodNumber - b.periodNumber);
  const extraFridayFallbackSlots = fridayFallbackSlots.filter((s) => !s.isActive);
  const morningSlots = activeSlots.filter((s) => s.session === 'morning');
  const afternoonSlots = activeSlots.filter((s) => s.session === 'afternoon');

  const teacherMap = new Map(input.teachers.map((t) => [t.id, t]));
  const classMap = new Map(input.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(input.subjects.map((s) => [s.id, s]));
  const roomMap = new Map(input.rooms.map((r) => [r.id, r]));
  const slotMap = new Map(input.timeSlots.map((s) => [s.id, s]));

  // 1. Time slots sanity (HC06, HC07, HC08)
  if (activeSlots.length === 0) {
    issues.push({
      severity: 'error',
      code: 'HC08',
      category: 'Khung thời gian',
      message: 'Chưa có khung giờ học nào được kích hoạt.',
    });
  }
  const morningByDay = new Map<number, number>();
  const afternoonByDay = new Map<number, number>();
  for (const sl of activeSlots) {
    if (sl.session === 'morning') {
      morningByDay.set(sl.dayOfWeek, (morningByDay.get(sl.dayOfWeek) || 0) + 1);
    } else {
      afternoonByDay.set(sl.dayOfWeek, (afternoonByDay.get(sl.dayOfWeek) || 0) + 1);
    }
  }
  for (const [day, cnt] of morningByDay) {
    if (cnt > 4) {
      issues.push({
        severity: 'error',
        code: 'HC06',
        category: 'Khung thời gian',
        message: `Thứ ${day} buổi sáng đang kích hoạt ${cnt} tiết (vượt tối đa 4 tiết/buổi sáng).`,
      });
    }
  }
  for (const [day, cnt] of afternoonByDay) {
    if (cnt > 3) {
      issues.push({
        severity: 'error',
        code: 'HC07',
        category: 'Khung thời gian',
        message: `Thứ ${day} buổi chiều đang kích hoạt ${cnt} tiết (vượt tối đa 3 tiết/buổi chiều).`,
      });
    }
  }

  // 2. Homeroom uniqueness (1 teacher -> max 1 class, 1 room -> max 1 class)
  const hrTeacherCount = new Map<number, string[]>();
  const hrRoomCount = new Map<number, string[]>();
  for (const cls of input.classes) {
    if (!cls.homeroomTeacherId) {
      issues.push({
        severity: 'warning',
        code: 'HR01',
        category: 'Lớp & GVCN',
        message: `Lớp ${cls.name} chưa được phân công Giáo viên chủ nhiệm.`,
      });
    } else {
      const arr = hrTeacherCount.get(cls.homeroomTeacherId) || [];
      arr.push(cls.code);
      hrTeacherCount.set(cls.homeroomTeacherId, arr);
    }

    if (!cls.homeroomRoomId) {
      issues.push({
        severity: 'error',
        code: 'HC11',
        category: 'Phòng học',
        message: `Lớp ${cls.name} chưa được gán phòng của GVCN trong năm học.`,
      });
    } else {
      const r = roomMap.get(cls.homeroomRoomId);
      if (r && r.status !== 'active') {
        issues.push({
          severity: 'error',
          code: 'HC12',
          category: 'Phòng học',
          message: `Phòng chính ${r.name} của lớp ${cls.name} hiện không ở trạng thái hoạt động.`,
        });
      }
      const arr = hrRoomCount.get(cls.homeroomRoomId) || [];
      arr.push(cls.code);
      hrRoomCount.set(cls.homeroomRoomId, arr);
    }
  }

  for (const [tid, clsCodes] of hrTeacherCount) {
    if (clsCodes.length > 1) {
      const t = teacherMap.get(tid);
      issues.push({
        severity: 'error',
        code: 'HR02',
        category: 'Lớp & GVCN',
        message: `Giáo viên ${t?.fullName || tid} (${t?.code}) đang chủ nhiệm ${clsCodes.length} lớp (${clsCodes.join(', ')}) – vượt giới hạn tối đa 1 lớp/năm.`,
      });
    }
  }
  for (const [rid, clsCodes] of hrRoomCount) {
    if (clsCodes.length > 1) {
      const r = roomMap.get(rid);
      issues.push({
        severity: 'error',
        code: 'HC11',
        category: 'Phòng học',
        message: `Phòng ${r?.name || rid} đang là phòng chính của nhiều lớp (${clsCodes.join(', ')}).`,
      });
    }
  }

  // 3. Teaching assignment checks
  if (input.assignments.length === 0) {
    issues.push({
      severity: 'error',
      code: 'HC04',
      category: 'Phân công chuyên môn',
      message: 'Chưa có bản ghi phân công chuyên môn nào trong năm học này.',
    });
  }

  const teacherPeriods = new Map<number, number>();
  const teacherGridPeriods = new Map<number, number>();
  const classPeriods = new Map<number, number>();
  const classGridPeriods = new Map<number, number>();
  const classSubjectPeriods = new Map<string, number>();
  const roomTypePeriods = new Map<string, number>();
  const strictRoomTypePeriods = new Map<string, number>();
  const fallbackSubjNamesByRoomType = new Map<string, Set<string>>();

  for (const a of input.assignments) {
    const t = teacherMap.get(a.teacherId);
    const c = classMap.get(a.classId);
    const s = subjectMap.get(a.subjectId);
    if (!t || !c || !s) {
      issues.push({
        severity: 'error',
        code: 'HC05',
        category: 'Phân công chuyên môn',
        message: `Bản ghi phân công #${a.id} tham chiếu tới giáo viên, lớp hoặc môn không tồn tại.`,
      });
      continue;
    }
    if (t.status !== 'active') {
      issues.push({
        severity: 'error',
        code: 'HC05',
        category: 'Giáo viên',
        message: `Giáo viên ${t.fullName} (${t.code}) đang ngừng hoạt động nhưng vẫn được phân công ${a.periodsPerWeek} tiết môn ${s.name} lớp ${c.code}.`,
      });
    }
    if (a.periodsPerWeek <= 0) {
      issues.push({
        severity: 'error',
        code: 'HC04',
        category: 'Phân công chuyên môn',
        message: `Phân công môn ${s.name} lớp ${c.code} có số tiết không hợp lệ (${a.periodsPerWeek}).`,
      });
    }
    if (t.capableSubjects.length > 0 && !t.capableSubjects.includes(s.code)) {
      issues.push({
        severity: 'warning',
        code: 'CAP01',
        category: 'Năng lực giảng dạy',
        message: `Giáo viên ${t.fullName} (${t.code}) được phân công dạy ${s.name} (${c.code}) nhưng môn này chưa có trong danh sách môn năng lực.`,
      });
    }

    const effectiveGridPeriods = getSatelliteEffectiveTimetablePeriods(c, s, a.periodsPerWeek);
    teacherPeriods.set(a.teacherId, (teacherPeriods.get(a.teacherId) || 0) + a.periodsPerWeek);
    teacherGridPeriods.set(a.teacherId, (teacherGridPeriods.get(a.teacherId) || 0) + effectiveGridPeriods);
    classPeriods.set(a.classId, (classPeriods.get(a.classId) || 0) + a.periodsPerWeek);
    classGridPeriods.set(a.classId, (classGridPeriods.get(a.classId) || 0) + effectiveGridPeriods);
    const csKey = `${a.classId}:${a.subjectId}`;
    classSubjectPeriods.set(csKey, (classSubjectPeriods.get(csKey) || 0) + a.periodsPerWeek);

    if (s.requiredRoomType !== 'homeroom') {
      roomTypePeriods.set(
        s.requiredRoomType,
        (roomTypePeriods.get(s.requiredRoomType) || 0) + effectiveGridPeriods
      );
      if (!canSubjectUseHomeroomFallback(s)) {
        strictRoomTypePeriods.set(
          s.requiredRoomType,
          (strictRoomTypePeriods.get(s.requiredRoomType) || 0) + effectiveGridPeriods
        );
      } else {
        const names = fallbackSubjNamesByRoomType.get(s.requiredRoomType) || new Set<string>();
        names.add(s.name);
        fallbackSubjNamesByRoomType.set(s.requiredRoomType, names);
      }
    }
  }

  const fallbackEligibleTeachers = new Set<number>();
  const fallbackEligibleClasses = new Set<number>();
  const fallbackEligibleRoomTypes = new Set<string>();
  for (const a of input.assignments) {
    const c = classMap.get(a.classId);
    const s = subjectMap.get(a.subjectId);
    const satRule = getActiveSatelliteRule(c);
    if (
      satRule &&
      satRule.allowFridayAfternoonFallback !== false &&
      s &&
      s.code.trim().toUpperCase() === satRule.primarySubjectCode
    ) {
      fallbackEligibleTeachers.add(a.teacherId);
      fallbackEligibleClasses.add(a.classId);
      if (s.requiredRoomType !== 'homeroom') {
        fallbackEligibleRoomTypes.add(s.requiredRoomType);
      }
    }
  }

  // Check teacher available slots vs assigned periods (respecting blockedDays, blockedSessions, 4 morning + 3 afternoon = max 7/day, maxPeriodsPerDay, maxTeachingDays)
  for (const [tid, assigned] of teacherPeriods) {
    const gridAssigned = teacherGridPeriods.get(tid) || assigned;
    const t = teacherMap.get(tid)!;
    const tc = normalizeTeacherConstraints(t.teacherConstraints);
    const candidateSlotsForTeacher =
      fallbackEligibleTeachers.has(tid) && extraFridayFallbackSlots.length > 0
        ? [...activeSlots, ...extraFridayFallbackSlots]
        : activeSlots;
    const unavailSet = getTeacherBlockedSlotSet(t, candidateSlotsForTeacher);
    const availSlots = candidateSlotsForTeacher.filter((sl) => !unavailSet.has(slotKey(sl)));
    const effectiveMaxPerDay =
      tc.maxPeriodsPerDay !== null
        ? Math.min(TEACHER_MAX_PERIODS_PER_DAY, tc.maxPeriodsPerDay)
        : TEACHER_MAX_PERIODS_PER_DAY;

    const perDaySession = new Map<number, { morning: number; afternoon: number }>();
    for (const sl of availSlots) {
      const rec = perDaySession.get(sl.dayOfWeek) || { morning: 0, afternoon: 0 };
      if (sl.session === 'morning') rec.morning++;
      else rec.afternoon++;
      perDaySession.set(sl.dayOfWeek, rec);
    }

    const dayCaps: number[] = [];
    for (const rec of perDaySession.values()) {
      const mCap = Math.min(rec.morning, TEACHER_MAX_MORNING_PERIODS);
      const aCap = Math.min(rec.afternoon, TEACHER_MAX_AFTERNOON_PERIODS);
      dayCaps.push(Math.min(mCap + aCap, effectiveMaxPerDay));
    }

    const availCount = dayCaps.reduce((s, v) => s + v, 0);
    if (gridAssigned > availCount) {
      issues.push({
        severity: 'error',
        code: tc.maxPeriodsPerDay !== null ? 'HC18' : 'HC01',
        category: tc.maxPeriodsPerDay !== null ? 'Ràng buộc riêng GV' : 'Quá tải khung giờ GV',
        message: `Giáo viên ${t.fullName} (${t.code}) cần ${gridAssigned} vị trí tiết/tuần (bình quân ${assigned} tiết) nhưng tổng sức chứa khả dụng chỉ còn ${availCount} tiết (tối đa ${effectiveMaxPerDay} tiết/ngày gồm 4 sáng + 3 chiều, sau khi trừ ngày/buổi nghỉ và giờ bận).`,
        detail: 'Cần giảm phân công hoặc nới lỏng giới hạn tiết/ngày, ngày nghỉ hoặc khung giờ không thể dạy của giáo viên này.',
      });
    }
    if (tc.maxTeachingDays !== null) {
      const topDayCaps = [...dayCaps].sort((a, b) => b - a);
      const maxInAllowedDays = topDayCaps.slice(0, tc.maxTeachingDays).reduce((s, v) => s + v, 0);
      if (gridAssigned > maxInAllowedDays) {
        issues.push({
          severity: 'warning',
          code: 'TC_DAYS',
          category: 'Ràng buộc riêng GV',
          message: `Giáo viên ${t.fullName} (${t.code}) muốn dồn lịch trong tối đa ${tc.maxTeachingDays} ngày/tuần (tối đa ${maxInAllowedDays} tiết) nhưng đang có ${gridAssigned} tiết trên lịch.`,
          detail: 'Hệ thống vẫn cố gắng dồn lịch gọn nhất có thể, nhưng khó đạt đúng số ngày tối đa.',
        });
      }
    }
    if (assigned > t.quotaPeriods) {
      const breakdown = calculateTeacherQuotaBreakdown({
        roles: t.roles,
        position: t.position,
        baseQuotaPeriods: t.baseQuotaPeriods ?? 24,
        dutyReductions: t.dutyReductions ?? [],
      });
      const reductionNotes = [
        ...breakdown.statutoryItems.map((item) => `${item.label} -${item.periodsReduced}t`),
        ...breakdown.customItems.map((item) => `${item.title} -${item.periodsReduced}t`),
      ];
      issues.push({
        severity: 'warning',
        code: 'QUOTA',
        category: 'Định mức giáo viên',
        message: `Giáo viên ${t.fullName} (${t.code}) được phân công ${assigned} tiết/tuần, vượt định mức ${t.quotaPeriods} tiết (+${assigned - t.quotaPeriods} tiết).`,
        detail:
          reductionNotes.length > 0
            ? `Định mức chuẩn ${breakdown.baseQuota} tiết/tuần; giảm trừ: ${reductionNotes.join(', ')}.`
            : undefined,
      });
    }
  }

  // Check class total periods vs active slots (+ Friday afternoon fallback slots for eligible satellite classes)
  for (const [cid, assigned] of classGridPeriods) {
    const c = classMap.get(cid)!;
    const maxClassSlots =
      activeSlots.length + (fallbackEligibleClasses.has(cid) ? extraFridayFallbackSlots.length : 0);
    if (assigned > maxClassSlots) {
      issues.push({
        severity: 'error',
        code: 'HC08',
        category: 'Quá tải khung giờ lớp',
        message: `Lớp ${c.name} có tổng ${assigned} tiết trên lịch nhưng khung thời gian chỉ có ${maxClassSlots} tiết khả dụng.`,
      });
    }
  }

  // Check functional room capacity vs total weekly periods
  const activeRoomsByType = new Map<string, SolverRoom[]>();
  for (const r of input.rooms) {
    if (r.status === 'active') {
      const list = activeRoomsByType.get(r.roomType) || [];
      list.push(r);
      activeRoomsByType.set(r.roomType, list);
    }
  }
  for (const [rType, needed] of roomTypePeriods) {
    const availableRooms = activeRoomsByType.get(rType) || [];
    const extraSlots = fallbackEligibleRoomTypes.has(rType) ? extraFridayFallbackSlots.length : 0;
    const maxCapacitySlots = availableRooms.length * (activeSlots.length + extraSlots);
    const strictNeeded = strictRoomTypePeriods.get(rType) || 0;
    const fallbackNames = Array.from(fallbackSubjNamesByRoomType.get(rType) || []);

    if (availableRooms.length === 0) {
      if (strictNeeded > 0) {
        issues.push({
          severity: 'error',
          code: 'HC11',
          category: 'Phòng chức năng',
          message: `Cần ${strictNeeded} tiết bắt buộc dùng phòng chuyên biệt loại "${rType}" nhưng không có phòng hoạt động nào thuộc loại này.`,
        });
      } else {
        issues.push({
          severity: 'warning',
          code: 'ROOM_FALLBACK',
          category: 'Phòng chức năng (Dự phòng phòng GVCN)',
          message: `Chưa có phòng chức năng loại "${rType}" cho ${needed} tiết (${fallbackNames.join(', ')}). Hệ thống sẽ tự động xếp giáo viên dạy tại phòng của GVCN từng lớp.`,
        });
      }
    } else if (strictNeeded > maxCapacitySlots) {
      issues.push({
        severity: 'error',
        code: 'HC03',
        category: 'Quá tải phòng chức năng',
        message: `Phòng chuyên biệt loại "${rType}" có ${availableRooms.length} phòng (tối đa ${maxCapacitySlots} tiết/tuần) nhưng các môn bắt buộc phòng riêng yêu cầu ${strictNeeded} tiết.`,
      });
    } else if (needed > maxCapacitySlots) {
      issues.push({
        severity: 'warning',
        code: 'ROOM_FALLBACK',
        category: 'Phòng chức năng (Dự phòng phòng GVCN)',
        message: `Phòng chức năng loại "${rType}" có ${availableRooms.length} phòng (tối đa ${maxCapacitySlots} tiết/tuần) nhưng tổng nhu cầu là ${needed} tiết (${fallbackNames.join(', ')}).`,
        detail:
          'Các tiết vượt sức chứa phòng chức năng sẽ tự động xếp về phòng của GVCN; các giáo viên dạy cùng tiết có thể tự thỏa thuận đổi phòng trực tiếp trên lưới TKB.',
      });
    }
  }

  // Check requirement vs assignment discrepancies
  for (const cls of input.classes) {
    const satRule = getActiveSatelliteRule(cls);
    const gradeReqs = input.requirements.filter(
      (r) => r.grade === cls.grade && r.periodsPerWeek > 0
    );
    for (const req of gradeReqs) {
      const assigned = classSubjectPeriods.get(`${cls.id}:${req.subjectId}`) || 0;
      const s = subjectMap.get(req.subjectId);
      const sCodeUp = (s?.code || '').trim().toUpperCase();
      const isSatEvenDouble = Boolean(
        satRule &&
          satRule.weekParity !== 'all' &&
          satRule.allowDoubleConsecutive &&
          sCodeUp === satRule.primarySubjectCode &&
          assigned === Math.max(2, satRule.consecutivePeriods || 2)
      );
      if (assigned < req.periodsPerWeek) {
        issues.push({
          severity: 'warning',
          code: 'REQ_MISSING',
          category: 'Thiếu phân công theo định mức',
          message: `Lớp ${cls.code} môn ${s?.name || req.subjectId}: mới phân công ${assigned}/${req.periodsPerWeek} tiết (thiếu ${req.periodsPerWeek - assigned} tiết).`,
        });
      } else if (assigned > req.periodsPerWeek && !isSatEvenDouble) {
        issues.push({
          severity: 'warning',
          code: 'REQ_EXCESS',
          category: 'Thừa phân công so với định mức',
          message: `Lớp ${cls.code} môn ${s?.name || req.subjectId}: phân công ${assigned}/${req.periodsPerWeek} tiết (thừa ${assigned - req.periodsPerWeek} tiết).`,
        });
      }
    }

    // HC19 completeness advisory: check if total timetable grid periods can form 4 morning + 3 afternoon sessions cleanly
    const clsTotal = classGridPeriods.get(cls.id) || 0;
    if (clsTotal > 0 && morningSlots.length > 0) {
      const remAfterMorning = clsTotal - morningSlots.length;
      const canUseFriPmTin2 = Boolean(
        satRule &&
          satRule.allowFridayAfternoonFallback !== false &&
          remAfterMorning >= 2 &&
          (remAfterMorning - 2) % 3 === 0
      );
      if (clsTotal < morningSlots.length) {
        issues.push({
          severity: 'warning',
          code: 'HC19',
          category: 'Đủ 4 tiết sáng / 3 tiết chiều (HC19)',
          message: `Lớp ${cls.name} hiện chỉ có ${clsTotal} tiết/tuần, ít hơn ${morningSlots.length} tiết buổi sáng đang bật nên chưa đủ 4 tiết mỗi buổi sáng.`,
        });
      } else if (remAfterMorning > 0 && remAfterMorning % 3 !== 0 && !canUseFriPmTin2) {
        issues.push({
          severity: 'warning',
          code: 'HC19',
          category: 'Đủ 4 tiết sáng / 3 tiết chiều (HC19)',
          message: `Lớp ${cls.name} hiện có ${clsTotal} tiết/tuần trên lưới (${morningSlots.length} tiết sáng + ${remAfterMorning} tiết chiều). Để mọi buổi chiều học đủ tròn 3 tiết/buổi (trừ Chiều T6 học 2 tiết Tin học rồi về), tổng tiết buổi chiều nên chia hết cho 3 (VD: 29 hoặc 32 tiết/tuần).`,
        });
      }
    }
  }

  // 3b. Satellite campus rules validation (HC17)
  for (const cls of input.classes) {
    const satRule = getActiveSatelliteRule(cls);
    if (!satRule) continue;

    const visitSlots =
      satRule.visitDay === 0
        ? monAmToFriAmActiveSlots
        : satRule.visitDay === 6 && satRule.visitSession === 'afternoon'
        ? fridayFallbackSlots
        : activeSlots.filter(
            (sl) => sl.dayOfWeek === satRule.visitDay && sl.session === satRule.visitSession
          );
    const visitLabel =
      satRule.visitDay === 0
        ? 'từ Sáng Thứ 2 đến Sáng Thứ 6'
        : `${sessionLabelVi(satRule.visitSession)} Thứ ${satRule.visitDay}`;

    const allowedSlotsMap = new Map<number, SolverTimeSlot>();
    for (const sl of visitSlots) allowedSlotsMap.set(sl.id, sl);
    if (satRule.allowFridayAfternoonFallback !== false && !(satRule.visitDay === 6 && satRule.visitSession === 'afternoon')) {
      for (const sl of monAmToFriAmActiveSlots) allowedSlotsMap.set(sl.id, sl);
      for (const sl of fridayFallbackSlots) allowedSlotsMap.set(sl.id, sl);
    }
    const allAllowedSlots = [...allowedSlotsMap.values()];

    const primarySubj = input.subjects.find(
      (s) => s.code.trim().toUpperCase() === satRule.primarySubjectCode
    );
    if (!primarySubj) {
      issues.push({
        severity: 'warning',
        code: 'HC17',
        category: 'Lớp điểm lẻ',
        message: `Lớp điểm lẻ ${cls.name} cấu hình môn chính học tại điểm chính là "${satRule.primarySubjectCode}" nhưng chưa có môn học này trong danh mục.`,
      });
      continue;
    }

    const primaryAssigns = input.assignments.filter(
      (a) => a.classId === cls.id && a.subjectId === primarySubj.id
    );
    const totalPrimaryPeriods = primaryAssigns.reduce((sum, a) => sum + a.periodsPerWeek, 0);
    const effectivePrimaryPeriods = primaryAssigns.reduce(
      (sum, a) => sum + getSatelliteEffectiveTimetablePeriods(cls, primarySubj, a.periodsPerWeek),
      0
    );

    if (
      satRule.weekParity === 'all' &&
      satRule.allowDoubleConsecutive &&
      satRule.consecutivePeriods >= 2 &&
      totalPrimaryPeriods > 0 &&
      totalPrimaryPeriods < satRule.consecutivePeriods
    ) {
      issues.push({
        severity: 'warning',
        code: 'HC17',
        category: 'Lớp điểm lẻ (Thiếu số tiết liên tục)',
        message: `Lớp điểm lẻ ${cls.name} cấu hình học ${satRule.consecutivePeriods} tiết ${primarySubj.name} liên tục hàng tuần, nhưng mới phân công ${totalPrimaryPeriods} tiết trong Phân công chuyên môn.`,
        detail: `Cần phân công đủ ${satRule.consecutivePeriods} tiết môn ${primarySubj.name} cho lớp ${cls.name} hoặc chọn chế độ Tuần chẵn học / Tuần lẻ nghỉ.`,
      });
    }

    if (effectivePrimaryPeriods > 0 && visitSlots.length < effectivePrimaryPeriods) {
      if (
        satRule.allowFridayAfternoonFallback !== false &&
        allAllowedSlots.length >= effectivePrimaryPeriods
      ) {
        issues.push({
          severity: 'warning',
          code: 'HC17',
          category: 'Lớp điểm lẻ (Dự phòng Chiều T6)',
          message: `Lớp điểm lẻ ${cls.name} cần ${effectivePrimaryPeriods} tiết ${primarySubj.name} nhưng ${visitLabel} chỉ bật ${visitSlots.length} tiết.`,
          detail:
            'Bộ xếp lịch sẽ tự động tìm buổi khác trong Sáng Thứ 2 – Sáng Thứ 6 hoặc dùng phương án dự phòng Chiều Thứ 6 (2 tiết liên tục vào các tuần chẵn tại điểm chính).',
        });
      } else {
        issues.push({
          severity: 'error',
          code: 'HC17',
          category: 'Lớp điểm lẻ',
          message: `Lớp điểm lẻ ${cls.name} cần xếp ${effectivePrimaryPeriods} tiết ${primarySubj.name} vào ${visitLabel}, nhưng khung giờ chỉ bật ${visitSlots.length} tiết.`,
          detail:
            'Hãy kích hoạt đủ tiết trong khung thời gian, đổi buổi sang điểm chính hoặc bật dự phòng Chiều Thứ 6 (tuần chẵn).',
        });
      }
    }

    for (const pa of primaryAssigns) {
      const t = teacherMap.get(pa.teacherId);
      if (!t) continue;
      const neededPa = getSatelliteEffectiveTimetablePeriods(cls, primarySubj, pa.periodsPerWeek);
      const blockedAll = getTeacherBlockedSlotSet(t, input.timeSlots);
      const freeInVisit = visitSlots.filter((sl) => !blockedAll.has(slotKey(sl))).length;
      const freeInAllAllowed = allAllowedSlots.filter((sl) => !blockedAll.has(slotKey(sl))).length;
      if (freeInVisit < neededPa) {
        if (
          satRule.allowFridayAfternoonFallback !== false &&
          freeInAllAllowed >= neededPa
        ) {
          issues.push({
            severity: 'warning',
            code: 'HC17',
            category: 'Lớp điểm lẻ (Dự phòng Chiều T6)',
            message: `GV ${t.fullName} (${t.code}) dạy ${primarySubj.name} cho lớp điểm lẻ ${cls.name} chỉ còn ${freeInVisit}/${neededPa} tiết trống ở ${visitLabel}.`,
            detail:
              'Hệ thống sẽ tự động xếp sang buổi khả dụng khác từ Sáng Thứ 2 đến Sáng Thứ 6, hoặc dự phòng Chiều Thứ 6 (2 tiết liên tục tại điểm chính vào tuần chẵn).',
          });
        } else {
          issues.push({
            severity: 'error',
            code: 'HC17',
            category: 'Lớp điểm lẻ',
            message: `GV ${t.fullName} (${t.code}) dạy ${primarySubj.name} cho lớp điểm lẻ ${cls.name} chỉ còn ${freeInVisit}/${neededPa} tiết trống trong ${visitLabel}.`,
            detail: 'Điều chỉnh ngày nghỉ / giờ bận của giáo viên hoặc đổi buổi sang điểm chính của lớp.',
          });
        }
      }
    }
  }

  // 4. Hard locked slots conflict checks (HC10)
  const hardLocks = input.lockedSlots.filter((l) => l.lockLevel === 'hard');
  const lockTeacherSlot = new Map<string, SolverLockedSlot>();
  const lockClassSlot = new Map<string, SolverLockedSlot>();
  const lockRoomSlot = new Map<string, SolverLockedSlot>();
  const lockCountByAssignment = new Map<string, number>();

  for (const lk of hardLocks) {
    const sl = slotMap.get(lk.timeSlotId);
    const t = teacherMap.get(lk.teacherId);
    const c = classMap.get(lk.classId);
    const s = subjectMap.get(lk.subjectId);
    const lkSatRule = getActiveSatelliteRule(c);
    if (!sl || (!sl.isActive && !isSatelliteFridayFallbackSlot(lkSatRule, s?.code, sl))) {
      issues.push({
        severity: 'error',
        code: 'HC10',
        category: 'Tiết khóa cứng',
        message: `Tiết khóa cứng lớp ${c?.code} môn ${s?.name} nằm vào khung giờ không hoạt động.`,
      });
      continue;
    }
    if (t && getTeacherBlockedSlotSet(t, input.timeSlots).has(slotKey(sl))) {
      issues.push({
        severity: 'error',
        code: 'HC10',
        category: 'Tiết khóa cứng',
        message: `Tiết khóa cứng lớp ${c?.code} (${sl.label}) trùng ngày nghỉ hoặc giờ không thể dạy của giáo viên ${t.fullName}.`,
      });
    }
    const tsKey = `${lk.teacherId}:${lk.timeSlotId}`;
    if (lockTeacherSlot.has(tsKey)) {
      issues.push({
        severity: 'error',
        code: 'HC10',
        category: 'Xung đột tiết khóa',
        message: `Giáo viên ${t?.fullName} bị khóa cứng trùng 2 lớp cùng thời điểm (${sl.label}).`,
      });
    }
    lockTeacherSlot.set(tsKey, lk);

    const csSlotKey = `${lk.classId}:${lk.timeSlotId}`;
    if (lockClassSlot.has(csSlotKey)) {
      issues.push({
        severity: 'error',
        code: 'HC10',
        category: 'Xung đột tiết khóa',
        message: `Lớp ${c?.code} bị khóa cứng 2 môn cùng thời điểm (${sl.label}).`,
      });
    }
    lockClassSlot.set(csSlotKey, lk);

    if (lk.roomId) {
      const rsKey = `${lk.roomId}:${lk.timeSlotId}`;
      if (lockRoomSlot.has(rsKey)) {
        issues.push({
          severity: 'error',
          code: 'HC10',
          category: 'Xung đột tiết khóa',
          message: `Phòng ${roomMap.get(lk.roomId)?.name} bị khóa cứng trùng 2 lớp tại ${sl.label}.`,
        });
      }
      lockRoomSlot.set(rsKey, lk);
    }

    const aKey = `${lk.classId}:${lk.subjectId}:${lk.teacherId}`;
    lockCountByAssignment.set(aKey, (lockCountByAssignment.get(aKey) || 0) + 1);
  }

  for (const [aKey, lockCnt] of lockCountByAssignment) {
    const [cid, sid, tid] = aKey.split(':').map(Number);
    const matching = input.assignments.find(
      (a) => a.classId === cid && a.subjectId === sid && a.teacherId === tid
    );
    const maxExpected = matching
      ? getSatelliteEffectiveTimetablePeriods(classMap.get(cid), subjectMap.get(sid), matching.periodsPerWeek)
      : 0;
    if (!matching || lockCnt > maxExpected) {
      issues.push({
        severity: 'error',
        code: 'HC10',
        category: 'Tiết khóa không khớp phân công',
        message: `Có ${lockCnt} tiết khóa cứng cho lớp ${classMap.get(cid)?.code} – môn ${subjectMap.get(sid)?.name} – GV ${teacherMap.get(tid)?.fullName}, vượt phân công (${maxExpected} tiết).`,
      });
    }
  }

  const enrichedIssues: ValidationIssue[] = issues.map((iss) => ({
    ...iss,
    solution: iss.solution || getSolutionForIssue(iss),
  }));

  const errorCount = enrichedIssues.filter((i) => i.severity === 'error').length;
  const warningCount = enrichedIssues.filter((i) => i.severity === 'warning').length;

  return {
    isValid: errorCount === 0,
    errorCount,
    warningCount,
    issues: enrichedIssues,
    summary: {
      activeSlots: activeSlots.length,
      morningSlots: morningSlots.length,
      afternoonSlots: afternoonSlots.length,
      totalTeachers: input.teachers.filter((t) => t.status === 'active').length,
      totalClasses: input.classes.length,
      totalRooms: input.rooms.filter((r) => r.status === 'active').length,
      totalAssignedPeriods: input.assignments.reduce((sum, a) => sum + a.periodsPerWeek, 0),
      totalLockedHard: hardLocks.length,
    },
  };
}

export interface EvaluationResult {
  status: 'success' | 'suboptimal' | 'infeasible';
  score: number;
  totalGaps: number;
  morningCoreViolations: number;
  diagnostics: SolverDiagnostics;
}

export function evaluateTimetable(
  input: SolverInput,
  entries: PlacedEntry[],
  solverDurationMs = 0,
  iterations = 0
): EvaluationResult {
  const teacherMap = new Map(input.teachers.map((t) => [t.id, t]));
  const classMap = new Map(input.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(input.subjects.map((s) => [s.id, s]));
  const roomMap = new Map(input.rooms.map((r) => [r.id, r]));
  const slotMap = new Map(input.timeSlots.map((s) => [s.id, s]));

  const weightByCode = new Map<string, number>();
  for (const c of input.constraints) {
    weightByCode.set(c.code, c.isEnabled ? c.weight : 0);
  }
  const w = (code: string, fallback: number) => weightByCode.get(code) ?? fallback;

  const hardViolations: string[] = [];
  const teacherSlotSeen = new Map<string, PlacedEntry>();
  const classSlotSeen = new Map<string, PlacedEntry>();
  const roomSlotSeen = new Map<string, PlacedEntry>();

  const teacherBlockedMap = new Map<number, Set<string>>();
  for (const t of input.teachers) {
    teacherBlockedMap.set(t.id, getTeacherBlockedSlotSet(t, input.timeSlots));
  }

  // Verify HC01, HC02, HC03, HC08, HC17 (satellite campus)
  for (const e of entries) {
    const sl = slotMap.get(e.timeSlotId);
    const cls = classMap.get(e.classId);
    const subj = subjectMap.get(e.subjectId);
    const satRule = getActiveSatelliteRule(cls);
    const isSatFriFallback = isSatelliteFridayFallbackSlot(satRule, subj?.code, sl);

    if (!sl || (!sl.isActive && !isSatFriFallback)) {
      hardViolations.push(`HC08: Tiết học lớp ${cls?.code} nằm vào khung giờ tắt.`);
      continue;
    }
    const tk = `${e.teacherId}:${e.timeSlotId}`;
    if (teacherSlotSeen.has(tk)) {
      hardViolations.push(
        `HC01: GV ${teacherMap.get(e.teacherId)?.fullName} bị trùng 2 lớp tại ${sl.label}.`
      );
    }
    teacherSlotSeen.set(tk, e);

    if (teacherBlockedMap.get(e.teacherId)?.has(slotKey(sl))) {
      hardViolations.push(
        `HC01: GV ${teacherMap.get(e.teacherId)?.fullName} bị xếp vào khung giờ nghỉ/không thể dạy (${sl.label}).`
      );
    }

    const ck = `${e.classId}:${e.timeSlotId}`;
    if (classSlotSeen.has(ck)) {
      hardViolations.push(
        `HC02: Lớp ${cls?.code} bị trùng 2 môn tại ${sl.label}.`
      );
    }
    classSlotSeen.set(ck, e);

    if (e.roomId) {
      const rk = `${e.roomId}:${e.timeSlotId}`;
      if (roomSlotSeen.has(rk)) {
        hardViolations.push(
          `HC03: Phòng ${roomMap.get(e.roomId)?.name} bị trùng 2 lớp tại ${sl.label}.`
        );
      }
      roomSlotSeen.set(rk, e);
    }

    if (satRule && subj && subj.code.trim().toUpperCase() === satRule.primarySubjectCode) {
      if (!isSatellitePrimarySlotAllowed(satRule, subj.code, sl)) {
        const expectedLabel =
          satRule.visitDay === 0
            ? 'từ Sáng Thứ 2 đến Sáng Thứ 6'
            : `${sessionLabelVi(satRule.visitSession)} Thứ ${satRule.visitDay}`;
        hardViolations.push(
          `HC17: Lớp điểm lẻ ${cls?.name} có tiết ${subj.name} xếp ở ${sl.label} ngoài khung giờ ra điểm chính (${expectedLabel}${
            satRule.allowFridayAfternoonFallback !== false ? ' hoặc dự phòng Chiều Thứ 6 tuần chẵn' : ''
          }).`
        );
      }
    }
  }

  // Verify HC04 / HC14: exact assignment counts
  const placedCount = new Map<string, number>();
  for (const e of entries) {
    const k = `${e.classId}:${e.subjectId}:${e.teacherId}`;
    placedCount.set(k, (placedCount.get(k) || 0) + 1);
  }
  for (const a of input.assignments) {
    const k = `${a.classId}:${a.subjectId}:${a.teacherId}`;
    const got = placedCount.get(k) || 0;
    const expected = getSatelliteEffectiveTimetablePeriods(
      classMap.get(a.classId),
      subjectMap.get(a.subjectId),
      a.periodsPerWeek
    );
    if (got !== expected) {
      hardViolations.push(
        `HC04: Lớp ${classMap.get(a.classId)?.code} môn ${subjectMap.get(a.subjectId)?.name} xếp ${got}/${expected} tiết.`
      );
    }
  }

  // Verify HC19 (4 periods morning, 3 periods afternoon, zero gaps, Friday PM TIN exception)
  const activeMaps = buildActiveSessionMaps(input.timeSlots);
  const entriesByClass = new Map<number, PlacedEntry[]>();
  for (const e of entries) {
    const arr = entriesByClass.get(e.classId) || [];
    arr.push(e);
    entriesByClass.set(e.classId, arr);
  }
  for (const cls of input.classes) {
    const clsEntries = entriesByClass.get(cls.id) || [];
    const hc19 = checkClassSessionHC19(cls, clsEntries, slotMap, subjectMap, activeMaps);
    hardViolations.push(...hc19.violations);
  }

  // SC01: Teacher internal gaps (CHỈ tính khoảng trống giữa tiết đầu & tiết cuối trong cùng buổi!)
  const gvbmTeacherIds = buildGvbmTeacherIdSet(input.classes, input.teachers);
  const teacherSessionItems = new Map<string, SessionPeriodItem[]>();
  const teacherDayCount = new Map<string, number>();
  const teacherTotalPlaced = new Map<number, number>();
  for (const e of entries) {
    const sl = slotMap.get(e.timeSlotId);
    const cls = classMap.get(e.classId);
    if (!sl) continue;
    const key = `${e.teacherId}|${sl.dayOfWeek}|${sl.session}`;
    const arr = teacherSessionItems.get(key) || [];
    arr.push({ p: sl.periodNumber, subjectId: e.subjectId, grade: cls?.grade ?? 0 });
    teacherSessionItems.set(key, arr);

    const dk = `${e.teacherId}|${sl.dayOfWeek}`;
    teacherDayCount.set(dk, (teacherDayCount.get(dk) || 0) + 1);
    teacherTotalPlaced.set(e.teacherId, (teacherTotalPlaced.get(e.teacherId) || 0) + 1);
  }

  let totalGaps = 0;
  let consecutive3Count = 0;
  let gvbmShortMorningSessions = 0;
  let gvbmSinglePmSessions = 0;
  let gvbmMixedGroupSessions = 0;
  let gvbmCohesionPenaltyTotal = 0;
  const teacherGapsMap = new Map<number, { count: number; details: string[] }>();

  for (const [key, items] of teacherSessionItems) {
    const [tidStr, dayStr, sess] = key.split('|');
    const tid = Number(tidStr);
    const tObj = teacherMap.get(tid);
    const isGvbm = gvbmTeacherIds.has(tid);
    if (sess === 'morning' && items.length > TEACHER_MAX_MORNING_PERIODS) {
      hardViolations.push(
        `HC06: GV ${tObj?.fullName || tid} (${tObj?.code || tid}) bị xếp ${items.length} tiết buổi sáng Thứ ${dayStr}, vượt mức tối đa ${TEACHER_MAX_MORNING_PERIODS} tiết/buổi sáng.`
      );
    }
    if (sess === 'afternoon' && items.length > TEACHER_MAX_AFTERNOON_PERIODS) {
      hardViolations.push(
        `HC07: GV ${tObj?.fullName || tid} (${tObj?.code || tid}) bị xếp ${items.length} tiết buổi chiều Thứ ${dayStr}, vượt mức tối đa ${TEACHER_MAX_AFTERNOON_PERIODS} tiết/buổi chiều.`
      );
    }
    const sorted = items.map((x) => x.p).sort((a, b) => a - b);
    const minP = sorted[0];
    const maxP = sorted[sorted.length - 1];
    const span = maxP - minP + 1;
    const gaps = span - sorted.length;
    if (gaps > 0) {
      totalGaps += gaps;
      const missing: number[] = [];
      const set = new Set(sorted);
      for (let p = minP; p <= maxP; p++) {
        if (!set.has(p)) missing.push(p);
      }
      const rec = teacherGapsMap.get(tid) || { count: 0, details: [] };
      rec.count += gaps;
      rec.details.push(
        `Thứ ${dayStr} ${sess === 'morning' ? 'Sáng' : 'Chiều'} (trống tiết ${missing.join(', ')})`
      );
      teacherGapsMap.set(tid, rec);
    }
    if (isGvbm) {
      const m = evaluateGvbmSessionMetrics(
        items,
        sess === 'morning' ? 'morning' : 'afternoon',
        teacherTotalPlaced.get(tid) || items.length
      );
      if (m.isShortBlock) {
        if (sess === 'morning') gvbmShortMorningSessions++;
        else gvbmSinglePmSessions++;
      }
      if (m.isMixedGroup) gvbmMixedGroupSessions++;
      gvbmCohesionPenaltyTotal +=
        m.shortBlockPenalty + m.startOffset * 15 + Math.round(m.cohesionPenalty * 0.35);
    } else {
      // Check 3+ consecutive periods in same session (SC05 applies to non-GVBM only)
      let run = 1;
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] === sorted[i - 1] + 1) {
          run++;
          if (run >= 3) consecutive3Count++;
        } else {
          run = 1;
        }
      }
    }
  }

  const teacherGaps = input.teachers
    .filter((t) => t.status === 'active')
    .map((t) => {
      const rec = teacherGapsMap.get(t.id);
      return {
        teacherId: t.id,
        teacherCode: t.code,
        teacherName: t.fullName,
        gapCount: rec?.count || 0,
        details: rec?.details || [],
      };
    })
    .sort((a, b) => b.gapCount - a.gapCount || a.teacherCode.localeCompare(b.teacherCode));

  // SC02 & SC03: Math & Vietnamese in morning
  const afternoonCorePeriods: SolverDiagnostics['afternoonCorePeriods'] = [];
  let mathAfternoon = 0;
  let tvAfternoon = 0;
  let lastPeriodViolations = 0;

  for (const e of entries) {
    const sl = slotMap.get(e.timeSlotId);
    const subj = subjectMap.get(e.subjectId);
    const cls = classMap.get(e.classId);
    if (!sl || !subj || !cls) continue;

    if (sl.session === 'afternoon' && (subj.code === 'TOAN' || subj.code === 'TV')) {
      if (subj.code === 'TOAN') mathAfternoon++;
      if (subj.code === 'TV') tvAfternoon++;
      afternoonCorePeriods.push({
        className: cls.name,
        subjectName: subj.name,
        dayLabel: `Thứ ${sl.dayOfWeek}`,
        periodLabel: `Chiều Tiết ${sl.periodNumber}`,
        reason: 'Lịch buổi sáng đã kín môn văn hóa/môn chuyên hoặc tiết khóa cứng.',
      });
    }

    if (subj.avoidLastPeriod) {
      const isLast =
        (sl.session === 'morning' && sl.periodNumber === 4) ||
        (sl.session === 'afternoon' && sl.periodNumber === 3);
      if (isLast) lastPeriodViolations++;
    }
  }

  // SC04 & SC07: Subject distribution & multiple periods same day (exempt satellite visit-session primary & companion subjects)
  const classSubjectDay = new Map<string, number>();
  for (const e of entries) {
    const sl = slotMap.get(e.timeSlotId);
    if (!sl) continue;
    const k = `${e.classId}|${e.subjectId}|${sl.dayOfWeek}`;
    classSubjectDay.set(k, (classSubjectDay.get(k) || 0) + 1);
  }
  let overMaxPerDay = 0;
  let heavySameDay = 0;
  for (const [k, cnt] of classSubjectDay) {
    const [cidStr, sidStr, dayStr] = k.split('|');
    const cls = classMap.get(Number(cidStr));
    const subj = subjectMap.get(Number(sidStr));
    const day = Number(dayStr);
    if (!subj) continue;
    const satRule = getActiveSatelliteRule(cls);
    const subjCodeUpper = subj.code.trim().toUpperCase();
    const isSatPrimaryExempt =
      satRule &&
      subjCodeUpper === satRule.primarySubjectCode &&
      (satRule.allowDoubleConsecutive || (day === 6 && satRule.allowFridayAfternoonFallback !== false)) &&
      (satRule.visitDay === 0 ||
        day === satRule.visitDay ||
        satRule.allowFridayAfternoonFallback !== false) &&
      cnt <= Math.max(2, satRule.consecutivePeriods);
    const isSatCompanionExempt =
      satRule &&
      satRule.visitDay >= 2 &&
      day === satRule.visitDay &&
      satRule.companionSubjectCodes.includes(subjCodeUpper) &&
      cnt <= 2;

    if (!isSatPrimaryExempt && !isSatCompanionExempt) {
      if (cnt > subj.maxPerDay) overMaxPerDay += cnt - subj.maxPerDay;
      if (subj.code !== 'TV' && cnt >= 2) heavySameDay += cnt - 1;
      if (subj.code === 'TV' && cnt >= 3) heavySameDay += cnt - 2;
    }
  }

  // Verify HC18 (teacher maxPeriodsPerDay) & SC09 (day balance excluding blockedDays & compactDays teachers)
  let imbalancePenalty = 0;
  let customConstraintIssues = 0;
  for (const t of input.teachers) {
    const tc = normalizeTeacherConstraints(t.teacherConstraints);
    const blockedDaySet = new Set(tc.blockedDays);
    let distinctTeachingDays = 0;
    const counts: number[] = [];
    const effectiveMaxDay =
      tc.maxPeriodsPerDay !== null
        ? Math.min(TEACHER_MAX_PERIODS_PER_DAY, tc.maxPeriodsPerDay)
        : TEACHER_MAX_PERIODS_PER_DAY;
    for (let d = 2; d <= 6; d++) {
      const cnt = teacherDayCount.get(`${t.id}|${d}`) || 0;
      if (cnt > 0) distinctTeachingDays++;
      if (cnt > effectiveMaxDay) {
        hardViolations.push(
          `HC18: GV ${t.fullName} (${t.code}) bị xếp ${cnt} tiết vào Thứ ${d}, vượt giới hạn ${effectiveMaxDay} tiết/ngày (tối đa ${TEACHER_MAX_MORNING_PERIODS} sáng + ${TEACHER_MAX_AFTERNOON_PERIODS} chiều).`
        );
      }
      if (!blockedDaySet.has(d)) {
        counts.push(cnt);
      }
    }
    if (tc.maxTeachingDays !== null && distinctTeachingDays > tc.maxTeachingDays) {
      customConstraintIssues += distinctTeachingDays - tc.maxTeachingDays;
    }
    if (!tc.compactDays && tc.maxTeachingDays === null && counts.length >= 2) {
      const maxD = Math.max(...counts);
      const minD = Math.min(...counts);
      if (maxD - minD >= 4) imbalancePenalty += maxD - minD - 3;
    }
  }

  // Verify HC17 (satellite campus consecutive primary at Tiết 1-2 & companion ordering) + Friday afternoon notes
  const fridayFallbackNotes: string[] = [];
  const hardLocksList = input.lockedSlots.filter((l) => l.lockLevel === 'hard');
  for (const cls of input.classes) {
    const satRule = getActiveSatelliteRule(cls);
    if (!satRule) continue;

    const clsEntries = entriesByClass.get(cls.id) || [];
    const hc17 = checkSatelliteClassHC17(
      cls,
      clsEntries,
      slotMap,
      subjectMap,
      input.assignments,
      teacherBlockedMap,
      hardLocksList,
      activeMaps
    );
    hardViolations.push(...hc17.violations);
    if (hc17.usedFridayFallback) {
      fridayFallbackNotes.push(`${cls.name} (Chiều T6 tuần chẵn)`);
    }
  }

  // Evaluate SC11: Specialist lessons taught at homeroom (phòng của GVCN) due to functional room shortage
  let homeroomFallbackCount = 0;
  let sharedSlotFallbackCount = 0;
  const functionalRoomOccupiedBySlotType = new Set<string>();
  for (const e of entries) {
    const subj = subjectMap.get(e.subjectId);
    const rm = e.roomId ? roomMap.get(e.roomId) : null;
    if (subj && subj.requiredRoomType !== 'homeroom' && rm && rm.roomType === subj.requiredRoomType) {
      functionalRoomOccupiedBySlotType.add(`${e.timeSlotId}:${subj.requiredRoomType}`);
    }
  }
  for (const e of entries) {
    const subj = subjectMap.get(e.subjectId);
    const cls = classMap.get(e.classId);
    if (subj && cls && subj.requiredRoomType !== 'homeroom' && cls.homeroomRoomId && e.roomId === cls.homeroomRoomId) {
      homeroomFallbackCount++;
      if (functionalRoomOccupiedBySlotType.has(`${e.timeSlotId}:${subj.requiredRoomType}`)) {
        sharedSlotFallbackCount++;
      }
    }
  }

  const morningCoreViolations = mathAfternoon + tvAfternoon;
  const gvbmSuboptimalSessions =
    gvbmShortMorningSessions + gvbmSinglePmSessions + gvbmMixedGroupSessions;
  const totalPenalty =
    totalGaps * Math.round(w('SC01', 95) * 0.4) +
    mathAfternoon * Math.round(w('SC02', 90) * 0.5) +
    tvAfternoon * Math.round(w('SC03', 90) * 0.35) +
    overMaxPerDay * Math.round(w('SC07', 65) * 0.3) +
    heavySameDay * Math.round(w('SC04', 75) * 0.15) +
    consecutive3Count * Math.round(w('SC05', 70) * 0.1) +
    lastPeriodViolations * Math.round(w('SC08', 45) * 0.08) +
    imbalancePenalty * Math.round(w('SC09', 50) * 0.1) +
    customConstraintIssues * 18 +
    Math.round(gvbmCohesionPenaltyTotal * 0.08);

  const score = hardViolations.length > 0 ? 0 : Math.max(0, Math.min(100, Math.round(100 - totalPenalty / 8)));

  const softSummary: SolverDiagnostics['softSummary'] = [
    {
      code: 'SC01',
      name: 'Tiết trống xen giữa của giáo viên',
      weight: w('SC01', 95),
      violations: totalGaps,
      impact: totalGaps === 0 ? 'Đạt tối ưu (0 tiết trống)' : `${totalGaps} tiết trống toàn trường`,
    },
    {
      code: 'SC02',
      name: 'Ưu tiên Toán buổi sáng',
      weight: w('SC02', 90),
      violations: mathAfternoon,
      impact: mathAfternoon === 0 ? '100% tiết Toán vào buổi sáng' : `${mathAfternoon} tiết Toán phải xếp buổi chiều`,
    },
    {
      code: 'SC03',
      name: 'Ưu tiên Tiếng Việt buổi sáng',
      weight: w('SC03', 90),
      violations: tvAfternoon,
      impact: tvAfternoon === 0 ? '100% tiết Tiếng Việt vào buổi sáng' : `${tvAfternoon} tiết Tiếng Việt xếp buổi chiều`,
    },
    {
      code: 'SC04',
      name: 'Phân bố môn học trong tuần',
      weight: w('SC04', 75),
      violations: heavySameDay,
      impact: heavySameDay === 0 ? 'Phân bố đều giữa các ngày' : `${heavySameDay} lượt trùng môn trong ngày`,
    },
    {
      code: 'SC05',
      name: 'Hạn chế 3 tiết liên tiếp (GVCN)',
      weight: w('SC05', 70),
      violations: consecutive3Count,
      impact: consecutive3Count === 0 ? 'Không có lượt 3 tiết liên tiếp ngoài GVBM' : `${consecutive3Count} lượt dạy 3 tiết liên tiếp (GVCN)`,
    },
    {
      code: 'SC07',
      name: 'Giới hạn số tiết cùng môn/ngày',
      weight: w('SC07', 65),
      violations: overMaxPerDay,
      impact: overMaxPerDay === 0 ? 'Đạt đầy đủ' : `${overMaxPerDay} lượt vượt số tiết/ngày`,
    },
    {
      code: 'SC08',
      name: 'Tránh tiết cuối buổi với môn chỉ định',
      weight: w('SC08', 45),
      violations: lastPeriodViolations,
      impact: lastPeriodViolations === 0 ? 'Đạt đầy đủ' : `${lastPeriodViolations} tiết nằm cuối buổi`,
    },
    {
      code: 'SC09',
      name: 'Cân bằng tải giảng dạy trong tuần',
      weight: w('SC09', 50),
      violations: imbalancePenalty,
      impact: imbalancePenalty === 0 ? 'Tải giảng dạy cân đối' : `${imbalancePenalty} điểm lệch tải theo ngày`,
    },
    {
      code: 'SC10',
      name: 'Ràng buộc riêng GV & Điểm lẻ sang điểm chính',
      weight: 90,
      violations: customConstraintIssues,
      impact:
        customConstraintIssues === 0
          ? fridayFallbackNotes.length > 0
            ? `Đạt chuẩn · Dùng dự phòng Chiều T6 tuần chẵn: ${fridayFallbackNotes.join(', ')}`
            : 'Đáp ứng tốt ràng buộc dồn tiết GV & ghép buổi điểm lẻ'
          : `${customConstraintIssues} điểm chưa tối ưu về dồn ngày GV / thứ tự tiết điểm lẻ${
              fridayFallbackNotes.length > 0
                ? ` · Dự phòng Chiều T6: ${fridayFallbackNotes.join(', ')}`
                : ''
            }`,
    },
    {
      code: 'SC11',
      name: 'Dạy tại phòng của GVCN khi thiếu phòng chức năng',
      weight: 30,
      violations: homeroomFallbackCount,
      impact:
        homeroomFallbackCount === 0
          ? '100% tiết chuyên biệt xếp đủ phòng chức năng'
          : `${homeroomFallbackCount} tiết chuyên biệt dạy tại phòng của GVCN (${sharedSlotFallbackCount} tiết cùng giờ với lớp học phòng chức năng – GV có thể thỏa thuận đổi phòng trên lưới TKB)`,
    },
    {
      code: 'SC12',
      name: 'GVBM dạy liền tiết (≥3 sáng, ≥2 chiều) & cùng môn cùng khối',
      weight: 85,
      violations: gvbmSuboptimalSessions,
      impact:
        gvbmSuboptimalSessions === 0
          ? 'Đạt tối ưu: GVBM dạy liền tiết đầu buổi, gom cùng môn cùng khối'
          : `${gvbmShortMorningSessions} buổi sáng <3 tiết · ${gvbmSinglePmSessions} buổi chiều 1 tiết · ${gvbmMixedGroupSessions} buổi ghép khác môn/khối`,
    },
  ];

  const status: 'success' | 'suboptimal' | 'infeasible' =
    hardViolations.length > 0
      ? 'infeasible'
      : totalGaps <= 4 && mathAfternoon === 0 && tvAfternoon <= 6 && overMaxPerDay === 0 && customConstraintIssues === 0
      ? 'success'
      : 'suboptimal';

  return {
    status,
    score,
    totalGaps,
    morningCoreViolations,
    diagnostics: {
      hardViolations,
      softSummary,
      teacherGaps,
      afternoonCorePeriods,
      infeasibleReasons: hardViolations,
      infeasibleDetails:
        hardViolations.length > 0 ? buildErrorDetailsFromViolations(hardViolations) : [],
      solverDurationMs,
      totalEntries: entries.length,
      iterations,
    },
  };
}

// Seeded PRNG for deterministic multi-variant generation
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

export type SolverStrategy = 'balanced' | 'morning_core' | 'min_gaps';

export interface SolveOutput {
  entries: PlacedEntry[];
  evaluation: EvaluationResult;
}

/**
 * Thuật toán xếp Thời khóa biểu đồng thời toàn trường:
 * - Giai đoạn 1: Khóa cứng (HC10) + Xếp đồng thời MRV theo độ khó (môn chuyên, phòng chức năng, GV kiêm nhiệm, Toán/TV sáng) + Sửa xung đột bằng hoán đổi dây chuyền (Ejection Chain).
 * - Giai đoạn 2: Tối ưu hóa đa mục tiêu (Simulated Annealing / Local Swap Search) giảm tối đa tiết trống GV (SC01) và ưu tiên Toán/Tiếng Việt buổi sáng (SC02, SC03), bảo toàn tuyệt đối 100% ràng buộc cứng HC01-HC15.
 */
export function solveSchoolTimetable(
  input: SolverInput,
  strategy: SolverStrategy = 'balanced',
  seed = 42
): SolveOutput {
  const startTime = Date.now();
  const validation = validateSchoolYearData(input);
  if (!validation.isValid) {
    const errorIssues = validation.issues.filter((i) => i.severity === 'error');
    const errorDetails: SolverErrorDetail[] = errorIssues.map((i) => ({
      code: i.code,
      severity: i.severity,
      category: i.category,
      message: i.detail ? `${i.message} (${i.detail})` : i.message,
      solution: i.solution || getSolutionForIssue(i),
    }));
    return {
      entries: [],
      evaluation: {
        status: 'infeasible',
        score: 0,
        totalGaps: 0,
        morningCoreViolations: 0,
        diagnostics: {
          hardViolations: errorIssues.map((i) => `${i.code}: ${i.message}`),
          softSummary: [],
          teacherGaps: [],
          afternoonCorePeriods: [],
          infeasibleReasons: errorIssues.map((i) => `${i.code}: ${i.message}`),
          infeasibleDetails: errorDetails,
          solverDurationMs: Date.now() - startTime,
          totalEntries: 0,
          iterations: 0,
        },
      },
    };
  }

  const activeSlots = input.timeSlots
    .filter((s) => s.isActive)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || (a.session === 'morning' ? 0 : 1) - (b.session === 'morning' ? 0 : 1) || a.periodNumber - b.periodNumber);

  const teacherMap = new Map(input.teachers.map((t) => [t.id, t]));
  const classMap = new Map(input.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(input.subjects.map((s) => [s.id, s]));
  // Include ALL timeSlots (active + inactive Friday fallback slots) so slotMap.get() never returns undefined
  const slotMap = new Map(input.timeSlots.map((s) => [s.id, s]));
  const activeRoomsByType = new Map<string, SolverRoom[]>();
  for (const r of input.rooms) {
    if (r.status === 'active') {
      const list = activeRoomsByType.get(r.roomType) || [];
      list.push(r);
      activeRoomsByType.set(r.roomType, list);
    }
  }

  const weightByCode = new Map<string, number>();
  for (const c of input.constraints) {
    weightByCode.set(c.code, c.isEnabled ? c.weight : 0);
  }
  const stratMul = {
    sc01: strategy === 'min_gaps' ? 1.5 : 1.0,
    sc02: strategy === 'morning_core' ? 1.6 : 1.0,
    sc03: strategy === 'morning_core' ? 1.5 : 1.0,
  };
  const wSC01 = (weightByCode.get('SC01') ?? 95) * stratMul.sc01;
  const wSC02 = (weightByCode.get('SC02') ?? 90) * stratMul.sc02;
  const wSC03 = (weightByCode.get('SC03') ?? 90) * stratMul.sc03;
  const wSC04 = weightByCode.get('SC04') ?? 75;
  const wSC05 = weightByCode.get('SC05') ?? 70;
  const wSC07 = weightByCode.get('SC07') ?? 65;
  const wSC08 = weightByCode.get('SC08') ?? 45;

  const teacherUnavail = new Map<number, Set<string>>();
  const teacherConstraintMap = new Map<number, TeacherConstraintRule>();
  for (const t of input.teachers) {
    teacherUnavail.set(t.id, getTeacherBlockedSlotSet(t, input.timeSlots));
    teacherConstraintMap.set(t.id, normalizeTeacherConstraints(t.teacherConstraints));
  }

  const fridayFallbackSlots = input.timeSlots
    .filter((sl) => isFridayAfternoonSlot(sl) && sl.periodNumber >= 1 && sl.periodNumber <= 2)
    .sort((a, b) => a.periodNumber - b.periodNumber);
  const extraFridayFallbackSlots = fridayFallbackSlots.filter((sl) => !sl.isActive);
  const activePlusFridayFallbackSlots = [...activeSlots, ...extraFridayFallbackSlots];

  const satRuleMap = new Map<number, SatelliteCampusRule>();
  const satVisitSlotCountMap = new Map<number, number>();
  for (const cls of input.classes) {
    const rule = getActiveSatelliteRule(cls);
    if (rule) {
      satRuleMap.set(cls.id, rule);
      const cnt =
        rule.visitDay === 0
          ? 4
          : activeSlots.filter(
              (sl) => sl.dayOfWeek === rule.visitDay && sl.session === rule.visitSession
            ).length;
      satVisitSlotCountMap.set(cls.id, cnt);
    }
  }

  const activeMaps = buildActiveSessionMaps(input.timeSlots);
  const classTotalAssignedMap = new Map<number, number>();
  for (const a of input.assignments) {
    const eff = getSatelliteEffectiveTimetablePeriods(
      classMap.get(a.classId),
      subjectMap.get(a.subjectId),
      a.periodsPerWeek
    );
    classTotalAssignedMap.set(a.classId, (classTotalAssignedMap.get(a.classId) || 0) + eff);
  }

  const getCandidateSlots = (classId: number, subjectId: number): SolverTimeSlot[] => {
    const satRule = satRuleMap.get(classId);
    const subj = subjectMap.get(subjectId);
    if (
      satRule &&
      satRule.allowFridayAfternoonFallback !== false &&
      subj &&
      subj.code.trim().toUpperCase() === satRule.primarySubjectCode &&
      extraFridayFallbackSlots.length > 0
    ) {
      return activePlusFridayFallbackSlots;
    }
    return activeSlots;
  };

  // Helper: pick valid room for (classId, subjectId) at timeSlotId given current roomBusy map
  // Prefers active functional rooms of subj.requiredRoomType; falls back to class homeroom if allowed when functional rooms are full/missing.
  function pickFreeRoom(
    classId: number,
    subjectId: number,
    timeSlotId: number,
    roomBusy: Map<string, number>,
    ignoreEntryIdx = -1
  ): number | null | undefined {
    const subj = subjectMap.get(subjectId)!;
    const cls = classMap.get(classId)!;
    if (subj.requiredRoomType === 'homeroom') {
      const rid = cls.homeroomRoomId;
      if (!rid) return undefined;
      const occ = roomBusy.get(`${rid}:${timeSlotId}`);
      if (occ !== undefined && occ !== ignoreEntryIdx) return undefined;
      return rid;
    }
    const candidates = activeRoomsByType.get(subj.requiredRoomType) || [];
    for (const r of candidates) {
      const occ = roomBusy.get(`${r.id}:${timeSlotId}`);
      if (occ === undefined || occ === ignoreEntryIdx) return r.id;
    }
    if (canSubjectUseHomeroomFallback(subj) && cls.homeroomRoomId) {
      const hrOcc = roomBusy.get(`${cls.homeroomRoomId}:${timeSlotId}`);
      if (hrOcc === undefined || hrOcc === ignoreEntryIdx) return cls.homeroomRoomId;
    }
    return undefined;
  }

  // Expand assignments into individual lesson units, subtracting hard-locked slots
  const gvbmTeacherIds = buildGvbmTeacherIdSet(input.classes, input.teachers);

  interface LessonUnit {
    classId: number;
    subjectId: number;
    teacherId: number;
    grade: number;
    classCode: string;
    priority: number;
  }

  const hardLocks = input.lockedSlots.filter((l) => l.lockLevel === 'hard');
  const lockConsume = new Map<string, number>();
  for (const lk of hardLocks) {
    const k = `${lk.classId}:${lk.subjectId}:${lk.teacherId}`;
    lockConsume.set(k, (lockConsume.get(k) || 0) + 1);
  }

  const baseUnits: LessonUnit[] = [];
  const teacherLoad = new Map<number, number>();
  const satCompanionTotalByClass = new Map<number, number>();
  const satPrimaryTotalByClass = new Map<number, number>();
  for (const a of input.assignments) {
    const cls = classMap.get(a.classId);
    const subj = subjectMap.get(a.subjectId);
    const effPeriods = getSatelliteEffectiveTimetablePeriods(cls, subj, a.periodsPerWeek);
    teacherLoad.set(a.teacherId, (teacherLoad.get(a.teacherId) || 0) + effPeriods);
    const satRule = satRuleMap.get(a.classId);
    if (satRule && subj) {
      const codeUp = subj.code.trim().toUpperCase();
      if (codeUp === satRule.primarySubjectCode) {
        satPrimaryTotalByClass.set(
          a.classId,
          (satPrimaryTotalByClass.get(a.classId) || 0) + effPeriods
        );
      } else if (satRule.companionSubjectCodes.includes(codeUp)) {
        satCompanionTotalByClass.set(
          a.classId,
          (satCompanionTotalByClass.get(a.classId) || 0) + effPeriods
        );
      }
    }
  }

  for (const a of input.assignments) {
    const cls = classMap.get(a.classId);
    const subj = subjectMap.get(a.subjectId)!;
    const effPeriods = getSatelliteEffectiveTimetablePeriods(cls, subj, a.periodsPerWeek);
    const k = `${a.classId}:${a.subjectId}:${a.teacherId}`;
    const lockedAlready = lockConsume.get(k) || 0;
    const remaining = Math.max(0, effPeriods - lockedAlready);
    const t = teacherMap.get(a.teacherId)!;
    const tc = teacherConstraintMap.get(t.id)!;
    const satRule = satRuleMap.get(a.classId);
    const subjCodeUp = subj.code.trim().toUpperCase();

    // Priority: satellite primary & companion first, then constrained teachers & scarce rooms, then Toán/TV
    let prio = 0;
    if (satRule && subjCodeUp === satRule.primarySubjectCode) prio += 260;
    else if (satRule && satRule.companionSubjectCodes.includes(subjCodeUp)) prio += 200;
    if (subj.requiredRoomType !== 'homeroom') prio += 100;
    if (subj.subjectType === 'specialist') prio += 60;
    if (a.assignmentType === 'vice_principal' || a.assignmentType === 'team_leader') prio += 70;
    if (subj.code === 'TOAN') prio += 55;
    if (subj.code === 'TV') prio += 50;
    prio += teacherLoad.get(t.id) || 0;
    prio += (teacherUnavail.get(t.id)?.size || 0) * 4;
    if (tc.compactDays || tc.maxTeachingDays !== null) prio += 25;
    if (tc.maxPeriodsPerDay !== null) prio += 30;

    for (let i = 0; i < remaining; i++) {
      baseUnits.push({
        classId: a.classId,
        subjectId: a.subjectId,
        teacherId: a.teacherId,
        grade: cls?.grade ?? 0,
        classCode: cls?.code ?? '',
        priority: prio,
      });
    }
  }

  const rng = createRng(seed);
  let bestEntries: PlacedEntry[] | null = null;
  let bestObj = Infinity;
  let totalIterations = 0;
  let bestFailedAttemptPlaced = -1;
  let bestFailureDiagnostic: SolverErrorDetail | null = null;

  const MAX_RESTARTS = 4;
  for (let attempt = 0; attempt < MAX_RESTARTS; attempt++) {
    const entries: PlacedEntry[] = [];
    const teacherBusy = new Map<string, number>();
    const classBusy = new Map<string, number>();
    const roomBusy = new Map<string, number>();
    const teacherDayLoad = new Map<string, number>();
    const teacherSessionLoad = new Map<string, number>();

    const adjustTeacherLoad = (
      teacherId: number,
      sl: SolverTimeSlot,
      delta: number
    ) => {
      const dk = `${teacherId}:${sl.dayOfWeek}`;
      const nextDay = (teacherDayLoad.get(dk) || 0) + delta;
      if (nextDay <= 0) teacherDayLoad.delete(dk);
      else teacherDayLoad.set(dk, nextDay);

      const sk = `${teacherId}:${sl.dayOfWeek}:${sl.session}`;
      const nextSess = (teacherSessionLoad.get(sk) || 0) + delta;
      if (nextSess <= 0) teacherSessionLoad.delete(sk);
      else teacherSessionLoad.set(sk, nextSess);
    };

    const violatesTeacherLoadLimits = (
      teacherId: number,
      targetSl: SolverTimeSlot,
      leavingSl?: SolverTimeSlot
    ): boolean => {
      const sessCap =
        targetSl.session === 'morning'
          ? TEACHER_MAX_MORNING_PERIODS
          : TEACHER_MAX_AFTERNOON_PERIODS;
      const sameSession =
        Boolean(
          leavingSl &&
            leavingSl.dayOfWeek === targetSl.dayOfWeek &&
            leavingSl.session === targetSl.session
        );
      if (!sameSession) {
        const curSess =
          teacherSessionLoad.get(`${teacherId}:${targetSl.dayOfWeek}:${targetSl.session}`) || 0;
        if (curSess + 1 > sessCap) return true;
      }

      const tc = teacherConstraintMap.get(teacherId);
      const dayCap =
        tc && tc.maxPeriodsPerDay !== null
          ? Math.min(TEACHER_MAX_PERIODS_PER_DAY, tc.maxPeriodsPerDay)
          : TEACHER_MAX_PERIODS_PER_DAY;
      const sameDay = Boolean(leavingSl && leavingSl.dayOfWeek === targetSl.dayOfWeek);
      if (!sameDay) {
        const curDay = teacherDayLoad.get(`${teacherId}:${targetSl.dayOfWeek}`) || 0;
        if (curDay + 1 > dayCap) return true;
      }
      return false;
    };

    const countTeacherDistinctDays = (teacherId: number): number => {
      let count = 0;
      for (let d = 2; d <= 6; d++) {
        if ((teacherDayLoad.get(`${teacherId}:${d}`) || 0) > 0) count++;
      }
      return count;
    };

    const classSessionMask = new Map<string, number>();
    const classSessionCount = new Map<string, number>();
    const classFriPmTinCount = new Map<number, number>();
    const classFriPmNonTinCount = new Map<number, number>();

    const adjustClassTracking = (
      classId: number,
      subjectId: number,
      sl: SolverTimeSlot,
      delta: number
    ) => {
      const sk = `${classId}:${sl.dayOfWeek}:${sl.session}`;
      const nextCnt = (classSessionCount.get(sk) || 0) + delta;
      if (nextCnt <= 0) classSessionCount.delete(sk);
      else classSessionCount.set(sk, nextCnt);

      const bit = 1 << (sl.periodNumber - 1);
      const curMask = classSessionMask.get(sk) || 0;
      const nextMask = delta > 0 ? curMask | bit : curMask & ~bit;
      if (nextMask === 0) classSessionMask.delete(sk);
      else classSessionMask.set(sk, nextMask);

      if (isFridayAfternoonSlot(sl)) {
        const satRule = satRuleMap.get(classId);
        const subj = subjectMap.get(subjectId);
        if (isTinOrSatPrimarySubject(subj, satRule)) {
          const next = (classFriPmTinCount.get(classId) || 0) + delta;
          if (next <= 0) classFriPmTinCount.delete(classId);
          else classFriPmTinCount.set(classId, next);
        } else {
          const next = (classFriPmNonTinCount.get(classId) || 0) + delta;
          if (next <= 0) classFriPmNonTinCount.delete(classId);
          else classFriPmNonTinCount.set(classId, next);
        }
      }
    };

    const place = (entry: PlacedEntry): number => {
      const idx = entries.length;
      entries.push(entry);
      teacherBusy.set(`${entry.teacherId}:${entry.timeSlotId}`, idx);
      classBusy.set(`${entry.classId}:${entry.timeSlotId}`, idx);
      if (entry.roomId) roomBusy.set(`${entry.roomId}:${entry.timeSlotId}`, idx);
      const sl = slotMap.get(entry.timeSlotId);
      if (sl) {
        adjustTeacherLoad(entry.teacherId, sl, 1);
        adjustClassTracking(entry.classId, entry.subjectId, sl, 1);
      }
      return idx;
    };

    const moveEntryTo = (idx: number, newSlotId: number, newRoomId: number | null) => {
      const e = entries[idx];
      const oldSl = slotMap.get(e.timeSlotId);
      const newSl = slotMap.get(newSlotId);
      teacherBusy.delete(`${e.teacherId}:${e.timeSlotId}`);
      classBusy.delete(`${e.classId}:${e.timeSlotId}`);
      if (e.roomId) roomBusy.delete(`${e.roomId}:${e.timeSlotId}`);
      if (oldSl) {
        adjustTeacherLoad(e.teacherId, oldSl, -1);
        adjustClassTracking(e.classId, e.subjectId, oldSl, -1);
      }

      e.timeSlotId = newSlotId;
      e.roomId = newRoomId;
      teacherBusy.set(`${e.teacherId}:${newSlotId}`, idx);
      classBusy.set(`${e.classId}:${newSlotId}`, idx);
      if (newRoomId) roomBusy.set(`${newRoomId}:${newSlotId}`, idx);
      if (newSl) {
        adjustTeacherLoad(e.teacherId, newSl, 1);
        adjustClassTracking(e.classId, e.subjectId, newSl, 1);
      }
    };

    // 1. Place hard locks first (HC10)
    for (const lk of hardLocks) {
      const rid =
        lk.roomId ??
        pickFreeRoom(lk.classId, lk.subjectId, lk.timeSlotId, roomBusy) ??
        classMap.get(lk.classId)?.homeroomRoomId ??
        null;
      place({
        classId: lk.classId,
        subjectId: lk.subjectId,
        teacherId: lk.teacherId,
        roomId: rid,
        timeSlotId: lk.timeSlotId,
        isLocked: true,
        lockLevel: 'hard',
      });
    }

    // Helper: check if slot allowed by active flag, subject allowedSession, teacher blocked days/sessions/slots, satellite rule (HC17), & Friday PM TIN rule (HC19)
    const isSlotBasicValid = (
      classId: number,
      teacherId: number,
      subjectId: number,
      sl: SolverTimeSlot
    ) => {
      const subj = subjectMap.get(subjectId)!;
      const satRule = satRuleMap.get(classId);
      if (!sl.isActive && !isSatelliteFridayFallbackSlot(satRule, subj.code, sl)) return false;
      if (subj.allowedSession === 'morning' && sl.session !== 'morning') return false;
      if (subj.allowedSession === 'afternoon' && sl.session !== 'afternoon') return false;
      if (teacherUnavail.get(teacherId)?.has(slotKey(sl))) return false;
      if (satRule && !isSatellitePrimarySlotAllowed(satRule, subj.code, sl)) return false;

      if (isFridayAfternoonSlot(sl)) {
        const isTin = isTinOrSatPrimarySubject(subj, satRule);
        if (isTin) {
          if (sl.periodNumber > 2) return false;
          if ((classFriPmNonTinCount.get(classId) || 0) > 0) return false;
          // Non-satellite classes with only 1 TIN period should not waste Friday PM (which requires TIN-only)
          if (!satRule && sl.isActive) {
            const clsTinTotal = input.assignments
              .filter((a) => a.classId === classId && isTinSubject(subjectMap.get(a.subjectId)))
              .reduce((s, a) => s + a.periodsPerWeek, 0);
            if (clsTinTotal < 2) return false;
          }
        } else {
          if ((classFriPmTinCount.get(classId) || 0) > 0) return false;
        }
      }
      return true;
    };

    // Track per-class-subject-day counts during placement for soft scoring
    const classSubjDayCount = new Map<string, number>();
    for (const e of entries) {
      const sl = slotMap.get(e.timeSlotId);
      if (!sl) continue;
      const k = `${e.classId}:${e.subjectId}:${sl.dayOfWeek}`;
      classSubjDayCount.set(k, (classSubjDayCount.get(k) || 0) + 1);
    }

    // 1b. Atomic Paired Placement for Satellite Classes (HC17: Tiết 1-2 Tin học + Tiết 3 companion)
    const consumedUnitIndices = new Set<number>();
    const satClassIds = Array.from(satRuleMap.keys());
    if (attempt > 0) {
      satClassIds.sort(() => rng() - 0.5);
    }

    for (const cid of satClassIds) {
      const satRule = satRuleMap.get(cid)!;
      const primaryUnitIndices: number[] = [];
      const companionUnitIndices: number[] = [];
      for (let ui = 0; ui < baseUnits.length; ui++) {
        if (consumedUnitIndices.has(ui)) continue;
        const u = baseUnits[ui];
        if (u.classId !== cid) continue;
        const codeUp = (subjectMap.get(u.subjectId)?.code || '').trim().toUpperCase();
        if (codeUp === satRule.primarySubjectCode) primaryUnitIndices.push(ui);
        else if (satRule.companionSubjectCodes.includes(codeUp)) companionUnitIndices.push(ui);
      }

      const kCount = primaryUnitIndices.length;
      if (kCount >= 2 && kCount <= 3 && (satRule.allowDoubleConsecutive || satRule.allowFridayAfternoonFallback !== false)) {
        const u0 = baseUnits[primaryUnitIndices[0]];
        const allSameAssign = primaryUnitIndices.every(
          (ui) =>
            baseUnits[ui].subjectId === u0.subjectId &&
            baseUnits[ui].teacherId === u0.teacherId
        );
        if (allSameAssign) {
          // Build candidate (day, session) pairs in tier order
          const sessionCandidates: { day: number; session: 'morning' | 'afternoon'; tierCost: number }[] = [];
          for (let d = 2; d <= 6; d++) {
            for (const sess of ['morning', 'afternoon'] as const) {
              const fakeSl = { dayOfWeek: d, session: sess, periodNumber: 1 };
              if (!isSatellitePrimarySlotAllowed(satRule, satRule.primarySubjectCode, fakeSl)) continue;
              let tierCost = 0;
              if (isSatellitePreferredVisitSlot(satRule, fakeSl)) tierCost = 0;
              else if (isMonAmToFriAmSlot(fakeSl)) tierCost = 450;
              else if (d === 6 && sess === 'afternoon') tierCost = 2000;
              else continue;
              sessionCandidates.push({ day: d, session: sess, tierCost });
            }
          }

          let bestChoice: {
            day: number;
            session: 'morning' | 'afternoon';
            slots: SolverTimeSlot[];
            rooms: number[];
            compUnitIdx: number | null;
            compSlot: SolverTimeSlot | null;
            compRoom: number | null;
            score: number;
          } | null = null;

          for (const cand of sessionCandidates) {
            const consecSlots: SolverTimeSlot[] = [];
            let validBlock = true;
            for (let p = 1; p <= kCount; p++) {
              const sl = activeMaps.slotByKey.get(`${cand.day}-${cand.session}-${p}`);
              if (!sl) {
                validBlock = false;
                break;
              }
              if (!isSlotBasicValid(cid, u0.teacherId, u0.subjectId, sl)) {
                validBlock = false;
                break;
              }
              if (teacherBusy.has(`${u0.teacherId}:${sl.id}`) || classBusy.has(`${cid}:${sl.id}`)) {
                validBlock = false;
                break;
              }
              consecSlots.push(sl);
            }
            if (!validBlock) continue;

            // Check teacher daily/session load limits for adding kCount lessons in this session
            const tc = teacherConstraintMap.get(u0.teacherId);
            const sessCap =
              cand.session === 'morning' ? TEACHER_MAX_MORNING_PERIODS : TEACHER_MAX_AFTERNOON_PERIODS;
            const curSess = teacherSessionLoad.get(`${u0.teacherId}:${cand.day}:${cand.session}`) || 0;
            if (curSess + kCount > sessCap) continue;
            const dayCap =
              tc && tc.maxPeriodsPerDay !== null
                ? Math.min(TEACHER_MAX_PERIODS_PER_DAY, tc.maxPeriodsPerDay)
                : TEACHER_MAX_PERIODS_PER_DAY;
            const curDay = teacherDayLoad.get(`${u0.teacherId}:${cand.day}`) || 0;
            if (curDay + kCount > dayCap) continue;

            // Pick rooms for each slot of the consecutive block
            const blockRooms: number[] = [];
            for (const sl of consecSlots) {
              const r = pickFreeRoom(cid, u0.subjectId, sl.id, roomBusy);
              if (r === undefined || r === null) {
                validBlock = false;
                break;
              }
              blockRooms.push(r);
            }
            if (!validBlock) continue;

            let score = cand.tierCost + rng() * 5;
            let compUnitIdx: number | null = null;
            let compSlot: SolverTimeSlot | null = null;
            let compRoom: number | null = null;

            // Check if a companion subject can immediately follow at Tiết kCount + 1 (non-Friday PM)
            if (!(cand.day === 6 && cand.session === 'afternoon') && companionUnitIndices.length > 0) {
              const nextSl = activeMaps.slotByKey.get(`${cand.day}-${cand.session}-${kCount + 1}`);
              if (nextSl && nextSl.isActive && !classBusy.has(`${cid}:${nextSl.id}`)) {
                for (const cui of companionUnitIndices) {
                  const cu = baseUnits[cui];
                  if (!isSlotBasicValid(cid, cu.teacherId, cu.subjectId, nextSl)) continue;
                  if (violatesTeacherLoadLimits(cu.teacherId, nextSl)) continue;
                  if (teacherBusy.has(`${cu.teacherId}:${nextSl.id}`)) continue;
                  const cRoom = pickFreeRoom(cid, cu.subjectId, nextSl.id, roomBusy);
                  if (cRoom !== undefined && cRoom !== null) {
                    compUnitIdx = cui;
                    compSlot = nextSl;
                    compRoom = cRoom;
                    score -= 400;
                    break;
                  }
                }
              } else if (nextSl && nextSl.isActive) {
                score += 200;
              }
            }

            if (!bestChoice || score < bestChoice.score) {
              bestChoice = {
                day: cand.day,
                session: cand.session,
                slots: consecSlots,
                rooms: blockRooms,
                compUnitIdx,
                compSlot,
                compRoom,
                score,
              };
            }
          }

          if (bestChoice) {
            for (let i = 0; i < kCount; i++) {
              consumedUnitIndices.add(primaryUnitIndices[i]);
              place({
                classId: cid,
                subjectId: u0.subjectId,
                teacherId: u0.teacherId,
                roomId: bestChoice.rooms[i],
                timeSlotId: bestChoice.slots[i].id,
                isLocked: false,
                lockLevel: 'none',
              });
              const dk = `${cid}:${u0.subjectId}:${bestChoice.day}`;
              classSubjDayCount.set(dk, (classSubjDayCount.get(dk) || 0) + 1);
            }
            if (bestChoice.compUnitIdx !== null && bestChoice.compSlot && bestChoice.compRoom !== null) {
              const cu = baseUnits[bestChoice.compUnitIdx];
              consumedUnitIndices.add(bestChoice.compUnitIdx);
              place({
                classId: cid,
                subjectId: cu.subjectId,
                teacherId: cu.teacherId,
                roomId: bestChoice.compRoom,
                timeSlotId: bestChoice.compSlot.id,
                isLocked: false,
                lockLevel: 'none',
              });
              const dk = `${cid}:${cu.subjectId}:${bestChoice.day}`;
              classSubjDayCount.set(dk, (classSubjDayCount.get(dk) || 0) + 1);
            }
          }
        }
      }
    }

    // Sort remaining units by MRV priority while clustering same (teacher, subject, grade) for GVBM
    const clusterJitter = new Map<string, number>();
    const getClusterJitter = (u: LessonUnit): number => {
      if (attempt === 0) return 0;
      const k = `${u.teacherId}:${u.subjectId}:${u.grade}`;
      let val = clusterJitter.get(k);
      if (val === undefined) {
        val = (rng() - 0.5) * 18;
        clusterJitter.set(k, val);
      }
      return val;
    };
    const units = baseUnits
      .filter((_, idx) => !consumedUnitIndices.has(idx))
      .sort((a, b) => {
        const pDiff =
          b.priority + getClusterJitter(b) - (a.priority + getClusterJitter(a));
        if (Math.abs(pDiff) > 0.001) return pDiff;
        if (a.teacherId !== b.teacherId) return a.teacherId - b.teacherId;
        if (a.subjectId !== b.subjectId) return a.subjectId - b.subjectId;
        if (a.grade !== b.grade) return a.grade - b.grade;
        return a.classCode.localeCompare(b.classCode);
      });

    let failed = false;
    for (const u of units) {
      const subj = subjectMap.get(u.subjectId)!;
      const tc = teacherConstraintMap.get(u.teacherId)!;
      const satRule = satRuleMap.get(u.classId);
      const subjCodeUp = subj.code.trim().toUpperCase();
      const isSatPrimary = Boolean(satRule && subjCodeUp === satRule.primarySubjectCode);
      const isSatCompanion = Boolean(satRule && satRule.companionSubjectCodes.includes(subjCodeUp));

      let bestSlot: SolverTimeSlot | null = null;
      let bestRoom: number | null = null;
      let bestSlotCost = Infinity;

      const candidateSlots = getCandidateSlots(u.classId, u.subjectId);
      for (const sl of candidateSlots) {
        if (!isSlotBasicValid(u.classId, u.teacherId, u.subjectId, sl)) continue;
        if (violatesTeacherLoadLimits(u.teacherId, sl)) continue;
        if (teacherBusy.has(`${u.teacherId}:${sl.id}`)) continue;
        if (classBusy.has(`${u.classId}:${sl.id}`)) continue;
        const freeRoom = pickFreeRoom(u.classId, u.subjectId, sl.id, roomBusy);
        if (freeRoom === undefined) continue;

        // Heuristic cost for choosing this slot
        let cost = rng() * 3;
        const dayCnt = classSubjDayCount.get(`${u.classId}:${u.subjectId}:${sl.dayOfWeek}`) || 0;
        const inSatVisitSession = Boolean(
          satRule &&
            satRule.visitDay >= 2 &&
            sl.dayOfWeek === satRule.visitDay &&
            sl.session === satRule.visitSession
        );

        const exemptSameDay =
          (isSatPrimary &&
            (satRule?.allowDoubleConsecutive || isFridayAfternoonSlot(sl)) &&
            dayCnt < Math.max(2, satRule?.consecutivePeriods || 2)) ||
          (isSatCompanion && inSatVisitSession && dayCnt < 2);

        if (!exemptSameDay) {
          if (dayCnt >= subj.maxPerDay) cost += 180;
          else if (dayCnt > 0) cost += subj.code === 'TV' ? 12 : 45;
        }

        // Satellite primary subject: 3-tier priority (preferred -> other Mon AM..Fri AM -> Friday afternoon fallback) + consecutive T1-T2
        if (isSatPrimary && satRule) {
          if (!isSatellitePreferredVisitSlot(satRule, sl)) {
            if (isFridayAfternoonSlot(sl)) {
              cost += 1600;
            } else if (isMonAmToFriAmSlot(sl)) {
              cost += 420;
            }
          }
          cost += sl.periodNumber * 18;
          const existingPrimarySlots = entries
            .filter((e) => e.classId === u.classId && e.subjectId === u.subjectId)
            .map((e) => slotMap.get(e.timeSlotId))
            .filter((x): x is SolverTimeSlot => Boolean(x));

          if (existingPrimarySlots.length > 0 && (satRule.allowDoubleConsecutive || isFridayAfternoonSlot(sl))) {
            const sameSess = existingPrimarySlots.some(
              (esl) => esl.dayOfWeek === sl.dayOfWeek && esl.session === sl.session
            );
            const hasAdjSameSubj = existingPrimarySlots.some(
              (esl) =>
                esl.dayOfWeek === sl.dayOfWeek &&
                esl.session === sl.session &&
                Math.abs(esl.periodNumber - sl.periodNumber) === 1
            );
            if (hasAdjSameSubj) cost -= 320;
            else if (sameSess) cost -= 80;
            else cost += 350;
          }
        }

        // Satellite companion subjects: fill the rest of (visitDay, visitSession) right after primary subject
        if (isSatCompanion && satRule && satRule.visitDay >= 2) {
          const primaryCount = satPrimaryTotalByClass.get(u.classId) || 0;
          if (inSatVisitSession) {
            if (sl.periodNumber > primaryCount) {
              cost -= 240 - sl.periodNumber * 8;
            } else {
              cost += 120; // avoid placing companion BEFORE primary IT periods
            }
          } else {
            cost += 85;
          }
        } else if (satRule && satRule.visitDay >= 2 && !isSatPrimary && inSatVisitSession) {
          // Keep visit session available for companion subjects if any exist
          const compTotal = satCompanionTotalByClass.get(u.classId) || 0;
          if (compTotal > 0) cost += 65;
        }

        // Teacher compact-days / max-teaching-days preference
        if (tc.compactDays || tc.maxTeachingDays !== null) {
          const tDayCnt = teacherDayLoad.get(`${u.teacherId}:${sl.dayOfWeek}`) || 0;
          if (tDayCnt > 0) {
            cost -= 45;
          } else {
            const distinctDays = countTeacherDistinctDays(u.teacherId);
            if (tc.maxTeachingDays !== null && distinctDays >= tc.maxTeachingDays) {
              cost += 220;
            } else if (tc.compactDays) {
              cost += 55;
            }
          }
        }

        // Prefer morning for Toán & TV
        if (subj.code === 'TOAN' && sl.session === 'afternoon') cost += wSC02 * 2.5;
        if (subj.code === 'TV' && sl.session === 'afternoon') cost += wSC03 * 2.0;
        if (subj.preferredSession === 'afternoon' && sl.session === 'morning') cost += 25;
        if (subj.preferredSession === 'morning' && sl.session === 'afternoon') cost += 35;

        // Encourage compact teacher sessions (avoid gaps!) & GVBM consecutive same-subject-same-grade blocks
        const isGvbmTeacher = gvbmTeacherIds.has(u.teacherId);
        const uGrade = classMap.get(u.classId)?.grade ?? 0;
        const sessExisting: { p: number; subjectId: number; grade: number }[] = [];
        for (const otherSl of candidateSlots) {
          if (otherSl.dayOfWeek === sl.dayOfWeek && otherSl.session === sl.session) {
            const occIdx = teacherBusy.get(`${u.teacherId}:${otherSl.id}`);
            if (occIdx !== undefined) {
              const occE = entries[occIdx];
              sessExisting.push({
                p: otherSl.periodNumber,
                subjectId: occE.subjectId,
                grade: classMap.get(occE.classId)?.grade ?? 0,
              });
            }
          }
        }
        if (isGvbmTeacher) {
          if (sessExisting.length === 0) {
            cost += (sl.periodNumber - 1) * 55;
          } else {
            const pArr = sessExisting.map((x) => x.p);
            pArr.push(sl.periodNumber);
            pArr.sort((a, b) => a - b);
            const minP = pArr[0];
            const maxP = pArr[pArr.length - 1];
            const newLen = pArr.length;
            const newGaps = maxP - minP + 1 - newLen;
            if (newGaps > 0) {
              cost += newGaps * 260;
            } else {
              if (sl.session === 'morning') {
                cost -= newLen <= 3 ? 195 : 115;
              } else {
                cost -= newLen >= 2 ? 175 : 100;
              }
              cost += (minP - 1) * 42;
            }

            const hasSameSubjGrade = sessExisting.some(
              (x) => x.subjectId === u.subjectId && x.grade === uGrade
            );
            const hasAdjSameSubjGrade = sessExisting.some(
              (x) =>
                x.subjectId === u.subjectId &&
                x.grade === uGrade &&
                Math.abs(x.p - sl.periodNumber) === 1
            );
            const hasSameSubj = sessExisting.some((x) => x.subjectId === u.subjectId);
            const hasSameGrade = sessExisting.some((x) => x.grade === uGrade);
            if (hasSameSubjGrade) {
              cost -= 175 + (hasAdjSameSubjGrade ? 35 : 0);
            } else if (hasSameSubj || hasSameGrade) {
              cost += 45;
            } else {
              cost += 120;
            }
          }
        } else {
          const hasAdjacentTeacher = sessExisting.some(
            (x) => Math.abs(x.p - sl.periodNumber) === 1
          );
          if (hasAdjacentTeacher) cost -= 32;
          else if (sessExisting.length > 0) cost += 48; // would create a gap!
        }

        // Avoid last period if configured
        if (
          subj.avoidLastPeriod &&
          ((sl.session === 'morning' && sl.periodNumber === 4) ||
            (sl.session === 'afternoon' && sl.periodNumber === 3))
        ) {
          cost += 18;
        }

        // HC19 session completeness & contiguity guidance (4 morning / 3 afternoon / zero gaps / Friday PM TIN)
        const activeSessPeriods =
          sl.session === 'morning'
            ? activeMaps.activeMorningByDay.get(sl.dayOfWeek) || []
            : activeMaps.activeAfternoonByDay.get(sl.dayOfWeek) || [];
        const curSessCnt =
          classSessionCount.get(`${u.classId}:${sl.dayOfWeek}:${sl.session}`) || 0;
        const expectedNextP = activeSessPeriods[curSessCnt];
        const clsTotalAssigned = classTotalAssignedMap.get(u.classId) || 0;
        if (sl.periodNumber === expectedNextP) {
          cost -= 280;
        } else if (expectedNextP !== undefined && sl.periodNumber > expectedNextP) {
          if (
            isGvbmTeacher &&
            sl.session === 'morning' &&
            clsTotalAssigned >= activeMaps.totalActiveMorningSlots
          ) {
            // Class mornings always reach 4/4 via GVCN; let GVBM freely take T2/T3 to form consecutive blocks
            cost += 15;
          } else {
            cost += 550; // discourage internal holes / skipping Tiết 1
          }
        }
        if (clsTotalAssigned >= activeMaps.totalActiveMorningSlots) {
          if (sl.session === 'morning') {
            cost -= 180;
          } else if (!(isFridayAfternoonSlot(sl) && isTinOrSatPrimarySubject(subj, satRule))) {
            let startedRegularAfternoons = 0;
            for (let d = 2; d <= 6; d++) {
              if (d === 6 && (classFriPmTinCount.get(u.classId) || 0) > 0) continue;
              if ((classSessionCount.get(`${u.classId}:${d}:afternoon`) || 0) > 0) {
                startedRegularAfternoons++;
              }
            }
            const friPmTinReserved =
              (classFriPmTinCount.get(u.classId) || 0) > 0
                ? classFriPmTinCount.get(u.classId) || 0
                : 0;
            const remAfternoons = Math.max(
              0,
              clsTotalAssigned - friPmTinReserved - activeMaps.totalActiveMorningSlots
            );
            const neededAfternoons = Math.ceil(remAfternoons / 3);
            if (curSessCnt > 0 && curSessCnt < 3) {
              cost -= 260;
            } else if (curSessCnt === 0 && startedRegularAfternoons >= neededAfternoons) {
              cost += 1200;
            }
          }
        }

        // Discourage placing non-satellite TIN onto active Friday PM unless explicitly needed
        if (!satRule && isTinSubject(subj) && isFridayAfternoonSlot(sl)) {
          cost += 650;
        }

        // Mild preference for functional room over homeroom fallback when available
        const clsObj = classMap.get(u.classId);
        if (
          subj.requiredRoomType !== 'homeroom' &&
          clsObj?.homeroomRoomId &&
          freeRoom === clsObj.homeroomRoomId
        ) {
          cost += 38;
        }

        if (cost < bestSlotCost) {
          bestSlotCost = cost;
          bestSlot = sl;
          bestRoom = freeRoom;
        }
      }

      if (bestSlot) {
        place({
          classId: u.classId,
          subjectId: u.subjectId,
          teacherId: u.teacherId,
          roomId: bestRoom,
          timeSlotId: bestSlot.id,
          isLocked: false,
          lockLevel: 'none',
        });
        const dk = `${u.classId}:${u.subjectId}:${bestSlot.dayOfWeek}`;
        classSubjDayCount.set(dk, (classSubjDayCount.get(dk) || 0) + 1);
      } else {
        // Ejection-chain repair: find a slot where only 1 non-locked entry blocks us and relocate that blocker
        let repaired = false;
        for (const sl of candidateSlots) {
          if (!isSlotBasicValid(u.classId, u.teacherId, u.subjectId, sl)) continue;
          if (violatesTeacherLoadLimits(u.teacherId, sl)) continue;
          const tBlk = teacherBusy.get(`${u.teacherId}:${sl.id}`);
          const cBlk = classBusy.get(`${u.classId}:${sl.id}`);
          const blockers = new Set<number>();
          if (tBlk !== undefined) blockers.add(tBlk);
          if (cBlk !== undefined) blockers.add(cBlk);

          if (blockers.size === 1) {
            const bIdx = [...blockers][0];
            const bEntry = entries[bIdx];
            if (bEntry.lockLevel === 'hard') continue;
            const bOldSl = slotMap.get(bEntry.timeSlotId);
            if (!bOldSl) continue;

            // Try relocating bEntry to another valid free slot
            for (const altSl of getCandidateSlots(bEntry.classId, bEntry.subjectId)) {
              if (altSl.id === sl.id) continue;
              if (!isSlotBasicValid(bEntry.classId, bEntry.teacherId, bEntry.subjectId, altSl)) continue;
              if (violatesTeacherLoadLimits(bEntry.teacherId, altSl, bOldSl)) continue;
              if (teacherBusy.has(`${bEntry.teacherId}:${altSl.id}`)) continue;
              if (classBusy.has(`${bEntry.classId}:${altSl.id}`)) continue;
              const altRoom = pickFreeRoom(bEntry.classId, bEntry.subjectId, altSl.id, roomBusy, bIdx);
              if (altRoom === undefined) continue;

              // Temporarily move blocker and check if u now gets a valid room at sl
              const oldSlotId = bEntry.timeSlotId;
              const oldRoomId = bEntry.roomId;
              moveEntryTo(bIdx, altSl.id, altRoom);
              const uRoom = pickFreeRoom(u.classId, u.subjectId, sl.id, roomBusy);
              if (uRoom !== undefined && !violatesTeacherLoadLimits(u.teacherId, sl)) {
                place({
                  classId: u.classId,
                  subjectId: u.subjectId,
                  teacherId: u.teacherId,
                  roomId: uRoom,
                  timeSlotId: sl.id,
                  isLocked: false,
                  lockLevel: 'none',
                });
                repaired = true;
                break;
              } else {
                moveEntryTo(bIdx, oldSlotId, oldRoomId);
              }
            }
          }
          if (repaired) break;
        }
        if (!repaired) {
          if (entries.length > bestFailedAttemptPlaced) {
            bestFailedAttemptPlaced = entries.length;
            const clsObj = classMap.get(u.classId);
            const tObj = teacherMap.get(u.teacherId);
            let basicValidCnt = 0;
            let loadOkCnt = 0;
            let teacherFreeCnt = 0;
            let classFreeCnt = 0;
            let bothFreeCnt = 0;
            let roomFreeCnt = 0;
            for (const sl of candidateSlots) {
              if (!isSlotBasicValid(u.classId, u.teacherId, u.subjectId, sl)) continue;
              basicValidCnt++;
              if (violatesTeacherLoadLimits(u.teacherId, sl)) continue;
              loadOkCnt++;
              const tFree = !teacherBusy.has(`${u.teacherId}:${sl.id}`);
              const cFree = !classBusy.has(`${u.classId}:${sl.id}`);
              if (tFree) teacherFreeCnt++;
              if (cFree) classFreeCnt++;
              if (tFree && cFree) {
                bothFreeCnt++;
                if (pickFreeRoom(u.classId, u.subjectId, sl.id, roomBusy) !== undefined) {
                  roomFreeCnt++;
                }
              }
            }

            let diagCode = 'SOLVER_CONFLICT';
            let diagCategory = 'Xung đột tổ hợp lịch';
            let diagMsg = `Không tìm được tiết trống phù hợp để xếp môn ${subj.name} cho lớp ${clsObj?.name || u.classId} (GV ${tObj?.fullName || u.teacherId} - ${tObj?.code || ''}) sau khi đã xếp được ${entries.length}/${hardLocks.length + baseUnits.length} tiết.`;
            let diagSolution =
              'Kiểm tra lại lịch nghỉ/buổi nghỉ và giới hạn tiết/ngày của giáo viên này, kiểm tra tiết khóa cứng hoặc giảm độ chặt của các ràng buộc cùng buổi.';

            if (basicValidCnt === 0) {
              if (isSatPrimary && satRule) {
                diagCode = 'HC17';
                diagCategory = 'Quy tắc lớp điểm lẻ';
                diagMsg = `Lớp điểm lẻ ${clsObj?.name || u.classId} không có tiết khả dụng hợp lệ cho môn ${subj.name} (GV ${tObj?.fullName || ''}) theo khung giờ sang điểm chính.`;
                diagSolution =
                  'Vào mục "Lớp học" → Cấu hình điểm lẻ bật tùy chọn dự phòng Chiều Thứ 6 (tuần chẵn) hoặc đổi buổi sang điểm chính; đồng thời kiểm tra lịch nghỉ của giáo viên dạy môn này.';
              } else {
                diagCode = 'HC01';
                diagCategory = 'Lịch nghỉ GV / Buổi học môn';
                diagMsg = `Môn ${subj.name} (lớp ${clsObj?.name || ''}) chỉ cho phép học buổi "${subj.allowedSession === 'morning' ? 'Sáng' : subj.allowedSession === 'afternoon' ? 'Chiều' : 'Cả ngày'}" nhưng bị trùng hoàn toàn với lịch nghỉ hoặc khung giờ tắt của GV ${tObj?.fullName || ''}.`;
                diagSolution =
                  'Vào mục "Giáo viên" để mở thêm buổi dạy cho giáo viên này, hoặc vào mục "Môn học" đổi "Buổi được phép" sang "Cả sáng và chiều".';
              }
            } else if (loadOkCnt === 0) {
              diagCode = 'HC18';
              diagCategory = 'Giới hạn tiết/buổi hoặc tiết/ngày của GV';
              diagMsg = `GV ${tObj?.fullName || ''} (${tObj?.code || ''}) đã chạm trần số tiết tối đa/buổi hoặc tối đa/ngày ở tất cả các ngày khả dụng khi xếp môn ${subj.name} cho lớp ${clsObj?.name || ''}.`;
              diagSolution =
                'Vào mục "Giáo viên" → Ràng buộc riêng để tăng "Số tiết tối đa/ngày" hoặc gỡ bớt ngày/buổi nghỉ; hoặc san sẻ bớt lớp sang giáo viên khác ở mục "Phân công chuyên môn".';
            } else if (bothFreeCnt > 0 && roomFreeCnt === 0) {
              diagCode = 'HC03';
              diagCategory = 'Thiếu phòng chức năng';
              diagMsg = `Lớp ${clsObj?.name || ''} và GV ${tObj?.fullName || ''} cùng rảnh tại ${bothFreeCnt} tiết cho môn ${subj.name}, nhưng toàn bộ phòng chức năng loại "${subj.requiredRoomType}" đều đã kín.`;
              diagSolution =
                'Vào mục "Phòng học" bổ sung thêm phòng chức năng tương ứng, hoặc vào mục "Môn học" bật tùy chọn "Thiếu phòng chức năng thì GV đến phòng của GVCN dạy", hoặc giãn bớt lịch khóa cứng dùng phòng này.';
            } else if (teacherFreeCnt === 0 || classFreeCnt === 0 || bothFreeCnt === 0) {
              diagCode = 'HC01';
              diagCategory = 'Giao nhau lịch trống GV & Lớp';
              diagMsg = `Không có tiết nào mà cả GV ${tObj?.fullName || ''} (${tObj?.code || ''}) và lớp ${clsObj?.name || ''} cùng rảnh để xếp môn ${subj.name} (GV còn ${teacherFreeCnt} tiết rảnh, lớp còn ${classFreeCnt} tiết rảnh nhưng lệch khung giờ nhau).`;
              diagSolution =
                'Vào mục "Tiết khóa cứng" để nới bớt các tiết khóa liên quan đến lớp hoặc giáo viên này, kiểm tra lại ngày nghỉ của giáo viên ở mục "Giáo viên", hoặc bật thêm tiết ở "Khung thời gian".';
            }

            bestFailureDiagnostic = {
              code: diagCode,
              severity: 'error',
              category: diagCategory,
              message: diagMsg,
              solution: diagSolution,
            };
          }
          failed = true;
          break;
        }
      }
    }

    if (failed) continue;

    // Helper: fast deterministic HC17 + HC19 violation counter for SA objective & repair
    const countHC17AndHC19Violations = (): number => {
      let hcViol = 0;
      const eByClass = new Map<number, PlacedEntry[]>();
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const arr = eByClass.get(e.classId);
        if (arr) arr.push(e);
        else eByClass.set(e.classId, [e]);
      }
      for (const cls of input.classes) {
        const clsEntries = eByClass.get(cls.id) || [];
        const hc19 = checkClassSessionHC19(cls, clsEntries, slotMap, subjectMap, activeMaps);
        hcViol += hc19.violations.length;
        if (satRuleMap.has(cls.id)) {
          const hc17 = checkSatelliteClassHC17(
            cls,
            clsEntries,
            slotMap,
            subjectMap,
            input.assignments,
            teacherUnavail,
            hardLocks,
            activeMaps
          );
          hcViol += hc17.violations.length;
        }
      }
      return hcViol;
    };

    // Deterministic HC19 Repair Pass (closes internal gaps, fills mornings to 4, consolidates partial afternoons)
    const repairHC19Sessions = () => {
      for (let pass = 0; pass < 4; pass++) {
        let changed = false;
        for (const cls of input.classes) {
          const satRule = satRuleMap.get(cls.id);
          const hasFriPmTin = (classFriPmTinCount.get(cls.id) || 0) > 0;

          // A. Close internal session gaps & shift to Tiết 1
          for (let d = 2; d <= 6; d++) {
            for (const sess of ['morning', 'afternoon'] as const) {
              const targetPeriods =
                d === 6 && sess === 'afternoon' && hasFriPmTin
                  ? [1, 2]
                  : sess === 'morning'
                  ? activeMaps.activeMorningByDay.get(d) || []
                  : activeMaps.activeAfternoonByDay.get(d) || [];
              const sessEntries: { idx: number; period: number; sl: SolverTimeSlot }[] = [];
              for (let idx = 0; idx < entries.length; idx++) {
                const e = entries[idx];
                if (e.classId !== cls.id) continue;
                const sl = slotMap.get(e.timeSlotId);
                if (sl && sl.dayOfWeek === d && sl.session === sess) {
                  sessEntries.push({ idx, period: sl.periodNumber, sl });
                }
              }
              sessEntries.sort((a, b) => a.period - b.period);
              for (let k = 0; k < sessEntries.length && k < targetPeriods.length; k++) {
                const item = sessEntries[k];
                const desiredP = targetPeriods[k];
                if (item.period > desiredP && entries[item.idx].lockLevel !== 'hard') {
                  const targetSl = activeMaps.slotByKey.get(`${d}-${sess}-${desiredP}`);
                  if (!targetSl) continue;
                  const e = entries[item.idx];
                  let fixedThisItem = false;
                  if (
                    isSlotBasicValid(e.classId, e.teacherId, e.subjectId, targetSl) &&
                    !violatesTeacherLoadLimits(e.teacherId, targetSl, item.sl) &&
                    !teacherBusy.has(`${e.teacherId}:${targetSl.id}`) &&
                    !classBusy.has(`${e.classId}:${targetSl.id}`)
                  ) {
                    const rm = pickFreeRoom(e.classId, e.subjectId, targetSl.id, roomBusy, item.idx);
                    if (rm !== undefined) {
                      moveEntryTo(item.idx, targetSl.id, rm);
                      changed = true;
                      fixedThisItem = true;
                    }
                  }
                  if (!fixedThisItem) {
                    const sCodeItem = (subjectMap.get(e.subjectId)?.code || '').trim().toUpperCase();
                    const isItemSatPinned = Boolean(
                      satRule &&
                        (sCodeItem === satRule.primarySubjectCode ||
                          (item.sl.dayOfWeek === satRule.visitDay &&
                            item.sl.session === satRule.visitSession &&
                            satRule.companionSubjectCodes.includes(sCodeItem)))
                    );
                    if (!isItemSatPinned) {
                      for (let otherIdx = 0; otherIdx < entries.length; otherIdx++) {
                        if (otherIdx === item.idx) continue;
                        const o = entries[otherIdx];
                        if (o.classId !== cls.id || o.lockLevel === 'hard') continue;
                        const oSl = slotMap.get(o.timeSlotId);
                        if (!oSl || (oSl.dayOfWeek === d && oSl.session === sess)) continue;
                        const sCodeO = (subjectMap.get(o.subjectId)?.code || '').trim().toUpperCase();
                        if (
                          satRule &&
                          (sCodeO === satRule.primarySubjectCode ||
                            (oSl.dayOfWeek === satRule.visitDay &&
                              oSl.session === satRule.visitSession &&
                              satRule.companionSubjectCodes.includes(sCodeO)))
                        ) {
                          continue;
                        }
                        if (!isSlotBasicValid(cls.id, o.teacherId, o.subjectId, targetSl)) continue;
                        if (!isSlotBasicValid(cls.id, e.teacherId, e.subjectId, oSl)) continue;
                        if (e.teacherId !== o.teacherId) {
                          if (violatesTeacherLoadLimits(o.teacherId, targetSl, oSl)) continue;
                          if (violatesTeacherLoadLimits(e.teacherId, oSl, item.sl)) continue;
                        } else if (violatesTeacherLoadLimits(o.teacherId, targetSl, item.sl)) {
                          continue;
                        }
                        if (teacherBusy.has(`${o.teacherId}:${targetSl.id}`)) continue;
                        if (classBusy.has(`${o.classId}:${targetSl.id}`)) continue;
                        const tOccAtO = teacherBusy.get(`${e.teacherId}:${oSl.id}`);
                        if (tOccAtO !== undefined && tOccAtO !== otherIdx) continue;

                        const rmO = pickFreeRoom(o.classId, o.subjectId, targetSl.id, roomBusy, otherIdx);
                        if (rmO === undefined) continue;
                        const prevORoom = o.roomId;
                        if (prevORoom) roomBusy.delete(`${prevORoom}:${oSl.id}`);
                        const rmE = pickFreeRoom(e.classId, e.subjectId, oSl.id, roomBusy, item.idx);
                        if (rmE === undefined) {
                          if (prevORoom) roomBusy.set(`${prevORoom}:${oSl.id}`, otherIdx);
                          continue;
                        }
                        if (prevORoom) roomBusy.set(`${prevORoom}:${oSl.id}`, otherIdx);

                        const oldOSlotId = oSl.id;
                        moveEntryTo(otherIdx, targetSl.id, rmO);
                        moveEntryTo(item.idx, oldOSlotId, rmE);
                        changed = true;
                        fixedThisItem = true;
                        break;
                      }
                    }
                  }
                  if (fixedThisItem) break;
                }
              }
            }
          }

          // B. Move from partial/last afternoon into incomplete < 4 morning
          const clsTotal = classTotalAssignedMap.get(cls.id) || 0;
          const friPmCount = hasFriPmTin ? classSessionCount.get(`${cls.id}:6:afternoon`) || 0 : 0;
          const regularCount = clsTotal - friPmCount;
          if (regularCount >= activeMaps.totalActiveMorningSlots) {
            for (let dM = 2; dM <= 6; dM++) {
              const mCap = (activeMaps.activeMorningByDay.get(dM) || []).length;
              if (mCap !== 4) continue;
              const mCnt = classSessionCount.get(`${cls.id}:${dM}:morning`) || 0;
              if (mCnt >= 4) continue;
              const targetMPeriod = (activeMaps.activeMorningByDay.get(dM) || [])[mCnt];
              const targetMSlot = activeMaps.slotByKey.get(`${dM}-morning-${targetMPeriod}`);
              if (!targetMSlot || classBusy.has(`${cls.id}:${targetMSlot.id}`)) continue;

              // Prefer pulling from smallest non-Friday-TIN afternoon
              const aftDays = [2, 3, 4, 5, 6]
                .filter((dA) => !(dA === 6 && hasFriPmTin))
                .map((dA) => ({
                  dA,
                  cnt: classSessionCount.get(`${cls.id}:${dA}:afternoon`) || 0,
                }))
                .filter((x) => x.cnt > 0)
                .sort((a, b) => a.cnt - b.cnt);

              let filled = false;
              for (const { dA } of aftDays) {
                for (let idx = 0; idx < entries.length; idx++) {
                  const e = entries[idx];
                  if (e.classId !== cls.id || e.lockLevel === 'hard') continue;
                  const sl = slotMap.get(e.timeSlotId);
                  if (!sl || sl.dayOfWeek !== dA || sl.session !== 'afternoon') continue;
                  const subj = subjectMap.get(e.subjectId);
                  const sCodeUp = (subj?.code || '').trim().toUpperCase();
                  if (
                    satRule &&
                    (sCodeUp === satRule.primarySubjectCode ||
                      (sl.dayOfWeek === satRule.visitDay &&
                        sl.session === satRule.visitSession &&
                        satRule.companionSubjectCodes.includes(sCodeUp)))
                  ) {
                    continue;
                  }
                  if (
                    isSlotBasicValid(e.classId, e.teacherId, e.subjectId, targetMSlot) &&
                    !violatesTeacherLoadLimits(e.teacherId, targetMSlot, sl) &&
                    !teacherBusy.has(`${e.teacherId}:${targetMSlot.id}`)
                  ) {
                    const rm = pickFreeRoom(e.classId, e.subjectId, targetMSlot.id, roomBusy, idx);
                    if (rm !== undefined) {
                      moveEntryTo(idx, targetMSlot.id, rm);
                      changed = true;
                      filled = true;
                      break;
                    }
                  }
                }
                if (filled) break;
              }
            }
          }

          // C. Consolidate partial afternoons (1 or 2 periods) into 3-period afternoons
          const partials = [2, 3, 4, 5, 6]
            .filter((d) => !(d === 6 && hasFriPmTin) && (activeMaps.activeAfternoonByDay.get(d) || []).length === 3)
            .map((d) => ({
              day: d,
              cnt: classSessionCount.get(`${cls.id}:${d}:afternoon`) || 0,
            }))
            .filter((x) => x.cnt > 0 && x.cnt < 3)
            .sort((a, b) => b.cnt - a.cnt);

          if (partials.length >= 2) {
            const big = partials[0];
            const small = partials[partials.length - 1];
            const targetP = (activeMaps.activeAfternoonByDay.get(big.day) || [])[big.cnt];
            const targetSlot = activeMaps.slotByKey.get(`${big.day}-afternoon-${targetP}`);
            if (targetSlot && !classBusy.has(`${cls.id}:${targetSlot.id}`)) {
              let moved = false;
              for (let idx = 0; idx < entries.length; idx++) {
                const e = entries[idx];
                if (e.classId !== cls.id || e.lockLevel === 'hard') continue;
                const sl = slotMap.get(e.timeSlotId);
                if (!sl || sl.dayOfWeek !== small.day || sl.session !== 'afternoon') continue;
                const subj = subjectMap.get(e.subjectId);
                const sCodeUp = (subj?.code || '').trim().toUpperCase();
                if (
                  satRule &&
                  (sCodeUp === satRule.primarySubjectCode ||
                    (sl.dayOfWeek === satRule.visitDay &&
                      sl.session === satRule.visitSession &&
                      satRule.companionSubjectCodes.includes(sCodeUp)))
                ) {
                  continue;
                }
                if (
                  isSlotBasicValid(e.classId, e.teacherId, e.subjectId, targetSlot) &&
                  !violatesTeacherLoadLimits(e.teacherId, targetSlot, sl) &&
                  !teacherBusy.has(`${e.teacherId}:${targetSlot.id}`)
                ) {
                  const rm = pickFreeRoom(e.classId, e.subjectId, targetSlot.id, roomBusy, idx);
                  if (rm !== undefined) {
                    moveEntryTo(idx, targetSlot.id, rm);
                    changed = true;
                    moved = true;
                    break;
                  }
                }
              }
              // 2-step chain: swap a small-afternoon entry with a morning entry of cls whose teacher is free at targetSlot
              if (!moved) {
                for (let idxSmall = 0; idxSmall < entries.length && !moved; idxSmall++) {
                  const eS = entries[idxSmall];
                  if (eS.classId !== cls.id || eS.lockLevel === 'hard') continue;
                  const slS = slotMap.get(eS.timeSlotId);
                  if (!slS || slS.dayOfWeek !== small.day || slS.session !== 'afternoon') continue;
                  const subjS = subjectMap.get(eS.subjectId);
                  if (satRule && subjS?.code.trim().toUpperCase() === satRule.primarySubjectCode) continue;

                  for (let idxM = 0; idxM < entries.length && !moved; idxM++) {
                    const eM = entries[idxM];
                    if (eM.classId !== cls.id || eM.lockLevel === 'hard' || idxM === idxSmall) continue;
                    const slM = slotMap.get(eM.timeSlotId);
                    if (!slM || slM.session !== 'morning') continue;
                    const subjM = subjectMap.get(eM.subjectId);
                    if (satRule && (subjM?.code.trim().toUpperCase() === satRule.primarySubjectCode || satRule.companionSubjectCodes.includes((subjM?.code || '').trim().toUpperCase()))) {
                      continue;
                    }
                    // Can eS move to slM and eM move to targetSlot?
                    if (!isSlotBasicValid(cls.id, eS.teacherId, eS.subjectId, slM)) continue;
                    if (!isSlotBasicValid(cls.id, eM.teacherId, eM.subjectId, targetSlot)) continue;
                    if (eS.teacherId !== eM.teacherId) {
                      if (violatesTeacherLoadLimits(eS.teacherId, slM, slS)) continue;
                      if (violatesTeacherLoadLimits(eM.teacherId, targetSlot, slM)) continue;
                    } else {
                      if (violatesTeacherLoadLimits(eM.teacherId, targetSlot, slS)) continue;
                    }
                    const occS = teacherBusy.get(`${eS.teacherId}:${slM.id}`);
                    if (occS !== undefined && occS !== idxM) continue;
                    if (teacherBusy.has(`${eM.teacherId}:${targetSlot.id}`)) continue;

                    const rmM = pickFreeRoom(cls.id, eM.subjectId, targetSlot.id, roomBusy, idxM);
                    if (rmM === undefined) continue;
                    const rmS = pickFreeRoom(cls.id, eS.subjectId, slM.id, roomBusy, idxM);
                    if (rmS === undefined) continue;

                    // Execute eM -> targetSlot, then eS -> slM
                    const oldMSlot = eM.timeSlotId;
                    moveEntryTo(idxM, targetSlot.id, rmM);
                    moveEntryTo(idxSmall, oldMSlot, rmS);
                    changed = true;
                    moved = true;
                  }
                }
              }
            }
          }
        }
        if (!changed) break;
      }
    };

    repairHC19Sessions();

    // Phase 2: Fast Local Search / Simulated Annealing minimizing SC01..SC12 while preserving HC01..HC19
    const computeObjective = (): number => {
      const tSess = new Map<
        string,
        { teacherId: number; session: 'morning' | 'afternoon'; items: SessionPeriodItem[] }
      >();
      const tTotals = new Map<number, number>();
      const tDays = new Map<number, Set<number>>();
      const cSubjDay = new Map<string, number>();
      const satVisitEntries = new Map<number, { period: number; code: string }[]>();
      const satPrimarySlots = new Map<number, SolverTimeSlot[]>();
      let obj = countHC17AndHC19Violations() * 15000;

      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const sl = slotMap.get(e.timeSlotId);
        const subj = subjectMap.get(e.subjectId);
        const clsObj = classMap.get(e.classId);
        if (!sl || !subj) continue;

        // SC02 & SC03
        if (sl.session === 'afternoon') {
          if (subj.code === 'TOAN') obj += wSC02 * 2.2;
          else if (subj.code === 'TV') obj += wSC03 * 1.5;
        }
        // SC08
        if (
          subj.avoidLastPeriod &&
          ((sl.session === 'morning' && sl.periodNumber === 4) ||
            (sl.session === 'afternoon' && sl.periodNumber === 3))
        ) {
          obj += wSC08 * 0.25;
        }
        // SC11 mild tie-breaker: prefer functional room over homeroom fallback when a functional room is free
        if (subj.requiredRoomType !== 'homeroom') {
          if (clsObj?.homeroomRoomId && e.roomId === clsObj.homeroomRoomId) {
            obj += 22;
          }
        }

        tTotals.set(e.teacherId, (tTotals.get(e.teacherId) || 0) + 1);
        const tsKey = `${e.teacherId}|${sl.dayOfWeek}|${sl.session}`;
        const sessRec = tSess.get(tsKey);
        const item: SessionPeriodItem = {
          p: sl.periodNumber,
          subjectId: e.subjectId,
          grade: clsObj?.grade ?? 0,
        };
        if (sessRec) sessRec.items.push(item);
        else
          tSess.set(tsKey, {
            teacherId: e.teacherId,
            session: sl.session === 'afternoon' ? 'afternoon' : 'morning',
            items: [item],
          });

        let dSet = tDays.get(e.teacherId);
        if (!dSet) {
          dSet = new Set<number>();
          tDays.set(e.teacherId, dSet);
        }
        dSet.add(sl.dayOfWeek);

        const csdKey = `${e.classId}|${e.subjectId}|${sl.dayOfWeek}`;
        cSubjDay.set(csdKey, (cSubjDay.get(csdKey) || 0) + 1);

        const satRule = satRuleMap.get(e.classId);
        const codeUp = subj.code.trim().toUpperCase();
        if (satRule) {
          if (codeUp === satRule.primarySubjectCode) {
            const pList = satPrimarySlots.get(e.classId) || [];
            pList.push(sl);
            satPrimarySlots.set(e.classId, pList);
            if (!isSatellitePreferredVisitSlot(satRule, sl)) {
              if (isFridayAfternoonSlot(sl)) obj += 1600;
              else if (isMonAmToFriAmSlot(sl)) obj += 420;
            }
          }
          if (
            satRule.visitDay >= 2 &&
            sl.dayOfWeek === satRule.visitDay &&
            sl.session === satRule.visitSession
          ) {
            const list = satVisitEntries.get(e.classId) || [];
            list.push({ period: sl.periodNumber, code: codeUp });
            satVisitEntries.set(e.classId, list);
          }
        }
      }

      for (const { teacherId, session, items } of tSess.values()) {
        const isGvbm = gvbmTeacherIds.has(teacherId);
        if (isGvbm) {
          const m = evaluateGvbmSessionMetrics(items, session, tTotals.get(teacherId) || items.length);
          if (m.gaps > 0) obj += m.gaps * Math.max(180, wSC01 * 2.4);
          obj += m.startOffset * 38 + m.shortBlockPenalty + m.cohesionPenalty;
        } else if (items.length > 1) {
          const periods = items.map((x) => x.p).sort((a, b) => a - b);
          const gaps = periods[periods.length - 1] - periods[0] + 1 - periods.length;
          if (gaps > 0) obj += gaps * wSC01 * 1.8;
          let run = 1;
          for (let i = 1; i < periods.length; i++) {
            if (periods[i] === periods[i - 1] + 1) {
              run++;
              if (run >= 3) obj += wSC05 * 0.25;
            } else {
              run = 1;
            }
          }
        }
      }

      // Teacher compact-days & maxTeachingDays objective
      for (const [tid, tc] of teacherConstraintMap) {
        if (!tc.compactDays && tc.maxTeachingDays === null) continue;
        const distinctDays = tDays.get(tid)?.size || 0;
        if (tc.compactDays) obj += distinctDays * 40;
        if (tc.maxTeachingDays !== null && distinctDays > tc.maxTeachingDays) {
          obj += (distinctDays - tc.maxTeachingDays) * 450;
        }
      }

      for (const [k, cnt] of cSubjDay) {
        if (cnt <= 1) continue;
        const [cidStr, subjIdStr, dayStr] = k.split('|');
        const cid = Number(cidStr);
        const subjId = Number(subjIdStr);
        const day = Number(dayStr);
        const subj = subjectMap.get(subjId)!;
        const satRule = satRuleMap.get(cid);
        const codeUp = subj.code.trim().toUpperCase();
        const isSatPrimaryExempt =
          satRule &&
          codeUp === satRule.primarySubjectCode &&
          (satRule.allowDoubleConsecutive || (day === 6 && satRule.allowFridayAfternoonFallback !== false)) &&
          (satRule.visitDay === 0 ||
            day === satRule.visitDay ||
            satRule.allowFridayAfternoonFallback !== false) &&
          cnt <= Math.max(2, satRule.consecutivePeriods);
        const isSatCompanionExempt =
          satRule &&
          satRule.visitDay >= 2 &&
          day === satRule.visitDay &&
          satRule.companionSubjectCodes.includes(codeUp) &&
          cnt <= 2;

        if (!isSatPrimaryExempt && !isSatCompanionExempt) {
          if (cnt > subj.maxPerDay) obj += (cnt - subj.maxPerDay) * wSC07 * 2.0;
          if (subj.code !== 'TV' && cnt >= 2) obj += (cnt - 1) * wSC04 * 0.5;
          if (subj.code === 'TV' && cnt >= 3) obj += (cnt - 2) * wSC04 * 0.6;
        }
      }

      // Satellite campus visit-session ordering, consecutive primary periods & companion packing objective
      for (const [cid, satRule] of satRuleMap) {
        const pSlots = satPrimarySlots.get(cid) || [];
        if (pSlots.length > 0) {
          const sessKeys = new Set(pSlots.map((s) => `${s.dayOfWeek}-${s.session}`));
          const needsConsecutive =
            satRule.allowDoubleConsecutive || pSlots.some((s) => isFridayAfternoonSlot(s));
          if (needsConsecutive && pSlots.length >= 2) {
            if (sessKeys.size > 1) {
              obj += (sessKeys.size - 1) * 500;
            } else {
              const sortedP = pSlots.map((s) => s.periodNumber).sort((a, b) => a - b);
              const minP = sortedP[0];
              const maxP = sortedP[sortedP.length - 1];
              if (minP > 1) obj += (minP - 1) * 55;
              const gapInPrimary = maxP - minP + 1 - sortedP.length;
              if (gapInPrimary > 0) obj += gapInPrimary * 260;
            }
          }
        }

        if (satRule.visitDay >= 2) {
          const list = (satVisitEntries.get(cid) || []).sort((a, b) => a.period - b.period);
          const primaryPeriods = list
            .filter((v) => v.code === satRule.primarySubjectCode)
            .map((v) => v.period);
          if (primaryPeriods.length > 0) {
            const maxP = primaryPeriods[primaryPeriods.length - 1];
            let companionsInVisit = 0;
            for (const v of list) {
              if (satRule.companionSubjectCodes.includes(v.code)) {
                companionsInVisit++;
                if (v.period < maxP) obj += 180; // companion must come AFTER primary subject
              }
            }
            const visitCapacity = satVisitSlotCountMap.get(cid) || 4;
            const remainingAfterPrimary = Math.max(0, visitCapacity - primaryPeriods.length);
            const availableCompanions = satCompanionTotalByClass.get(cid) || 0;
            const targetCompanions = Math.min(remainingAfterPrimary, availableCompanions);
            if (companionsInVisit < targetCompanions) {
              obj += (targetCompanions - companionsInVisit) * 160;
            }
          }
        }
      }

      return obj;
    };

    let currentObj = computeObjective();
    const isPinnedSatBlockEntry = (e: PlacedEntry): boolean => {
      const satRule = satRuleMap.get(e.classId);
      if (!satRule || !satRule.allowDoubleConsecutive) return false;
      const subj = subjectMap.get(e.subjectId);
      if (!subj || subj.code.trim().toUpperCase() !== satRule.primarySubjectCode) return false;
      const sl = slotMap.get(e.timeSlotId);
      if (!sl || !isSatellitePreferredVisitSlot(satRule, sl)) return false;
      return sl.periodNumber >= 1 && sl.periodNumber <= Math.max(2, satRule.consecutivePeriods || 2);
    };
    const mutableIndices = entries
      .map((e, idx) => (e.lockLevel === 'hard' || isPinnedSatBlockEntry(e) ? -1 : idx))
      .filter((idx) => idx >= 0);
    const mutableSet = new Set(mutableIndices);
    const mutableGvbmIndices = mutableIndices.filter((idx) =>
      gvbmTeacherIds.has(entries[idx].teacherId)
    );

    const SA_ITERS = attempt === 0 ? 1800 : 900;
    for (let iter = 0; iter < SA_ITERS && mutableIndices.length > 1; iter++) {
      totalIterations++;
      const temp = Math.max(0.5, 45 * (1 - iter / SA_ITERS));
      const movePick = rng();

      if (movePick < 0.42) {
        // Move A: relocate one entry to a free slot of its class
        const idx = mutableIndices[Math.floor(rng() * mutableIndices.length)];
        const e = entries[idx];
        const curSl = slotMap.get(e.timeSlotId);
        const candSlots = getCandidateSlots(e.classId, e.subjectId);
        if (!curSl || candSlots.length === 0) continue;
        const targetSl = candSlots[Math.floor(rng() * candSlots.length)];
        if (!targetSl || targetSl.id === e.timeSlotId) continue;
        if (!isSlotBasicValid(e.classId, e.teacherId, e.subjectId, targetSl)) continue;
        if (violatesTeacherLoadLimits(e.teacherId, targetSl, curSl)) continue;
        if (teacherBusy.has(`${e.teacherId}:${targetSl.id}`)) continue;
        if (classBusy.has(`${e.classId}:${targetSl.id}`)) continue;
        const newRoom = pickFreeRoom(e.classId, e.subjectId, targetSl.id, roomBusy, idx);
        if (newRoom === undefined) continue;

        const oldSlot = e.timeSlotId;
        const oldRoom = e.roomId;
        moveEntryTo(idx, targetSl.id, newRoom);
        const newObj = computeObjective();
        const delta = newObj - currentObj;
        if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
          currentObj = newObj;
        } else {
          moveEntryTo(idx, oldSlot, oldRoom);
        }
      } else if (movePick < 0.8 || mutableGvbmIndices.length < 2) {
        // Move B: swap two entries within the SAME class (focusing 50% on GVBM entries)
        const idxA =
          mutableGvbmIndices.length > 0 && rng() < 0.5
            ? mutableGvbmIndices[Math.floor(rng() * mutableGvbmIndices.length)]
            : mutableIndices[Math.floor(rng() * mutableIndices.length)];
        const a = entries[idxA];
        const sameClass = mutableIndices.filter(
          (i) => i !== idxA && entries[i].classId === a.classId
        );
        if (sameClass.length === 0) continue;
        const idxB = sameClass[Math.floor(rng() * sameClass.length)];
        const b = entries[idxB];

        const slA = slotMap.get(a.timeSlotId);
        const slB = slotMap.get(b.timeSlotId);
        if (!slA || !slB) continue;
        if (!isSlotBasicValid(a.classId, a.teacherId, a.subjectId, slB)) continue;
        if (!isSlotBasicValid(b.classId, b.teacherId, b.subjectId, slA)) continue;

        if (a.teacherId !== b.teacherId) {
          if (violatesTeacherLoadLimits(a.teacherId, slB, slA)) continue;
          if (violatesTeacherLoadLimits(b.teacherId, slA, slB)) continue;
        }

        const tOccAtB = teacherBusy.get(`${a.teacherId}:${slB.id}`);
        if (tOccAtB !== undefined && tOccAtB !== idxB) continue;
        const tOccAtA = teacherBusy.get(`${b.teacherId}:${slA.id}`);
        if (tOccAtA !== undefined && tOccAtA !== idxA) continue;

        const oldSlotA = a.timeSlotId;
        const oldRoomA = a.roomId;
        const oldSlotB = b.timeSlotId;
        const oldRoomB = b.roomId;

        teacherBusy.delete(`${a.teacherId}:${oldSlotA}`);
        classBusy.delete(`${a.classId}:${oldSlotA}`);
        if (oldRoomA) roomBusy.delete(`${oldRoomA}:${oldSlotA}`);

        teacherBusy.delete(`${b.teacherId}:${oldSlotB}`);
        classBusy.delete(`${b.classId}:${oldSlotB}`);
        if (oldRoomB) roomBusy.delete(`${oldRoomB}:${oldSlotB}`);

        const newRoomA = pickFreeRoom(a.classId, a.subjectId, oldSlotB, roomBusy);
        if (newRoomA !== undefined && newRoomA !== null) {
          roomBusy.set(`${newRoomA}:${oldSlotB}`, idxA);
        }
        const newRoomB =
          newRoomA !== undefined ? pickFreeRoom(b.classId, b.subjectId, oldSlotA, roomBusy) : undefined;

        if (newRoomA !== undefined && newRoomB !== undefined) {
          a.timeSlotId = oldSlotB;
          a.roomId = newRoomA;
          b.timeSlotId = oldSlotA;
          b.roomId = newRoomB;
          teacherBusy.set(`${a.teacherId}:${oldSlotB}`, idxA);
          classBusy.set(`${a.classId}:${oldSlotB}`, idxA);
          teacherBusy.set(`${b.teacherId}:${oldSlotA}`, idxB);
          classBusy.set(`${b.classId}:${oldSlotA}`, idxB);
          if (newRoomB) roomBusy.set(`${newRoomB}:${oldSlotA}`, idxB);
          if (slA.dayOfWeek !== slB.dayOfWeek || slA.session !== slB.session) {
            adjustTeacherLoad(a.teacherId, slA, -1);
            adjustTeacherLoad(a.teacherId, slB, 1);
            adjustTeacherLoad(b.teacherId, slB, -1);
            adjustTeacherLoad(b.teacherId, slA, 1);
          }
          adjustClassTracking(a.classId, a.subjectId, slA, -1);
          adjustClassTracking(a.classId, a.subjectId, slB, 1);
          adjustClassTracking(b.classId, b.subjectId, slB, -1);
          adjustClassTracking(b.classId, b.subjectId, slA, 1);

          const newObj = computeObjective();
          const delta = newObj - currentObj;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentObj = newObj;
          } else {
            teacherBusy.delete(`${a.teacherId}:${oldSlotB}`);
            classBusy.delete(`${a.classId}:${oldSlotB}`);
            if (newRoomA) roomBusy.delete(`${newRoomA}:${oldSlotB}`);
            teacherBusy.delete(`${b.teacherId}:${oldSlotA}`);
            classBusy.delete(`${b.classId}:${oldSlotA}`);
            if (newRoomB) roomBusy.delete(`${newRoomB}:${oldSlotA}`);
            if (slA.dayOfWeek !== slB.dayOfWeek || slA.session !== slB.session) {
              adjustTeacherLoad(a.teacherId, slB, -1);
              adjustTeacherLoad(a.teacherId, slA, 1);
              adjustTeacherLoad(b.teacherId, slA, -1);
              adjustTeacherLoad(b.teacherId, slB, 1);
            }
            adjustClassTracking(a.classId, a.subjectId, slB, -1);
            adjustClassTracking(a.classId, a.subjectId, slA, 1);
            adjustClassTracking(b.classId, b.subjectId, slA, -1);
            adjustClassTracking(b.classId, b.subjectId, slB, 1);

            a.timeSlotId = oldSlotA;
            a.roomId = oldRoomA;
            b.timeSlotId = oldSlotB;
            b.roomId = oldRoomB;
            teacherBusy.set(`${a.teacherId}:${oldSlotA}`, idxA);
            classBusy.set(`${a.classId}:${oldSlotA}`, idxA);
            if (oldRoomA) roomBusy.set(`${oldRoomA}:${oldSlotA}`, idxA);
            teacherBusy.set(`${b.teacherId}:${oldSlotB}`, idxB);
            classBusy.set(`${b.classId}:${oldSlotB}`, idxB);
            if (oldRoomB) roomBusy.set(`${oldRoomB}:${oldSlotB}`, idxB);
          }
        } else {
          if (newRoomA) roomBusy.delete(`${newRoomA}:${oldSlotB}`);
          teacherBusy.set(`${a.teacherId}:${oldSlotA}`, idxA);
          classBusy.set(`${a.classId}:${oldSlotA}`, idxA);
          if (oldRoomA) roomBusy.set(`${oldRoomA}:${oldSlotA}`, idxA);
          teacherBusy.set(`${b.teacherId}:${oldSlotB}`, idxB);
          classBusy.set(`${b.classId}:${oldSlotB}`, idxB);
          if (oldRoomB) roomBusy.set(`${oldRoomB}:${oldSlotB}`, idxB);
        }
      } else {
        // Move C: Same-GVBM-teacher 2-class paired swap (trades C1 at sl1 with C2 at sl2 to group same subject/grade!)
        const idx1 = mutableGvbmIndices[Math.floor(rng() * mutableGvbmIndices.length)];
        const e1 = entries[idx1];
        const peers = mutableGvbmIndices.filter(
          (i) =>
            entries[i].teacherId === e1.teacherId &&
            entries[i].classId !== e1.classId &&
            entries[i].timeSlotId !== e1.timeSlotId
        );
        if (peers.length === 0) continue;
        const idx2 = peers[Math.floor(rng() * peers.length)];
        const e2 = entries[idx2];

        const sl1 = slotMap.get(e1.timeSlotId);
        const sl2 = slotMap.get(e2.timeSlotId);
        if (!sl1 || !sl2) continue;

        const x1Idx = classBusy.get(`${e1.classId}:${sl2.id}`);
        const x2Idx = classBusy.get(`${e2.classId}:${sl1.id}`);
        if (
          x1Idx === undefined ||
          x2Idx === undefined ||
          !mutableSet.has(x1Idx) ||
          !mutableSet.has(x2Idx)
        ) {
          continue;
        }
        const x1 = entries[x1Idx];
        const x2 = entries[x2Idx];
        if (x1.teacherId === e1.teacherId || x2.teacherId === e1.teacherId) continue;

        if (!isSlotBasicValid(e1.classId, e1.teacherId, e1.subjectId, sl2)) continue;
        if (!isSlotBasicValid(e2.classId, e2.teacherId, e2.subjectId, sl1)) continue;
        if (!isSlotBasicValid(x1.classId, x1.teacherId, x1.subjectId, sl1)) continue;
        if (!isSlotBasicValid(x2.classId, x2.teacherId, x2.subjectId, sl2)) continue;

        if (x1.teacherId !== x2.teacherId && (sl1.dayOfWeek !== sl2.dayOfWeek || sl1.session !== sl2.session)) {
          if (violatesTeacherLoadLimits(x1.teacherId, sl1, sl2)) continue;
          if (violatesTeacherLoadLimits(x2.teacherId, sl2, sl1)) continue;
        }

        const occX1 = teacherBusy.get(`${x1.teacherId}:${sl1.id}`);
        if (occX1 !== undefined && occX1 !== x2Idx) continue;
        const occX2 = teacherBusy.get(`${x2.teacherId}:${sl2.id}`);
        if (occX2 !== undefined && occX2 !== x1Idx) continue;

        const oldSlot1 = sl1.id;
        const oldSlot2 = sl2.id;
        const oldRoomE1 = e1.roomId;
        const oldRoomE2 = e2.roomId;
        const oldRoomX1 = x1.roomId;
        const oldRoomX2 = x2.roomId;

        teacherBusy.delete(`${e1.teacherId}:${oldSlot1}`);
        classBusy.delete(`${e1.classId}:${oldSlot1}`);
        if (oldRoomE1) roomBusy.delete(`${oldRoomE1}:${oldSlot1}`);

        teacherBusy.delete(`${e2.teacherId}:${oldSlot2}`);
        classBusy.delete(`${e2.classId}:${oldSlot2}`);
        if (oldRoomE2) roomBusy.delete(`${oldRoomE2}:${oldSlot2}`);

        teacherBusy.delete(`${x1.teacherId}:${oldSlot2}`);
        classBusy.delete(`${x1.classId}:${oldSlot2}`);
        if (oldRoomX1) roomBusy.delete(`${oldRoomX1}:${oldSlot2}`);

        teacherBusy.delete(`${x2.teacherId}:${oldSlot1}`);
        classBusy.delete(`${x2.classId}:${oldSlot1}`);
        if (oldRoomX2) roomBusy.delete(`${oldRoomX2}:${oldSlot1}`);

        let okRooms = true;
        const newRoomE1 = pickFreeRoom(e1.classId, e1.subjectId, oldSlot2, roomBusy);
        if (newRoomE1 === undefined) okRooms = false;
        else if (newRoomE1) roomBusy.set(`${newRoomE1}:${oldSlot2}`, idx1);

        const newRoomE2 = okRooms ? pickFreeRoom(e2.classId, e2.subjectId, oldSlot1, roomBusy) : undefined;
        if (newRoomE2 === undefined) okRooms = false;
        else if (newRoomE2) roomBusy.set(`${newRoomE2}:${oldSlot1}`, idx2);

        const newRoomX1 = okRooms ? pickFreeRoom(x1.classId, x1.subjectId, oldSlot1, roomBusy) : undefined;
        if (newRoomX1 === undefined) okRooms = false;
        else if (newRoomX1) roomBusy.set(`${newRoomX1}:${oldSlot1}`, x1Idx);

        const newRoomX2 = okRooms ? pickFreeRoom(x2.classId, x2.subjectId, oldSlot2, roomBusy) : undefined;
        if (newRoomX2 === undefined) okRooms = false;
        else if (newRoomX2) roomBusy.set(`${newRoomX2}:${oldSlot2}`, x2Idx);

        if (okRooms) {
          e1.timeSlotId = oldSlot2;
          e1.roomId = newRoomE1!;
          e2.timeSlotId = oldSlot1;
          e2.roomId = newRoomE2!;
          x1.timeSlotId = oldSlot1;
          x1.roomId = newRoomX1!;
          x2.timeSlotId = oldSlot2;
          x2.roomId = newRoomX2!;

          teacherBusy.set(`${e1.teacherId}:${oldSlot2}`, idx1);
          classBusy.set(`${e1.classId}:${oldSlot2}`, idx1);
          teacherBusy.set(`${e2.teacherId}:${oldSlot1}`, idx2);
          classBusy.set(`${e2.classId}:${oldSlot1}`, idx2);
          teacherBusy.set(`${x1.teacherId}:${oldSlot1}`, x1Idx);
          classBusy.set(`${x1.classId}:${oldSlot1}`, x1Idx);
          teacherBusy.set(`${x2.teacherId}:${oldSlot2}`, x2Idx);
          classBusy.set(`${x2.classId}:${oldSlot2}`, x2Idx);

          if (sl1.dayOfWeek !== sl2.dayOfWeek || sl1.session !== sl2.session) {
            adjustTeacherLoad(x1.teacherId, sl2, -1);
            adjustTeacherLoad(x1.teacherId, sl1, 1);
            adjustTeacherLoad(x2.teacherId, sl1, -1);
            adjustTeacherLoad(x2.teacherId, sl2, 1);
          }
          adjustClassTracking(e1.classId, e1.subjectId, sl1, -1);
          adjustClassTracking(e1.classId, e1.subjectId, sl2, 1);
          adjustClassTracking(e2.classId, e2.subjectId, sl2, -1);
          adjustClassTracking(e2.classId, e2.subjectId, sl1, 1);
          adjustClassTracking(x1.classId, x1.subjectId, sl2, -1);
          adjustClassTracking(x1.classId, x1.subjectId, sl1, 1);
          adjustClassTracking(x2.classId, x2.subjectId, sl1, -1);
          adjustClassTracking(x2.classId, x2.subjectId, sl2, 1);

          const newObj = computeObjective();
          const delta = newObj - currentObj;
          if (delta <= 0 || rng() < Math.exp(-delta / temp)) {
            currentObj = newObj;
          } else {
            teacherBusy.delete(`${e1.teacherId}:${oldSlot2}`);
            classBusy.delete(`${e1.classId}:${oldSlot2}`);
            if (newRoomE1) roomBusy.delete(`${newRoomE1}:${oldSlot2}`);
            teacherBusy.delete(`${e2.teacherId}:${oldSlot1}`);
            classBusy.delete(`${e2.classId}:${oldSlot1}`);
            if (newRoomE2) roomBusy.delete(`${newRoomE2}:${oldSlot1}`);
            teacherBusy.delete(`${x1.teacherId}:${oldSlot1}`);
            classBusy.delete(`${x1.classId}:${oldSlot1}`);
            if (newRoomX1) roomBusy.delete(`${newRoomX1}:${oldSlot1}`);
            teacherBusy.delete(`${x2.teacherId}:${oldSlot2}`);
            classBusy.delete(`${x2.classId}:${oldSlot2}`);
            if (newRoomX2) roomBusy.delete(`${newRoomX2}:${oldSlot2}`);

            if (sl1.dayOfWeek !== sl2.dayOfWeek || sl1.session !== sl2.session) {
              adjustTeacherLoad(x1.teacherId, sl1, -1);
              adjustTeacherLoad(x1.teacherId, sl2, 1);
              adjustTeacherLoad(x2.teacherId, sl2, -1);
              adjustTeacherLoad(x2.teacherId, sl1, 1);
            }
            adjustClassTracking(e1.classId, e1.subjectId, sl2, -1);
            adjustClassTracking(e1.classId, e1.subjectId, sl1, 1);
            adjustClassTracking(e2.classId, e2.subjectId, sl1, -1);
            adjustClassTracking(e2.classId, e2.subjectId, sl2, 1);
            adjustClassTracking(x1.classId, x1.subjectId, sl1, -1);
            adjustClassTracking(x1.classId, x1.subjectId, sl2, 1);
            adjustClassTracking(x2.classId, x2.subjectId, sl2, -1);
            adjustClassTracking(x2.classId, x2.subjectId, sl1, 1);

            e1.timeSlotId = oldSlot1;
            e1.roomId = oldRoomE1;
            e2.timeSlotId = oldSlot2;
            e2.roomId = oldRoomE2;
            x1.timeSlotId = oldSlot2;
            x1.roomId = oldRoomX1;
            x2.timeSlotId = oldSlot1;
            x2.roomId = oldRoomX2;

            teacherBusy.set(`${e1.teacherId}:${oldSlot1}`, idx1);
            classBusy.set(`${e1.classId}:${oldSlot1}`, idx1);
            if (oldRoomE1) roomBusy.set(`${oldRoomE1}:${oldSlot1}`, idx1);
            teacherBusy.set(`${e2.teacherId}:${oldSlot2}`, idx2);
            classBusy.set(`${e2.classId}:${oldSlot2}`, idx2);
            if (oldRoomE2) roomBusy.set(`${oldRoomE2}:${oldSlot2}`, idx2);
            teacherBusy.set(`${x1.teacherId}:${oldSlot2}`, x1Idx);
            classBusy.set(`${x1.classId}:${oldSlot2}`, x1Idx);
            if (oldRoomX1) roomBusy.set(`${oldRoomX1}:${oldSlot2}`, x1Idx);
            teacherBusy.set(`${x2.teacherId}:${oldSlot1}`, x2Idx);
            classBusy.set(`${x2.classId}:${oldSlot1}`, x2Idx);
            if (oldRoomX2) roomBusy.set(`${oldRoomX2}:${oldSlot1}`, x2Idx);
          }
        } else {
          if (newRoomE1) roomBusy.delete(`${newRoomE1}:${oldSlot2}`);
          if (newRoomE2) roomBusy.delete(`${newRoomE2}:${oldSlot1}`);
          if (newRoomX1) roomBusy.delete(`${newRoomX1}:${oldSlot1}`);
          if (newRoomX2) roomBusy.delete(`${newRoomX2}:${oldSlot2}`);

          teacherBusy.set(`${e1.teacherId}:${oldSlot1}`, idx1);
          classBusy.set(`${e1.classId}:${oldSlot1}`, idx1);
          if (oldRoomE1) roomBusy.set(`${oldRoomE1}:${oldSlot1}`, idx1);
          teacherBusy.set(`${e2.teacherId}:${oldSlot2}`, idx2);
          classBusy.set(`${e2.classId}:${oldSlot2}`, idx2);
          if (oldRoomE2) roomBusy.set(`${oldRoomE2}:${oldSlot2}`, idx2);
          teacherBusy.set(`${x1.teacherId}:${oldSlot2}`, x1Idx);
          classBusy.set(`${x1.classId}:${oldSlot2}`, x1Idx);
          if (oldRoomX1) roomBusy.set(`${oldRoomX1}:${oldSlot2}`, x1Idx);
          teacherBusy.set(`${x2.teacherId}:${oldSlot1}`, x2Idx);
          classBusy.set(`${x2.classId}:${oldSlot1}`, x2Idx);
          if (oldRoomX2) roomBusy.set(`${oldRoomX2}:${oldSlot1}`, x2Idx);
        }
      }
    }

    // Deterministic greedy GVBM polishing pass on promising restarts (reduces gaps & groups same subject+grade)
    if (attempt === 0 || currentObj <= bestObj * 1.15) {
      const byClassMutable = new Map<number, number[]>();
      for (const mIdx of mutableIndices) {
        const cid = entries[mIdx].classId;
        const arr = byClassMutable.get(cid) || [];
        arr.push(mIdx);
        byClassMutable.set(cid, arr);
      }
      const byTeacherMutable = new Map<number, number[]>();
      for (const gIdx of mutableGvbmIndices) {
        const tid = entries[gIdx].teacherId;
        const arr = byTeacherMutable.get(tid) || [];
        arr.push(gIdx);
        byTeacherMutable.set(tid, arr);
      }

      for (let sweep = 0; sweep < 2; sweep++) {
        let improved = false;
        for (const idxA of mutableGvbmIndices) {
          const a = entries[idxA];
          const sameClass = byClassMutable.get(a.classId) || [];
          for (const idxB of sameClass) {
            if (idxB === idxA) continue;
            const b = entries[idxB];
            const slA = slotMap.get(a.timeSlotId);
            const slB = slotMap.get(b.timeSlotId);
            if (!slA || !slB) continue;
            if (!isSlotBasicValid(a.classId, a.teacherId, a.subjectId, slB)) continue;
            if (!isSlotBasicValid(b.classId, b.teacherId, b.subjectId, slA)) continue;
            if (a.teacherId !== b.teacherId) {
              if (violatesTeacherLoadLimits(a.teacherId, slB, slA)) continue;
              if (violatesTeacherLoadLimits(b.teacherId, slA, slB)) continue;
            }
            const tOccAtB = teacherBusy.get(`${a.teacherId}:${slB.id}`);
            if (tOccAtB !== undefined && tOccAtB !== idxB) continue;
            const tOccAtA = teacherBusy.get(`${b.teacherId}:${slA.id}`);
            if (tOccAtA !== undefined && tOccAtA !== idxA) continue;

            const oldSlotA = a.timeSlotId;
            const oldRoomA = a.roomId;
            const oldSlotB = b.timeSlotId;
            const oldRoomB = b.roomId;
            teacherBusy.delete(`${a.teacherId}:${oldSlotA}`);
            classBusy.delete(`${a.classId}:${oldSlotA}`);
            if (oldRoomA) roomBusy.delete(`${oldRoomA}:${oldSlotA}`);
            teacherBusy.delete(`${b.teacherId}:${oldSlotB}`);
            classBusy.delete(`${b.classId}:${oldSlotB}`);
            if (oldRoomB) roomBusy.delete(`${oldRoomB}:${oldSlotB}`);

            const newRoomA = pickFreeRoom(a.classId, a.subjectId, oldSlotB, roomBusy);
            if (newRoomA !== undefined && newRoomA !== null) {
              roomBusy.set(`${newRoomA}:${oldSlotB}`, idxA);
            }
            const newRoomB =
              newRoomA !== undefined ? pickFreeRoom(b.classId, b.subjectId, oldSlotA, roomBusy) : undefined;

            if (newRoomA !== undefined && newRoomB !== undefined) {
              a.timeSlotId = oldSlotB;
              a.roomId = newRoomA;
              b.timeSlotId = oldSlotA;
              b.roomId = newRoomB;
              teacherBusy.set(`${a.teacherId}:${oldSlotB}`, idxA);
              classBusy.set(`${a.classId}:${oldSlotB}`, idxA);
              teacherBusy.set(`${b.teacherId}:${oldSlotA}`, idxB);
              classBusy.set(`${b.classId}:${oldSlotA}`, idxB);
              if (newRoomB) roomBusy.set(`${newRoomB}:${oldSlotA}`, idxB);
              if (slA.dayOfWeek !== slB.dayOfWeek || slA.session !== slB.session) {
                adjustTeacherLoad(a.teacherId, slA, -1);
                adjustTeacherLoad(a.teacherId, slB, 1);
                adjustTeacherLoad(b.teacherId, slB, -1);
                adjustTeacherLoad(b.teacherId, slA, 1);
              }
              adjustClassTracking(a.classId, a.subjectId, slA, -1);
              adjustClassTracking(a.classId, a.subjectId, slB, 1);
              adjustClassTracking(b.classId, b.subjectId, slB, -1);
              adjustClassTracking(b.classId, b.subjectId, slA, 1);

              const newObj = computeObjective();
              if (newObj < currentObj - 0.5) {
                currentObj = newObj;
                improved = true;
                break;
              }
              teacherBusy.delete(`${a.teacherId}:${oldSlotB}`);
              classBusy.delete(`${a.classId}:${oldSlotB}`);
              if (newRoomA) roomBusy.delete(`${newRoomA}:${oldSlotB}`);
              teacherBusy.delete(`${b.teacherId}:${oldSlotA}`);
              classBusy.delete(`${b.classId}:${oldSlotA}`);
              if (newRoomB) roomBusy.delete(`${newRoomB}:${oldSlotA}`);
              if (slA.dayOfWeek !== slB.dayOfWeek || slA.session !== slB.session) {
                adjustTeacherLoad(a.teacherId, slB, -1);
                adjustTeacherLoad(a.teacherId, slA, 1);
                adjustTeacherLoad(b.teacherId, slA, -1);
                adjustTeacherLoad(b.teacherId, slB, 1);
              }
              adjustClassTracking(a.classId, a.subjectId, slB, -1);
              adjustClassTracking(a.classId, a.subjectId, slA, 1);
              adjustClassTracking(b.classId, b.subjectId, slA, -1);
              adjustClassTracking(b.classId, b.subjectId, slB, 1);
              a.timeSlotId = oldSlotA;
              a.roomId = oldRoomA;
              b.timeSlotId = oldSlotB;
              b.roomId = oldRoomB;
              teacherBusy.set(`${a.teacherId}:${oldSlotA}`, idxA);
              classBusy.set(`${a.classId}:${oldSlotA}`, idxA);
              if (oldRoomA) roomBusy.set(`${oldRoomA}:${oldSlotA}`, idxA);
              teacherBusy.set(`${b.teacherId}:${oldSlotB}`, idxB);
              classBusy.set(`${b.classId}:${oldSlotB}`, idxB);
              if (oldRoomB) roomBusy.set(`${oldRoomB}:${oldSlotB}`, idxB);
            } else {
              if (newRoomA) roomBusy.delete(`${newRoomA}:${oldSlotB}`);
              teacherBusy.set(`${a.teacherId}:${oldSlotA}`, idxA);
              classBusy.set(`${a.classId}:${oldSlotA}`, idxA);
              if (oldRoomA) roomBusy.set(`${oldRoomA}:${oldSlotA}`, idxA);
              teacherBusy.set(`${b.teacherId}:${oldSlotB}`, idxB);
              classBusy.set(`${b.classId}:${oldSlotB}`, idxB);
              if (oldRoomB) roomBusy.set(`${oldRoomB}:${oldSlotB}`, idxB);
            }
          }
        }

        for (const idx1 of mutableGvbmIndices) {
          const e1 = entries[idx1];
          const peers = byTeacherMutable.get(e1.teacherId) || [];
          for (const idx2 of peers) {
            if (idx2 <= idx1) continue;
            const e2 = entries[idx2];
            if (e2.classId === e1.classId || e2.timeSlotId === e1.timeSlotId) continue;
            const sl1 = slotMap.get(e1.timeSlotId);
            const sl2 = slotMap.get(e2.timeSlotId);
            if (!sl1 || !sl2) continue;
            if (sl1.dayOfWeek === sl2.dayOfWeek && sl1.session === sl2.session) continue;

            const x1Idx = classBusy.get(`${e1.classId}:${sl2.id}`);
            const x2Idx = classBusy.get(`${e2.classId}:${sl1.id}`);
            if (
              x1Idx === undefined ||
              x2Idx === undefined ||
              !mutableSet.has(x1Idx) ||
              !mutableSet.has(x2Idx)
            ) {
              continue;
            }
            const x1 = entries[x1Idx];
            const x2 = entries[x2Idx];
            if (x1.teacherId === e1.teacherId || x2.teacherId === e1.teacherId) continue;

            if (!isSlotBasicValid(e1.classId, e1.teacherId, e1.subjectId, sl2)) continue;
            if (!isSlotBasicValid(e2.classId, e2.teacherId, e2.subjectId, sl1)) continue;
            if (!isSlotBasicValid(x1.classId, x1.teacherId, x1.subjectId, sl1)) continue;
            if (!isSlotBasicValid(x2.classId, x2.teacherId, x2.subjectId, sl2)) continue;
            if (x1.teacherId !== x2.teacherId) {
              if (violatesTeacherLoadLimits(x1.teacherId, sl1, sl2)) continue;
              if (violatesTeacherLoadLimits(x2.teacherId, sl2, sl1)) continue;
            }
            const occX1 = teacherBusy.get(`${x1.teacherId}:${sl1.id}`);
            if (occX1 !== undefined && occX1 !== x2Idx) continue;
            const occX2 = teacherBusy.get(`${x2.teacherId}:${sl2.id}`);
            if (occX2 !== undefined && occX2 !== x1Idx) continue;

            const oldSlot1 = sl1.id;
            const oldSlot2 = sl2.id;
            const oldRoomE1 = e1.roomId;
            const oldRoomE2 = e2.roomId;
            const oldRoomX1 = x1.roomId;
            const oldRoomX2 = x2.roomId;

            teacherBusy.delete(`${e1.teacherId}:${oldSlot1}`);
            classBusy.delete(`${e1.classId}:${oldSlot1}`);
            if (oldRoomE1) roomBusy.delete(`${oldRoomE1}:${oldSlot1}`);
            teacherBusy.delete(`${e2.teacherId}:${oldSlot2}`);
            classBusy.delete(`${e2.classId}:${oldSlot2}`);
            if (oldRoomE2) roomBusy.delete(`${oldRoomE2}:${oldSlot2}`);
            teacherBusy.delete(`${x1.teacherId}:${oldSlot2}`);
            classBusy.delete(`${x1.classId}:${oldSlot2}`);
            if (oldRoomX1) roomBusy.delete(`${oldRoomX1}:${oldSlot2}`);
            teacherBusy.delete(`${x2.teacherId}:${oldSlot1}`);
            classBusy.delete(`${x2.classId}:${oldSlot1}`);
            if (oldRoomX2) roomBusy.delete(`${oldRoomX2}:${oldSlot1}`);

            let okRooms = true;
            const newRoomE1 = pickFreeRoom(e1.classId, e1.subjectId, oldSlot2, roomBusy);
            if (newRoomE1 === undefined) okRooms = false;
            else if (newRoomE1) roomBusy.set(`${newRoomE1}:${oldSlot2}`, idx1);
            const newRoomE2 = okRooms ? pickFreeRoom(e2.classId, e2.subjectId, oldSlot1, roomBusy) : undefined;
            if (newRoomE2 === undefined) okRooms = false;
            else if (newRoomE2) roomBusy.set(`${newRoomE2}:${oldSlot1}`, idx2);
            const newRoomX1 = okRooms ? pickFreeRoom(x1.classId, x1.subjectId, oldSlot1, roomBusy) : undefined;
            if (newRoomX1 === undefined) okRooms = false;
            else if (newRoomX1) roomBusy.set(`${newRoomX1}:${oldSlot1}`, x1Idx);
            const newRoomX2 = okRooms ? pickFreeRoom(x2.classId, x2.subjectId, oldSlot2, roomBusy) : undefined;
            if (newRoomX2 === undefined) okRooms = false;
            else if (newRoomX2) roomBusy.set(`${newRoomX2}:${oldSlot2}`, x2Idx);

            if (okRooms) {
              e1.timeSlotId = oldSlot2;
              e1.roomId = newRoomE1!;
              e2.timeSlotId = oldSlot1;
              e2.roomId = newRoomE2!;
              x1.timeSlotId = oldSlot1;
              x1.roomId = newRoomX1!;
              x2.timeSlotId = oldSlot2;
              x2.roomId = newRoomX2!;
              teacherBusy.set(`${e1.teacherId}:${oldSlot2}`, idx1);
              classBusy.set(`${e1.classId}:${oldSlot2}`, idx1);
              teacherBusy.set(`${e2.teacherId}:${oldSlot1}`, idx2);
              classBusy.set(`${e2.classId}:${oldSlot1}`, idx2);
              teacherBusy.set(`${x1.teacherId}:${oldSlot1}`, x1Idx);
              classBusy.set(`${x1.classId}:${oldSlot1}`, x1Idx);
              teacherBusy.set(`${x2.teacherId}:${oldSlot2}`, x2Idx);
              classBusy.set(`${x2.classId}:${oldSlot2}`, x2Idx);

              adjustTeacherLoad(x1.teacherId, sl2, -1);
              adjustTeacherLoad(x1.teacherId, sl1, 1);
              adjustTeacherLoad(x2.teacherId, sl1, -1);
              adjustTeacherLoad(x2.teacherId, sl2, 1);
              adjustClassTracking(e1.classId, e1.subjectId, sl1, -1);
              adjustClassTracking(e1.classId, e1.subjectId, sl2, 1);
              adjustClassTracking(e2.classId, e2.subjectId, sl2, -1);
              adjustClassTracking(e2.classId, e2.subjectId, sl1, 1);
              adjustClassTracking(x1.classId, x1.subjectId, sl2, -1);
              adjustClassTracking(x1.classId, x1.subjectId, sl1, 1);
              adjustClassTracking(x2.classId, x2.subjectId, sl1, -1);
              adjustClassTracking(x2.classId, x2.subjectId, sl2, 1);

              const newObj = computeObjective();
              if (newObj < currentObj - 0.5) {
                currentObj = newObj;
                improved = true;
                break;
              }
              teacherBusy.delete(`${e1.teacherId}:${oldSlot2}`);
              classBusy.delete(`${e1.classId}:${oldSlot2}`);
              if (newRoomE1) roomBusy.delete(`${newRoomE1}:${oldSlot2}`);
              teacherBusy.delete(`${e2.teacherId}:${oldSlot1}`);
              classBusy.delete(`${e2.classId}:${oldSlot1}`);
              if (newRoomE2) roomBusy.delete(`${newRoomE2}:${oldSlot1}`);
              teacherBusy.delete(`${x1.teacherId}:${oldSlot1}`);
              classBusy.delete(`${x1.classId}:${oldSlot1}`);
              if (newRoomX1) roomBusy.delete(`${newRoomX1}:${oldSlot1}`);
              teacherBusy.delete(`${x2.teacherId}:${oldSlot2}`);
              classBusy.delete(`${x2.classId}:${oldSlot2}`);
              if (newRoomX2) roomBusy.delete(`${newRoomX2}:${oldSlot2}`);
              adjustTeacherLoad(x1.teacherId, sl1, -1);
              adjustTeacherLoad(x1.teacherId, sl2, 1);
              adjustTeacherLoad(x2.teacherId, sl2, -1);
              adjustTeacherLoad(x2.teacherId, sl1, 1);
              adjustClassTracking(e1.classId, e1.subjectId, sl2, -1);
              adjustClassTracking(e1.classId, e1.subjectId, sl1, 1);
              adjustClassTracking(e2.classId, e2.subjectId, sl1, -1);
              adjustClassTracking(e2.classId, e2.subjectId, sl2, 1);
              adjustClassTracking(x1.classId, x1.subjectId, sl1, -1);
              adjustClassTracking(x1.classId, x1.subjectId, sl2, 1);
              adjustClassTracking(x2.classId, x2.subjectId, sl2, -1);
              adjustClassTracking(x2.classId, x2.subjectId, sl1, 1);
              e1.timeSlotId = oldSlot1;
              e1.roomId = oldRoomE1;
              e2.timeSlotId = oldSlot2;
              e2.roomId = oldRoomE2;
              x1.timeSlotId = oldSlot2;
              x1.roomId = oldRoomX1;
              x2.timeSlotId = oldSlot1;
              x2.roomId = oldRoomX2;
              teacherBusy.set(`${e1.teacherId}:${oldSlot1}`, idx1);
              classBusy.set(`${e1.classId}:${oldSlot1}`, idx1);
              if (oldRoomE1) roomBusy.set(`${oldRoomE1}:${oldSlot1}`, idx1);
              teacherBusy.set(`${e2.teacherId}:${oldSlot2}`, idx2);
              classBusy.set(`${e2.classId}:${oldSlot2}`, idx2);
              if (oldRoomE2) roomBusy.set(`${oldRoomE2}:${oldSlot2}`, idx2);
              teacherBusy.set(`${x1.teacherId}:${oldSlot2}`, x1Idx);
              classBusy.set(`${x1.classId}:${oldSlot2}`, x1Idx);
              if (oldRoomX1) roomBusy.set(`${oldRoomX1}:${oldSlot2}`, x1Idx);
              teacherBusy.set(`${x2.teacherId}:${oldSlot1}`, x2Idx);
              classBusy.set(`${x2.classId}:${oldSlot1}`, x2Idx);
              if (oldRoomX2) roomBusy.set(`${oldRoomX2}:${oldSlot1}`, x2Idx);
            } else {
              if (newRoomE1) roomBusy.delete(`${newRoomE1}:${oldSlot2}`);
              if (newRoomE2) roomBusy.delete(`${newRoomE2}:${oldSlot1}`);
              if (newRoomX1) roomBusy.delete(`${newRoomX1}:${oldSlot1}`);
              if (newRoomX2) roomBusy.delete(`${newRoomX2}:${oldSlot2}`);
              teacherBusy.set(`${e1.teacherId}:${oldSlot1}`, idx1);
              classBusy.set(`${e1.classId}:${oldSlot1}`, idx1);
              if (oldRoomE1) roomBusy.set(`${oldRoomE1}:${oldSlot1}`, idx1);
              teacherBusy.set(`${e2.teacherId}:${oldSlot2}`, idx2);
              classBusy.set(`${e2.classId}:${oldSlot2}`, idx2);
              if (oldRoomE2) roomBusy.set(`${oldRoomE2}:${oldSlot2}`, idx2);
              teacherBusy.set(`${x1.teacherId}:${oldSlot2}`, x1Idx);
              classBusy.set(`${x1.classId}:${oldSlot2}`, x1Idx);
              if (oldRoomX1) roomBusy.set(`${oldRoomX1}:${oldSlot2}`, x1Idx);
              teacherBusy.set(`${x2.teacherId}:${oldSlot1}`, x2Idx);
              classBusy.set(`${x2.classId}:${oldSlot1}`, x2Idx);
              if (oldRoomX2) roomBusy.set(`${oldRoomX2}:${oldSlot1}`, x2Idx);
            }
          }
        }
        if (!improved) break;
      }
    }

    if (countHC17AndHC19Violations() > 0) {
      repairHC19Sessions();
      currentObj = computeObjective();
    }

    if (currentObj < bestObj) {
      bestObj = currentObj;
      bestEntries = entries.map((e) => ({ ...e }));
    }
  }

  const durationMs = Date.now() - startTime;
  if (!bestEntries) {
    const fallbackDetails: SolverErrorDetail[] = [];
    if (bestFailureDiagnostic) {
      fallbackDetails.push(bestFailureDiagnostic);
    }
    fallbackDetails.push({
      code: 'SOLVER_INFEASIBLE',
      severity: 'error',
      category: 'Tổ hợp ràng buộc quá chặt',
      message:
        'Không tìm được phương án xếp đồng thời thỏa mãn toàn bộ ràng buộc cứng với tổ hợp dữ liệu, ngày nghỉ giáo viên, quy tắc điểm lẻ, phòng chức năng và tiết khóa hiện tại.',
      solution:
        'Kiểm tra lại: (1) Mục "Giáo viên" – giảm bớt ngày/buổi nghỉ hoặc tăng giới hạn tiết/ngày; (2) Mục "Tiết khóa cứng" – mở khóa các tiết gây kẹt; (3) Mục "Phòng học" & "Môn học" – bổ sung phòng chức năng hoặc bật dạy dự phòng tại phòng của GVCN; (4) Mục "Lớp học" – kiểm tra lịch sang điểm chính của lớp điểm lẻ.',
    });
    return {
      entries: [],
      evaluation: {
        status: 'infeasible',
        score: 0,
        totalGaps: 0,
        morningCoreViolations: 0,
        diagnostics: {
          hardViolations: fallbackDetails.map((d) => `${d.code}: ${d.message}`),
          softSummary: [],
          teacherGaps: [],
          afternoonCorePeriods: [],
          infeasibleReasons: fallbackDetails.map((d) => `${d.code}: ${d.message}`),
          infeasibleDetails: fallbackDetails,
          solverDurationMs: durationMs,
          totalEntries: 0,
          iterations: totalIterations,
        },
      },
    };
  }

  const evaluation = evaluateTimetable(input, bestEntries, durationMs, totalIterations);
  return { entries: bestEntries, evaluation };
}

/**
 * Kiểm tra xung đột tức thì khi người dùng di chuyển / hoán đổi tiết thủ công (Mục 3.10)
 */
export function validateManualSwapOrMove(
  input: SolverInput,
  currentEntries: (PlacedEntry & { id: number })[],
  entryId: number,
  targetTimeSlotId: number
): {
  valid: boolean;
  conflicts: string[];
  swappedWithEntryId: number | null;
  resolvedMovingRoomId: number | null;
  resolvedSwappedRoomId: number | null;
} {
  const conflicts: string[] = [];
  const moving = currentEntries.find((e) => e.id === entryId);
  if (!moving) {
    return {
      valid: false,
      conflicts: ['Không tìm thấy tiết học cần di chuyển.'],
      swappedWithEntryId: null,
      resolvedMovingRoomId: null,
      resolvedSwappedRoomId: null,
    };
  }
  if (moving.lockLevel === 'hard') {
    return {
      valid: false,
      conflicts: ['HC10: Tiết học này đang bị khóa cứng, không được phép di chuyển.'],
      swappedWithEntryId: null,
      resolvedMovingRoomId: moving.roomId,
      resolvedSwappedRoomId: null,
    };
  }

  const teacherMap = new Map(input.teachers.map((t) => [t.id, t]));
  const classMap = new Map(input.classes.map((c) => [c.id, c]));
  const subjectMap = new Map(input.subjects.map((s) => [s.id, s]));
  const roomMap = new Map(input.rooms.map((r) => [r.id, r]));
  const slotMap = new Map(input.timeSlots.map((s) => [s.id, s]));
  const activeRoomsByType = new Map<string, SolverRoom[]>();
  for (const r of input.rooms) {
    if (r.status === 'active') {
      const list = activeRoomsByType.get(r.roomType) || [];
      list.push(r);
      activeRoomsByType.set(r.roomType, list);
    }
  }

  const targetSlot = slotMap.get(targetTimeSlotId);
  const sourceSlot = slotMap.get(moving.timeSlotId);
  const movingSubj = subjectMap.get(moving.subjectId)!;
  const movingTeacher = teacherMap.get(moving.teacherId)!;
  const movingClass = classMap.get(moving.classId)!;
  const movingSatRule = getActiveSatelliteRule(movingClass);

  if (
    !targetSlot ||
    (!targetSlot.isActive && !isSatelliteFridayFallbackSlot(movingSatRule, movingSubj.code, targetSlot))
  ) {
    return {
      valid: false,
      conflicts: ['HC08: Khung giờ đích đang tắt hoặc không tồn tại.'],
      swappedWithEntryId: null,
      resolvedMovingRoomId: moving.roomId,
      resolvedSwappedRoomId: null,
    };
  }

  if (movingSubj.allowedSession === 'morning' && targetSlot.session !== 'morning') {
    conflicts.push(`Môn ${movingSubj.name} chỉ được phép học vào buổi sáng.`);
  }
  if (movingSubj.allowedSession === 'afternoon' && targetSlot.session !== 'afternoon') {
    conflicts.push(`Môn ${movingSubj.name} chỉ được phép học vào buổi chiều.`);
  }
  if (getTeacherBlockedSlotSet(movingTeacher, input.timeSlots).has(slotKey(targetSlot))) {
    conflicts.push(`GV ${movingTeacher.fullName} đăng ký nghỉ / không thể dạy vào ${targetSlot.label}.`);
  }

  if (
    movingSatRule &&
    movingSubj.code.trim().toUpperCase() === movingSatRule.primarySubjectCode &&
    !isSatellitePrimarySlotAllowed(movingSatRule, movingSubj.code, targetSlot)
  ) {
    const expectedLabel =
      movingSatRule.visitDay === 0
        ? 'từ Sáng Thứ 2 đến Sáng Thứ 6'
        : `${sessionLabelVi(movingSatRule.visitSession)} Thứ ${movingSatRule.visitDay}`;
    conflicts.push(
      `HC17: Lớp điểm lẻ ${movingClass.name} chỉ học môn ${movingSubj.name} tại điểm chính vào ${expectedLabel}${
        movingSatRule.allowFridayAfternoonFallback !== false
          ? ' (hoặc dự phòng Chiều Thứ 6 Tiết 1–2 tuần chẵn)'
          : ''
      }.`
    );
  }

  // Check if target slot in the SAME class already has an entry -> swap!
  const occupantInClass = currentEntries.find(
    (e) => e.classId === moving.classId && e.timeSlotId === targetTimeSlotId && e.id !== moving.id
  );

  if (occupantInClass && occupantInClass.lockLevel === 'hard') {
    conflicts.push(`HC10: Tiết đích (${subjectMap.get(occupantInClass.subjectId)?.name}) đang bị khóa cứng.`);
  }

  // Check teacher session cap (4 morning / 3 afternoon) & daily cap (max 7/day or teacher's stricter maxPeriodsPerDay)
  const countTeacherOnDay = (teacherId: number, day: number, excludeIds: number[]): number => {
    let cnt = 0;
    for (const e of currentEntries) {
      if (excludeIds.includes(e.id)) continue;
      if (e.teacherId !== teacherId) continue;
      const sl = slotMap.get(e.timeSlotId);
      if (sl && sl.dayOfWeek === day) cnt++;
    }
    return cnt;
  };

  const countTeacherOnSession = (
    teacherId: number,
    day: number,
    session: string,
    excludeIds: number[]
  ): number => {
    let cnt = 0;
    for (const e of currentEntries) {
      if (excludeIds.includes(e.id)) continue;
      if (e.teacherId !== teacherId) continue;
      const sl = slotMap.get(e.timeSlotId);
      if (sl && sl.dayOfWeek === day && sl.session === session) cnt++;
    }
    return cnt;
  };

  const movingTc = normalizeTeacherConstraints(movingTeacher.teacherConstraints);
  const movingMaxDay =
    movingTc.maxPeriodsPerDay !== null
      ? Math.min(TEACHER_MAX_PERIODS_PER_DAY, movingTc.maxPeriodsPerDay)
      : TEACHER_MAX_PERIODS_PER_DAY;
  if (sourceSlot) {
    const excludeMoving =
      occupantInClass && occupantInClass.teacherId === moving.teacherId
        ? [moving.id, occupantInClass.id]
        : [moving.id];
    if (targetSlot.dayOfWeek !== sourceSlot.dayOfWeek) {
      const dayCntAfter = countTeacherOnDay(moving.teacherId, targetSlot.dayOfWeek, excludeMoving) + 1;
      if (dayCntAfter > movingMaxDay) {
        conflicts.push(
          `HC18: GV ${movingTeacher.fullName} sẽ có ${dayCntAfter} tiết vào Thứ ${targetSlot.dayOfWeek}, vượt giới hạn ${movingMaxDay} tiết/ngày (tối đa ${TEACHER_MAX_MORNING_PERIODS} sáng + ${TEACHER_MAX_AFTERNOON_PERIODS} chiều).`
        );
      }
    }
    if (targetSlot.dayOfWeek !== sourceSlot.dayOfWeek || targetSlot.session !== sourceSlot.session) {
      const sessCap =
        targetSlot.session === 'morning' ? TEACHER_MAX_MORNING_PERIODS : TEACHER_MAX_AFTERNOON_PERIODS;
      const sessCntAfter =
        countTeacherOnSession(moving.teacherId, targetSlot.dayOfWeek, targetSlot.session, excludeMoving) + 1;
      if (sessCntAfter > sessCap) {
        conflicts.push(
          `${targetSlot.session === 'morning' ? 'HC06' : 'HC07'}: GV ${movingTeacher.fullName} sẽ có ${sessCntAfter} tiết buổi ${sessionLabelVi(targetSlot.session).toLowerCase()} Thứ ${targetSlot.dayOfWeek}, vượt mức tối đa ${sessCap} tiết/buổi.`
        );
      }
    }
  }

  // Helper: resolve an available room at a slot (preferring functional room, falling back to class homeroom if allowed)
  const resolveRoomAtSlot = (
    cls: SolverClass,
    subj: SolverSubject,
    preferredRoomId: number | null,
    slotId: number,
    excludeIds: number[]
  ): { roomId: number | null; conflictMsg: string | null } => {
    const busyRoomEntry = new Map<number, (PlacedEntry & { id: number })>();
    for (const e of currentEntries) {
      if (excludeIds.includes(e.id)) continue;
      if (e.timeSlotId === slotId && e.roomId) {
        busyRoomEntry.set(e.roomId, e);
      }
    }

    if (subj.requiredRoomType === 'homeroom') {
      const hrId = cls.homeroomRoomId ?? preferredRoomId;
      if (!hrId) return { roomId: null, conflictMsg: null };
      const blocker = busyRoomEntry.get(hrId);
      if (blocker) {
        return {
          roomId: hrId,
          conflictMsg: `HC03: Phòng ${roomMap.get(hrId)?.name} đang được lớp ${classMap.get(blocker.classId)?.code} sử dụng tại ${slotMap.get(slotId)?.label}.`,
        };
      }
      return { roomId: hrId, conflictMsg: null };
    }

    const funcRooms = activeRoomsByType.get(subj.requiredRoomType) || [];
    // 1. Keep preferred functional room if it is of requiredRoomType and free
    if (
      preferredRoomId &&
      funcRooms.some((r) => r.id === preferredRoomId) &&
      !busyRoomEntry.has(preferredRoomId)
    ) {
      return { roomId: preferredRoomId, conflictMsg: null };
    }
    // 2. Pick any other free functional room of requiredRoomType
    for (const r of funcRooms) {
      if (!busyRoomEntry.has(r.id)) {
        return { roomId: r.id, conflictMsg: null };
      }
    }
    // 3. Fall back to class's homeroom (phòng của GVCN) if subject allows it
    if (canSubjectUseHomeroomFallback(subj) && cls.homeroomRoomId && !busyRoomEntry.has(cls.homeroomRoomId)) {
      return { roomId: cls.homeroomRoomId, conflictMsg: null };
    }
    const refRoomId = preferredRoomId || funcRooms[0]?.id || null;
    const blocker = refRoomId ? busyRoomEntry.get(refRoomId) : undefined;
    return {
      roomId: preferredRoomId,
      conflictMsg: blocker
        ? `HC03: Phòng ${roomMap.get(refRoomId!)?.name} đang được lớp ${classMap.get(blocker.classId)?.code} sử dụng tại ${slotMap.get(slotId)?.label}.`
        : `HC03: Không còn phòng chức năng trống cho môn ${subj.name} tại ${slotMap.get(slotId)?.label}.`,
    };
  };

  // Check teacher conflicts at target/source slots (ignoring occupantInClass if swapping)
  for (const e of currentEntries) {
    if (e.id === moving.id || (occupantInClass && e.id === occupantInClass.id)) continue;
    if (e.timeSlotId === targetTimeSlotId) {
      if (e.teacherId === moving.teacherId) {
        conflicts.push(
          `HC01: GV ${movingTeacher.fullName} đang dạy lớp ${classMap.get(e.classId)?.code} tại ${targetSlot.label}.`
        );
      }
    }
    if (occupantInClass && sourceSlot && e.timeSlotId === moving.timeSlotId) {
      if (e.teacherId === occupantInClass.teacherId) {
        conflicts.push(
          `HC01: Khi hoán đổi, GV ${teacherMap.get(occupantInClass.teacherId)?.fullName} bị trùng với lớp ${classMap.get(e.classId)?.code} tại ${sourceSlot.label}.`
        );
      }
    }
  }

  const excludeForRooms = occupantInClass ? [moving.id, occupantInClass.id] : [moving.id];
  const movingRoomRes = resolveRoomAtSlot(
    movingClass,
    movingSubj,
    moving.roomId,
    targetTimeSlotId,
    excludeForRooms
  );
  if (movingRoomRes.conflictMsg) {
    conflicts.push(movingRoomRes.conflictMsg);
  }

  let resolvedSwappedRoomId: number | null = occupantInClass ? occupantInClass.roomId : null;
  if (occupantInClass && sourceSlot) {
    const occTeacher = teacherMap.get(occupantInClass.teacherId)!;
    const occSubj = subjectMap.get(occupantInClass.subjectId)!;
    const occClass = classMap.get(occupantInClass.classId)!;

    const occRoomRes = resolveRoomAtSlot(
      occClass,
      occSubj,
      occupantInClass.roomId,
      moving.timeSlotId,
      excludeForRooms
    );
    resolvedSwappedRoomId = occRoomRes.roomId;
    if (occRoomRes.conflictMsg) {
      conflicts.push(occRoomRes.conflictMsg.replace('HC03: ', 'HC03: Khi hoán đổi, '));
    }

    if (getTeacherBlockedSlotSet(occTeacher, input.timeSlots).has(slotKey(sourceSlot))) {
      conflicts.push(`GV ${occTeacher.fullName} đăng ký nghỉ / không thể dạy vào ${sourceSlot.label}.`);
    }
    if (occSubj.allowedSession === 'morning' && sourceSlot.session !== 'morning') {
      conflicts.push(`Môn ${occSubj.name} chỉ được phép học vào buổi sáng.`);
    }
    if (occSubj.allowedSession === 'afternoon' && sourceSlot.session !== 'afternoon') {
      conflicts.push(`Môn ${occSubj.name} chỉ được phép học vào buổi chiều.`);
    }
    if (
      !sourceSlot.isActive &&
      !isSatelliteFridayFallbackSlot(movingSatRule, occSubj.code, sourceSlot)
    ) {
      conflicts.push(
        `HC08: Khi hoán đổi, môn ${occSubj.name} không thể chuyển sang khung giờ tắt (${sourceSlot.label}).`
      );
    }
    if (
      movingSatRule &&
      occSubj.code.trim().toUpperCase() === movingSatRule.primarySubjectCode &&
      !isSatellitePrimarySlotAllowed(movingSatRule, occSubj.code, sourceSlot)
    ) {
      const expectedLabel =
        movingSatRule.visitDay === 0
          ? 'từ Sáng Thứ 2 đến Sáng Thứ 6'
          : `${sessionLabelVi(movingSatRule.visitSession)} Thứ ${movingSatRule.visitDay}`;
      conflicts.push(
        `HC17: Khi hoán đổi, môn ${occSubj.name} của lớp điểm lẻ ${movingClass.name} sẽ rời khỏi khung giờ ra điểm chính (${expectedLabel}).`
      );
    }
    const occTc = normalizeTeacherConstraints(occTeacher.teacherConstraints);
    const occMaxDay =
      occTc.maxPeriodsPerDay !== null
        ? Math.min(TEACHER_MAX_PERIODS_PER_DAY, occTc.maxPeriodsPerDay)
        : TEACHER_MAX_PERIODS_PER_DAY;
    const excludeOcc =
      occTeacher.id === moving.teacherId ? [moving.id, occupantInClass.id] : [occupantInClass.id];
    if (sourceSlot.dayOfWeek !== targetSlot.dayOfWeek) {
      const dayCntAfter = countTeacherOnDay(occTeacher.id, sourceSlot.dayOfWeek, excludeOcc) + 1;
      if (dayCntAfter > occMaxDay) {
        conflicts.push(
          `HC18: Khi hoán đổi, GV ${occTeacher.fullName} sẽ có ${dayCntAfter} tiết vào Thứ ${sourceSlot.dayOfWeek}, vượt giới hạn ${occMaxDay} tiết/ngày (tối đa ${TEACHER_MAX_MORNING_PERIODS} sáng + ${TEACHER_MAX_AFTERNOON_PERIODS} chiều).`
        );
      }
    }
    if (sourceSlot.dayOfWeek !== targetSlot.dayOfWeek || sourceSlot.session !== targetSlot.session) {
      const sessCap =
        sourceSlot.session === 'morning' ? TEACHER_MAX_MORNING_PERIODS : TEACHER_MAX_AFTERNOON_PERIODS;
      const sessCntAfter =
        countTeacherOnSession(occTeacher.id, sourceSlot.dayOfWeek, sourceSlot.session, excludeOcc) + 1;
      if (sessCntAfter > sessCap) {
        conflicts.push(
          `${sourceSlot.session === 'morning' ? 'HC06' : 'HC07'}: Khi hoán đổi, GV ${occTeacher.fullName} sẽ có ${sessCntAfter} tiết buổi ${sessionLabelVi(sourceSlot.session).toLowerCase()} Thứ ${sourceSlot.dayOfWeek}, vượt mức tối đa ${sessCap} tiết/buổi.`
        );
      }
    }
  }

  // Post-move HC17 & HC19 validation (session completeness, zero gaps, Friday PM TIN only, satellite Tiết 1-2 & companion ordering)
  if (conflicts.length === 0 && sourceSlot) {
    const activeMaps = buildActiveSessionMaps(input.timeSlots);
    const beforeClassEntries = currentEntries.filter((e) => e.classId === movingClass.id);
    const afterClassEntries = beforeClassEntries.map((e) => {
      if (e.id === moving.id) return { ...e, timeSlotId: targetTimeSlotId };
      if (occupantInClass && e.id === occupantInClass.id) return { ...e, timeSlotId: moving.timeSlotId };
      return e;
    });

    const beforeHC19 = checkClassSessionHC19(
      movingClass,
      beforeClassEntries,
      slotMap,
      subjectMap,
      activeMaps
    );
    const afterHC19 = checkClassSessionHC19(
      movingClass,
      afterClassEntries,
      slotMap,
      subjectMap,
      activeMaps
    );
    if (
      afterHC19.fridayTinErrors > 0 ||
      (afterHC19.violations.length > 0 &&
        (beforeHC19.violations.length === 0 ||
          afterHC19.violations.length > beforeHC19.violations.length))
    ) {
      conflicts.push(...afterHC19.violations);
    }

    if (movingSatRule) {
      const teacherBlockedMap = new Map<number, Set<string>>();
      for (const t of input.teachers) {
        teacherBlockedMap.set(t.id, getTeacherBlockedSlotSet(t, input.timeSlots));
      }
      const hardLocksList = input.lockedSlots.filter((l) => l.lockLevel === 'hard');
      const beforeHC17 = checkSatelliteClassHC17(
        movingClass,
        beforeClassEntries,
        slotMap,
        subjectMap,
        input.assignments,
        teacherBlockedMap,
        hardLocksList,
        activeMaps
      );
      const afterHC17 = checkSatelliteClassHC17(
        movingClass,
        afterClassEntries,
        slotMap,
        subjectMap,
        input.assignments,
        teacherBlockedMap,
        hardLocksList,
        activeMaps
      );
      if (
        afterHC17.violations.length > 0 &&
        (beforeHC17.violations.length === 0 ||
          afterHC17.violations.length > beforeHC17.violations.length)
      ) {
        conflicts.push(...afterHC17.violations);
      }
    }
  }

  return {
    valid: conflicts.length === 0,
    conflicts,
    swappedWithEntryId: occupantInClass ? occupantInClass.id : null,
    resolvedMovingRoomId: movingRoomRes.roomId,
    resolvedSwappedRoomId,
  };
}
