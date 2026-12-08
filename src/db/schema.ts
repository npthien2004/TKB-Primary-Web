import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. SCHOOL_YEARS – Quản lý nhiều năm học
export const schoolYears = pgTable('school_years', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // e.g., "2025-2026"
  name: text('name').notNull(), // e.g., "Năm học 2025 – 2026"
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  status: text('status').notNull().default('active'), // 'active' | 'draft' | 'locked'
  isSample: boolean('is_sample').notNull().default(false),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. USERS – Tài khoản người dùng & Phân quyền RBAC (Mục 8)
// Roles: 'admin' | 'principal' | 'vice_principal' | 'scheduler' | 'dept_head' | 'teacher'
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID
  email: text('email').notNull(),
  fullName: text('full_name').notNull().default(''),
  role: text('role').notNull().default('teacher'),
  department: text('department').default(''), // Phạm vi tổ chuyên môn nếu là Tổ trưởng
  teacherCode: text('teacher_code').default(''), // Liên kết mã giáo viên nếu là Giáo viên
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export interface TeacherConstraintRule {
  blockedDays: number[]; // [2..6] => trống cả sáng & chiều các ngày này
  blockedSessions: string[]; // e.g., ['2-morning', '5-afternoon']
  compactDays: boolean; // Dồn tiết vào các ngày còn lại (giảm số ngày dạy)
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
  companionSubjectCodes: string[]; // VD: ['GDTC', 'TA'] - môn học kèm theo đến hết buổi tại điểm chính
  allowFridayAfternoonFallback?: boolean; // Nếu không xếp được từ Sáng T2 -> Sáng T6 thì dự phòng Chiều T6 (tuần chẵn, 2 tiết liền)
}

export interface TeacherDutyReduction {
  title: string; // VD: "Quản lý phần mềm hồ sơ cán bộ công chức"
  periodsReduced: number; // Số tiết giảm/tuần do Ban giám hiệu quy định
}

// 3. TEACHERS – Hồ sơ giáo viên (Mỗi người 1 mã duy nhất/năm, hỗ trợ đa vai trò & kiêm nhiệm)
export const teachers = pgTable(
  'teachers',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(), // GV01..GV28 – duy nhất trong năm học
    fullName: text('full_name').notNull(),
    department: text('department').notNull().default('Tổ Chuyên biệt'),
    position: text('position').notNull().default('Giáo viên'), // Giáo viên | Tổ trưởng | Tổ phó | Tổng phụ trách Đội | Phó Hiệu trưởng | Hiệu trưởng
    roles: jsonb('roles').$type<string[]>().notNull().default([]), // ['GVCN', 'GVBM', 'Kiêm nhiệm', 'Tổng phụ trách', 'Tổ trưởng', 'Tổ phó', 'BGH']
    capableSubjects: jsonb('capable_subjects').$type<string[]>().notNull().default([]), // Mã môn có thể dạy
    baseQuotaPeriods: integer('base_quota_periods').notNull().default(24), // Định mức chuẩn Bộ GD&ĐT (24 tiết/tuần)
    quotaPeriods: integer('quota_periods').notNull().default(24), // Định mức thực dạy sau giảm tiết
    dutyReductions: jsonb('duty_reductions')
      .$type<TeacherDutyReduction[]>()
      .notNull()
      .default([]), // Nhiệm vụ khác được BGH quy định giảm tiết
    maxConsecutive: integer('max_consecutive').notNull().default(3), // Giới hạn tiết liên tiếp
    unavailableSlotKeys: jsonb('unavailable_slot_keys').$type<string[]>().notNull().default([]), // e.g., ['2-morning-1']
    teacherConstraints: jsonb('teacher_constraints')
      .$type<TeacherConstraintRule>()
      .notNull()
      .default({
        blockedDays: [],
        blockedSessions: [],
        compactDays: false,
        maxTeachingDays: null,
        maxPeriodsPerDay: null,
      }),
    preferences: text('preferences').default(''),
    status: text('status').notNull().default('active'), // 'active' | 'inactive'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('teachers_year_code_idx').on(table.schoolYearId, table.code)]
);

// 4. ROOMS – Danh mục phòng học chính và phòng chức năng
export const rooms = pgTable(
  'rooms',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    roomType: text('room_type').notNull().default('homeroom'), // 'homeroom' | 'it' | 'english' | 'music' | 'art' | 'pe' | 'multipurpose'
    capacity: integer('capacity').notNull().default(40),
    status: text('status').notNull().default('active'), // 'active' | 'maintenance'
    notes: text('notes').default(''),
  },
  (table) => [uniqueIndex('rooms_year_code_idx').on(table.schoolYearId, table.code)]
);

// 5. CLASSES – Lớp học theo năm học (Khối 1-5), gắn GVCN (1-1), Phòng chính (1-1) & quy tắc Điểm lẻ
export const classes = pgTable(
  'classes',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(), // 1A, 1B, ..., 5C
    name: text('name').notNull(),
    grade: integer('grade').notNull(), // 1..5
    studentCount: integer('student_count').notNull().default(35),
    homeroomTeacherId: integer('homeroom_teacher_id').references(() => teachers.id, {
      onDelete: 'set null',
    }),
    homeroomRoomId: integer('homeroom_room_id').references(() => rooms.id, {
      onDelete: 'set null',
    }),
    campusType: text('campus_type').notNull().default('main'), // 'main' | 'satellite'
    campusName: text('campus_name').notNull().default('Điểm chính'),
    satelliteRule: jsonb('satellite_rule').$type<SatelliteCampusRule | null>().default(null),
    notes: text('notes').default(''),
  },
  (table) => [uniqueIndex('classes_year_code_idx').on(table.schoolYearId, table.code)]
);

// 6. SUBJECTS – Danh mục môn học & quy tắc xếp lịch theo môn
export const subjects = pgTable(
  'subjects',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(), // TOAN, TV, TA, TIN, GDTC, AN, MT, DD, TNXH, KH, LSDL, CN, HDTN
    name: text('name').notNull(),
    subjectType: text('subject_type').notNull().default('core'), // 'core' | 'specialist' | 'activity'
    applicableGrades: jsonb('applicable_grades').$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
    allowedSession: text('allowed_session').notNull().default('both'), // 'morning' | 'afternoon' | 'both'
    preferredSession: text('preferred_session').notNull().default('none'), // 'morning' | 'afternoon' | 'none'
    maxPerDay: integer('max_per_day').notNull().default(2),
    allowConsecutive: boolean('allow_consecutive').notNull().default(true),
    maxConsecutive: integer('max_consecutive').notNull().default(2),
    requiredRoomType: text('required_room_type').notNull().default('homeroom'),
    allowHomeroomFallback: boolean('allow_homeroom_fallback').notNull().default(true),
    avoidLastPeriod: boolean('avoid_last_period').notNull().default(false),
    colorHex: text('color_hex').notNull().default('#E2E8F0'),
  },
  (table) => [uniqueIndex('subjects_year_code_idx').on(table.schoolYearId, table.code)]
);

// 7. SUBJECT_REQUIREMENTS – Định mức số tiết/tuần theo khối và năm học
export const subjectRequirements = pgTable(
  'subject_requirements',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    grade: integer('grade').notNull(), // 1..5
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    periodsPerWeek: integer('periods_per_week').notNull().default(0),
  },
  (table) => [
    uniqueIndex('subj_req_year_grade_subj_idx').on(
      table.schoolYearId,
      table.grade,
      table.subjectId
    ),
  ]
);

// 8. TEACHING_ASSIGNMENTS – Phân công chuyên môn (GV - Môn - Lớp - Số tiết)
export const teachingAssignments = pgTable(
  'teaching_assignments',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    teacherId: integer('teacher_id')
      .references(() => teachers.id, { onDelete: 'cascade' })
      .notNull(),
    subjectId: integer('subject_id')
      .references(() => subjects.id, { onDelete: 'cascade' })
      .notNull(),
    classId: integer('class_id')
      .references(() => classes.id, { onDelete: 'cascade' })
      .notNull(),
    periodsPerWeek: integer('periods_per_week').notNull(),
    assignmentType: text('assignment_type').notNull().default('homeroom'), // 'homeroom' | 'specialist' | 'concurrent' | 'team_leader' | 'vice_principal'
    notes: text('notes').default(''),
  },
  (table) => [
    uniqueIndex('teach_assign_year_cls_subj_teacher_idx').on(
      table.schoolYearId,
      table.classId,
      table.subjectId,
      table.teacherId
    ),
  ]
);

// 8b. TEACHER_OTHER_DUTIES – Phân công nhiệm vụ khác bù tiết thiếu cho giáo viên bộ môn/chưa đủ định mức
export const teacherOtherDuties = pgTable('teacher_other_duties', {
  id: serial('id').primaryKey(),
  schoolYearId: integer('school_year_id')
    .references(() => schoolYears.id, { onDelete: 'cascade' })
    .notNull(),
  teacherId: integer('teacher_id')
    .references(() => teachers.id, { onDelete: 'cascade' })
    .notNull(),
  dutyName: text('duty_name').notNull(), // VD: "Trực thư viện", "Câu lạc bộ Thể dục", "Mở và chủ nhiệm câu lạc bộ Mĩ thuật"
  equivalentPeriods: integer('equivalent_periods').notNull().default(1), // Số tiết quy đổi bù vào định mức thiếu/tuần
  notes: text('notes').notNull().default(''), // Ghi chú chi tiết của BGH
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. TIME_SLOTS – Khung thời gian (5 sáng x 4 tiết, 4 chiều x 3 tiết, cấu hình linh hoạt)
export const timeSlots = pgTable(
  'time_slots',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    dayOfWeek: integer('day_of_week').notNull(), // 2..6 (Thứ 2 .. Thứ 6)
    session: text('session').notNull(), // 'morning' | 'afternoon'
    periodNumber: integer('period_number').notNull(), // 1..4 morning, 1..3 afternoon
    startTime: text('start_time').notNull(), // "07:30"
    endTime: text('end_time').notNull(), // "08:05"
    isActive: boolean('is_active').notNull().default(true),
    label: text('label').default(''),
  },
  (table) => [
    uniqueIndex('time_slots_year_day_sess_per_idx').on(
      table.schoolYearId,
      table.dayOfWeek,
      table.session,
      table.periodNumber
    ),
  ]
);

// 10. CONSTRAINTS – Cấu hình ràng buộc cứng & mềm với trọng số ưu tiên
export const constraintsConfig = pgTable(
  'constraints_config',
  {
    id: serial('id').primaryKey(),
    schoolYearId: integer('school_year_id')
      .references(() => schoolYears.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(), // HC01..HC16, SC01..SC09
    name: text('name').notNull(),
    constraintType: text('constraint_type').notNull(), // 'hard' | 'soft'
    weight: integer('weight').notNull().default(50), // 0..100
    isEnabled: boolean('is_enabled').notNull().default(true),
    description: text('description').default(''),
  },
  (table) => [uniqueIndex('constraints_year_code_idx').on(table.schoolYearId, table.code)]
);

// 11. LOCKED_SLOTS – Tiết khóa cứng và khóa mềm
export const lockedSlots = pgTable('locked_slots', {
  id: serial('id').primaryKey(),
  schoolYearId: integer('school_year_id')
    .references(() => schoolYears.id, { onDelete: 'cascade' })
    .notNull(),
  classId: integer('class_id')
    .references(() => classes.id, { onDelete: 'cascade' })
    .notNull(),
  subjectId: integer('subject_id')
    .references(() => subjects.id, { onDelete: 'cascade' })
    .notNull(),
  teacherId: integer('teacher_id')
    .references(() => teachers.id, { onDelete: 'cascade' })
    .notNull(),
  roomId: integer('room_id')
    .references(() => rooms.id, { onDelete: 'set null' }),
  timeSlotId: integer('time_slot_id')
    .references(() => timeSlots.id, { onDelete: 'cascade' })
    .notNull(),
  lockLevel: text('lock_level').notNull().default('hard'), // 'hard' | 'soft'
  reason: text('reason').notNull().default(''),
  lockedByEmail: text('locked_by_email').notNull().default(''),
  lockedAt: timestamp('locked_at').defaultNow().notNull(),
});

// 12. TIMETABLE_RUNS – Phiên chạy thuật toán & phương án TKB + phê duyệt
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

export const timetableRuns = pgTable('timetable_runs', {
  id: serial('id').primaryKey(),
  schoolYearId: integer('school_year_id')
    .references(() => schoolYears.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  versionNumber: integer('version_number').notNull().default(1),
  status: text('status').notNull().default('success'), // 'success' | 'suboptimal' | 'infeasible'
  approvalStatus: text('approval_status').notNull().default('draft'), // 'draft' | 'pending' | 'approved' | 'rejected'
  score: integer('score').notNull().default(0),
  totalGaps: integer('total_gaps').notNull().default(0),
  morningCoreViolations: integer('morning_core_violations').notNull().default(0),
  diagnostics: jsonb('diagnostics').$type<SolverDiagnostics>(),
  configSnapshot: jsonb('config_snapshot').$type<Record<string, unknown>>(),
  createdByEmail: text('created_by_email').notNull().default(''),
  submittedByEmail: text('submitted_by_email').default(''),
  submittedAt: timestamp('submitted_at'),
  approvedByEmail: text('approved_by_email').default(''),
  approvedAt: timestamp('approved_at'),
  approvalNote: text('approval_note').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 13. TIMETABLE_ENTRIES – Chi tiết từng tiết học trong một phương án TKB
export const timetableEntries = pgTable('timetable_entries', {
  id: serial('id').primaryKey(),
  runId: integer('run_id')
    .references(() => timetableRuns.id, { onDelete: 'cascade' })
    .notNull(),
  schoolYearId: integer('school_year_id')
    .references(() => schoolYears.id, { onDelete: 'cascade' })
    .notNull(),
  classId: integer('class_id')
    .references(() => classes.id, { onDelete: 'cascade' })
    .notNull(),
  subjectId: integer('subject_id')
    .references(() => subjects.id, { onDelete: 'cascade' })
    .notNull(),
  teacherId: integer('teacher_id')
    .references(() => teachers.id, { onDelete: 'cascade' })
    .notNull(),
  roomId: integer('room_id')
    .references(() => rooms.id, { onDelete: 'set null' }),
  timeSlotId: integer('time_slot_id')
    .references(() => timeSlots.id, { onDelete: 'cascade' })
    .notNull(),
  isLocked: boolean('is_locked').notNull().default(false),
  lockLevel: text('lock_level').notNull().default('none'), // 'none' | 'soft' | 'hard'
});

// 14. AUDIT_LOGS – Nhật ký thao tác hệ thống
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  schoolYearId: integer('school_year_id').references(() => schoolYears.id, {
    onDelete: 'set null',
  }),
  userEmail: text('user_email').notNull(),
  userRole: text('user_role').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').default(''),
  summary: text('summary').notNull(),
  details: jsonb('details').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const schoolYearsRelations = relations(schoolYears, ({ many }) => ({
  teachers: many(teachers),
  rooms: many(rooms),
  classes: many(classes),
  subjects: many(subjects),
  otherDuties: many(teacherOtherDuties),
  timeSlots: many(timeSlots),
  timetableRuns: many(timetableRuns),
}));

export const timetableRunsRelations = relations(timetableRuns, ({ one, many }) => ({
  schoolYear: one(schoolYears, {
    fields: [timetableRuns.schoolYearId],
    references: [schoolYears.id],
  }),
  entries: many(timetableEntries),
}));
