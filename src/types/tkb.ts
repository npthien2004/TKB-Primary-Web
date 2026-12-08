export type UserRole =
  | 'admin'
  | 'principal'
  | 'vice_principal'
  | 'scheduler'
  | 'dept_head'
  | 'teacher';

export interface AppUser {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  department: string | null;
  teacherCode: string | null;
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt?: string;
}

export interface SchoolYear {
  id: number;
  code: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'active' | 'draft' | 'locked';
  isSample: boolean;
  notes: string | null;
  createdAt: string;
}

export interface TeacherConstraintRule {
  blockedDays: number[]; // [2..6] => trống cả sáng & chiều các ngày này
  blockedSessions: string[]; // e.g., ['2-morning', '5-afternoon']
  compactDays: boolean; // Dồn tiết vào các ngày dạy còn lại
  maxTeachingDays: number | null; // Tối đa số ngày dạy/tuần (1..5)
  maxPeriodsPerDay: number | null; // Tối đa số tiết/ngày (1..7)
}

export interface SatelliteCampusRule {
  enabled: boolean;
  visitDay: number; // 0 = linh hoạt (Sáng T2 -> Sáng T6), hoặc 2..6 (VD: 3 = Thứ 3)
  visitSession: 'morning' | 'afternoon'; // VD: 'morning'
  weekParity: 'all' | 'even' | 'odd'; // 'even' = tuần chẵn (2,4,6...), 'odd' = tuần lẻ (1,3,5...), 'all' = mọi tuần
  primarySubjectCode: string; // VD: 'TIN'
  allowDoubleConsecutive: boolean; // Cho phép học 2 tiết Tin học liên tục tại điểm chính
  consecutivePeriods: number; // VD: 2
  companionSubjectCodes: string[]; // VD: ['GDTC'] - môn học kèm theo đến hết buổi tại điểm chính
  allowFridayAfternoonFallback?: boolean; // Dự phòng Chiều Thứ 6 (tuần chẵn, 2 tiết Tin học liên tục)
}

export const DEFAULT_TEACHER_CONSTRAINTS: TeacherConstraintRule = {
  blockedDays: [],
  blockedSessions: [],
  compactDays: false,
  maxTeachingDays: null,
  maxPeriodsPerDay: null,
};

export interface PeriodScheduleItem {
  session: 'morning' | 'afternoon';
  periodNumber: number;
  startTime: string;
  endTime: string;
}

export const DEFAULT_SCHOOL_BELL_SCHEDULE: PeriodScheduleItem[] = [
  { session: 'morning', periodNumber: 1, startTime: '07:00', endTime: '07:35' },
  { session: 'morning', periodNumber: 2, startTime: '07:35', endTime: '08:10' },
  { session: 'morning', periodNumber: 3, startTime: '08:10', endTime: '08:45' },
  { session: 'morning', periodNumber: 4, startTime: '09:05', endTime: '09:40' },
  { session: 'afternoon', periodNumber: 1, startTime: '14:20', endTime: '14:55' },
  { session: 'afternoon', periodNumber: 2, startTime: '15:15', endTime: '15:50' },
  { session: 'afternoon', periodNumber: 3, startTime: '15:50', endTime: '16:25' },
];

export interface TeacherDutyReduction {
  title: string;
  periodsReduced: number;
}

export interface Teacher {
  id: number;
  schoolYearId: number;
  code: string;
  fullName: string;
  department: string;
  position: string;
  roles: string[];
  capableSubjects: string[];
  baseQuotaPeriods: number;
  quotaPeriods: number;
  dutyReductions: TeacherDutyReduction[];
  maxConsecutive: number;
  unavailableSlotKeys: string[];
  teacherConstraints?: TeacherConstraintRule;
  preferences: string | null;
  status: 'active' | 'inactive';
}

export interface Room {
  id: number;
  schoolYearId: number;
  code: string;
  name: string;
  roomType: 'homeroom' | 'it' | 'english' | 'music' | 'art' | 'pe' | 'multipurpose';
  capacity: number;
  status: 'active' | 'maintenance';
  notes: string | null;
}

export interface ClassItem {
  id: number;
  schoolYearId: number;
  code: string;
  name: string;
  grade: number;
  studentCount: number;
  homeroomTeacherId: number | null;
  homeroomRoomId: number | null;
  campusType: 'main' | 'satellite';
  campusName: string;
  satelliteRule: SatelliteCampusRule | null;
  notes: string | null;
}

export interface Subject {
  id: number;
  schoolYearId: number;
  code: string;
  name: string;
  subjectType: 'core' | 'specialist' | 'activity';
  applicableGrades: number[];
  allowedSession: 'morning' | 'afternoon' | 'both';
  preferredSession: 'morning' | 'afternoon' | 'none';
  maxPerDay: number;
  allowConsecutive: boolean;
  maxConsecutive: number;
  requiredRoomType: 'homeroom' | 'it' | 'english' | 'music' | 'art' | 'pe' | 'multipurpose';
  allowHomeroomFallback: boolean;
  avoidLastPeriod: boolean;
  colorHex: string;
}

export interface SubjectRequirement {
  id: number;
  schoolYearId: number;
  grade: number;
  subjectId: number;
  periodsPerWeek: number;
}

export interface TeachingAssignment {
  id: number;
  schoolYearId: number;
  teacherId: number;
  subjectId: number;
  classId: number;
  periodsPerWeek: number;
  assignmentType: 'homeroom' | 'specialist' | 'concurrent' | 'team_leader' | 'vice_principal';
  notes: string | null;
}

export interface TeacherOtherDuty {
  id: number;
  schoolYearId: number;
  teacherId: number;
  dutyName: string;
  equivalentPeriods: number;
  notes: string;
  createdAt?: string;
}

export interface TimeSlot {
  id: number;
  schoolYearId: number;
  dayOfWeek: number;
  session: 'morning' | 'afternoon';
  periodNumber: number;
  startTime: string;
  endTime: string;
  isActive: boolean;
  label: string | null;
}

export interface ConstraintConfig {
  id: number;
  schoolYearId: number;
  code: string;
  name: string;
  constraintType: 'hard' | 'soft';
  weight: number;
  isEnabled: boolean;
  description: string | null;
}

export interface LockedSlot {
  id: number;
  schoolYearId: number;
  classId: number;
  subjectId: number;
  teacherId: number;
  roomId: number | null;
  timeSlotId: number;
  lockLevel: 'hard' | 'soft';
  reason: string;
  lockedByEmail: string;
  lockedAt: string;
}

export interface SolverErrorDetail {
  code: string;
  severity: 'error' | 'warning';
  category: string;
  message: string;
  solution: string;
}

export interface SolverDiagnostics {
  hardViolations: string[];
  softSummary: {
    code: string;
    name: string;
    weight: number;
    violations: number;
    impact: string;
  }[];
  teacherGaps: {
    teacherId: number;
    teacherCode: string;
    teacherName: string;
    gapCount: number;
    details: string[];
  }[];
  afternoonCorePeriods: {
    className: string;
    subjectName: string;
    dayLabel: string;
    periodLabel: string;
    reason: string;
  }[];
  infeasibleReasons: string[];
  infeasibleDetails?: SolverErrorDetail[];
  solverDurationMs: number;
  totalEntries: number;
  iterations: number;
}

export interface TimetableRun {
  id: number;
  schoolYearId: number;
  name: string;
  versionNumber: number;
  status: 'success' | 'suboptimal' | 'infeasible';
  approvalStatus: 'draft' | 'pending' | 'approved' | 'rejected';
  score: number;
  totalGaps: number;
  morningCoreViolations: number;
  diagnostics: SolverDiagnostics | null;
  createdByEmail: string;
  submittedByEmail: string | null;
  submittedAt: string | null;
  approvedByEmail: string | null;
  approvedAt: string | null;
  approvalNote: string | null;
  createdAt: string;
}

export interface TimetableEntry {
  id: number;
  runId: number;
  schoolYearId: number;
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

export interface YearBundle {
  schoolYear: SchoolYear;
  teachers: Teacher[];
  rooms: Room[];
  classes: ClassItem[];
  subjects: Subject[];
  requirements: SubjectRequirement[];
  assignments: TeachingAssignment[];
  otherDuties: TeacherOtherDuty[];
  timeSlots: TimeSlot[];
  constraints: ConstraintConfig[];
  lockedSlots: LockedSlot[];
  runs: TimetableRun[];
  validation: ValidationReport;
}

export interface AuditLogItem {
  id: number;
  schoolYearId: number | null;
  userEmail: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  createdAt: string;
}

export type NavScreenId =
  | 'dashboard'
  | 'school_years'
  | 'teachers'
  | 'classes'
  | 'subjects'
  | 'assignments'
  | 'rooms'
  | 'time_slots'
  | 'constraints'
  | 'locked_slots'
  | 'validation'
  | 'solver'
  | 'timetable'
  | 'approvals'
  | 'reports'
  | 'data_exchange'
  | 'users'
  | 'audit_logs';

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Quản trị hệ thống',
  principal: 'Hiệu trưởng',
  vice_principal: 'Phó Hiệu trưởng',
  scheduler: 'Người xếp TKB',
  dept_head: 'Tổ trưởng chuyên môn',
  teacher: 'Giáo viên',
};

export const ROOM_TYPE_LABELS: Record<string, string> = {
  homeroom: 'Phòng của GVCN',
  it: 'Phòng Tin học',
  english: 'Phòng Ngoại ngữ',
  music: 'Phòng Âm nhạc',
  art: 'Phòng Mỹ thuật',
  pe: 'Sân Thể dục / Đa năng',
  multipurpose: 'Phòng đa năng',
};

export const SUBJECT_TYPE_LABELS: Record<string, string> = {
  core: 'Môn văn hóa',
  specialist: 'Môn chuyên biệt',
  activity: 'Hoạt động GD',
};

export const ASSIGNMENT_TYPE_LABELS: Record<string, string> = {
  homeroom: 'GVCN giảng dạy',
  specialist: 'GV chuyên biệt',
  concurrent: 'Kiêm nhiệm',
  team_leader: 'Tổng phụ trách Đội',
  vice_principal: 'Phó Hiệu trưởng',
};

export const RUN_STATUS_LABELS: Record<string, { label: string; colorClass: string }> = {
  success: { label: 'Thành công / Tốt', colorClass: 'text-emerald-700' },
  suboptimal: { label: 'Hợp lệ · Chưa tối ưu', colorClass: 'text-amber-700' },
  infeasible: { label: 'Không thể xếp', colorClass: 'text-red-700' },
};

export const APPROVAL_LABELS: Record<string, { label: string; colorClass: string }> = {
  draft: { label: 'Bản nháp', colorClass: 'text-slate-600' },
  pending: { label: 'Chờ phê duyệt', colorClass: 'text-amber-700' },
  approved: { label: 'Đã phê duyệt', colorClass: 'text-emerald-700' },
  rejected: { label: 'Yêu cầu chỉnh sửa', colorClass: 'text-red-700' },
};

export function canEditData(role?: UserRole): boolean {
  return role === 'admin' || role === 'principal' || role === 'vice_principal' || role === 'scheduler';
}

export function canApprove(role?: UserRole): boolean {
  return role === 'admin' || role === 'principal' || role === 'vice_principal';
}
