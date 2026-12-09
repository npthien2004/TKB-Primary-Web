import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Response } from 'express';
import { z } from 'zod';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { createPool, db } from '../db/index.ts';
import {
  auditLogs,
  classes,
  constraintsConfig,
  lockedSlots,
  rooms,
  schoolYears,
  subjectRequirements,
  subjects,
  teacherOtherDuties,
  teachers,
  teachingAssignments,
  timeSlots,
  timetableEntries,
  timetableRuns,
  users,
} from '../db/schema.ts';
import { type AuthRequest, requireAuth, requireRoles, type UserRole } from '../middleware/auth.ts';
import {
  copySchoolYearData,
  DEFAULT_CONSTRAINTS,
  initializeEmptySchoolYearDefaults,
  seedSampleSchoolYear,
} from './seedData.ts';
import {
  buildErrorDetailsFromViolations,
  canSubjectUseHomeroomFallback,
  evaluateTimetable,
  getSolutionForIssue,
  PlacedEntry,
  SolverInput,
  SolverStrategy,
  solveSchoolTimetable,
  validateManualSwapOrMove,
  validateSchoolYearData,
} from './solver.ts';
import {
  EXCEL_TEMPLATE_SCHEMAS,
  generateImportErrorReportWorkbook,
  generateSolverErrorReportWorkbook,
  generateTemplateWorkbook,
  generateTimetableWorkbook,
  normalizeClassRow,
  normalizeRoomRow,
  normalizeTeacherRow,
  parseExcelBuffer,
  type TimetableExportScope,
} from './excelService.ts';
import { generateTimetablePdf, type PdfExportScope } from './pdfService.ts';
import { generateRoomCodingGuideDocx, generateWorkflowGuideDocx } from './wordGuideService.ts';
import { normalizeDutyReductions, PRIMARY_STANDARD_QUOTA } from '../lib/quotaRules.ts';

export const apiRouter = express.Router();

// Helper: Audit logging
async function writeAudit(
  req: AuthRequest,
  params: {
    schoolYearId?: number | null;
    action: string;
    entityType: string;
    entityId?: string | number;
    summary: string;
    details?: Record<string, unknown>;
  }
) {
  try {
    await db.insert(auditLogs).values({
      schoolYearId: params.schoolYearId ?? null,
      userEmail: req.appUser?.email || 'unknown',
      userRole: req.appUser?.role || 'teacher',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId !== undefined ? String(params.entityId) : '',
      summary: params.summary,
      details: params.details ?? {},
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

// Helper: Ensure school year exists and is not locked for mutations
async function assertYearWritable(yearId: number, res: Response): Promise<boolean> {
  const rows = await db.select().from(schoolYears).where(eq(schoolYears.id, yearId)).limit(1);
  if (rows.length === 0) {
    res.status(404).json({ error: 'Không tìm thấy năm học.' });
    return false;
  }
  if (rows[0].status === 'locked') {
    res.status(403).json({
      error: 'Năm học này đã bị khóa để bảo toàn dữ liệu lịch sử. Không thể chỉnh sửa.',
    });
    return false;
  }
  return true;
}

// Helper: Load full SolverInput for a school year
async function loadSolverInput(yearId: number): Promise<SolverInput> {
  const [
    teacherRows,
    roomRows,
    classRows,
    subjectRows,
    reqRows,
    assignRows,
    slotRows,
    constraintRows,
    lockRows,
  ] = await Promise.all([
    db.select().from(teachers).where(eq(teachers.schoolYearId, yearId)),
    db.select().from(rooms).where(eq(rooms.schoolYearId, yearId)),
    db.select().from(classes).where(eq(classes.schoolYearId, yearId)),
    db.select().from(subjects).where(eq(subjects.schoolYearId, yearId)),
    db.select().from(subjectRequirements).where(eq(subjectRequirements.schoolYearId, yearId)),
    db.select().from(teachingAssignments).where(eq(teachingAssignments.schoolYearId, yearId)),
    db.select().from(timeSlots).where(eq(timeSlots.schoolYearId, yearId)),
    db.select().from(constraintsConfig).where(eq(constraintsConfig.schoolYearId, yearId)),
    db.select().from(lockedSlots).where(eq(lockedSlots.schoolYearId, yearId)),
  ]);

  const existingCodes = new Set(constraintRows.map((c) => c.code));
  const missingDefaults = DEFAULT_CONSTRAINTS.filter((dc) => !existingCodes.has(dc.code));
  let allConstraintRows = constraintRows;
  if (missingDefaults.length > 0) {
    const insertedMissing = await db
      .insert(constraintsConfig)
      .values(missingDefaults.map((dc) => ({ ...dc, schoolYearId: yearId })))
      .returning();
    allConstraintRows = [...constraintRows, ...insertedMissing];
  }

  return {
    teachers: teacherRows.map((t) => ({
      ...t,
      roles: Array.isArray(t.roles) ? t.roles : [],
      capableSubjects: Array.isArray(t.capableSubjects) ? t.capableSubjects : [],
      baseQuotaPeriods: typeof t.baseQuotaPeriods === 'number' ? t.baseQuotaPeriods : PRIMARY_STANDARD_QUOTA,
      dutyReductions: normalizeDutyReductions(t.dutyReductions),
      unavailableSlotKeys: Array.isArray(t.unavailableSlotKeys) ? t.unavailableSlotKeys : [],
      teacherConstraints: t.teacherConstraints ?? {
        blockedDays: [],
        blockedSessions: [],
        compactDays: false,
        maxTeachingDays: null,
        maxPeriodsPerDay: null,
      },
    })),
    rooms: roomRows,
    classes: classRows.map((c) => ({
      ...c,
      campusType: c.campusType === 'satellite' ? 'satellite' : 'main',
      campusName: c.campusName || (c.campusType === 'satellite' ? 'Điểm lẻ' : 'Điểm chính'),
      satelliteRule: c.satelliteRule ?? null,
    })),
    subjects: subjectRows,
    requirements: reqRows,
    assignments: assignRows,
    timeSlots: slotRows,
    constraints: allConstraintRows,
    lockedSlots: lockRows,
  };
}

const CAN_MANAGE_DATA: UserRole[] = ['admin', 'principal', 'vice_principal', 'scheduler'];
const CAN_APPROVE: UserRole[] = ['admin', 'principal', 'vice_principal'];

// All API routes require Firebase Authentication
apiRouter.use(requireAuth);

// =========================================================================
// 1. CURRENT USER & AUTO-BOOTSTRAP SAMPLE YEAR
// =========================================================================
apiRouter.get('/me', async (req: AuthRequest, res) => {
  try {
    let years = await db.select().from(schoolYears).orderBy(desc(schoolYears.id));
    if (years.length === 0) {
      const seeded = await seedSampleSchoolYear();
      years = [seeded];
    }
    res.json({
      user: req.appUser,
      schoolYears: years,
    });
  } catch (error) {
    console.error('Error in /api/me:', error);
    res.status(500).json({ error: 'Không thể tải thông tin tài khoản và năm học.' });
  }
});

// =========================================================================
// 2. SCHOOL YEARS (QUẢN LÝ NHIỀU NĂM HỌC)
// =========================================================================
apiRouter.get('/school-years', async (_req: AuthRequest, res) => {
  try {
    const years = await db.select().from(schoolYears).orderBy(desc(schoolYears.id));
    res.json(years);
  } catch (error) {
    console.error('Error fetching school years:', error);
    res.status(500).json({ error: 'Không thể tải danh sách năm học.' });
  }
});

const createYearSchema = z.object({
  code: z.string().min(4).max(32),
  name: z.string().min(3).max(160),
  startDate: z.string().min(4).max(32),
  endDate: z.string().min(4).max(32),
  copyFromYearId: z.number().int().positive().nullable().optional(),
  isSample: z.boolean().optional(),
  notes: z.string().max(500).optional(),
});

apiRouter.post('/school-years', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const parsed = createYearSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Dữ liệu năm học không hợp lệ.', details: parsed.error.flatten() });
  }
  try {
    const { code, name, startDate, endDate, copyFromYearId, isSample, notes } = parsed.data;
    const cleanCode = code.trim().replace(/\s*[–—-]\s*/g, '-').replace(/\s+/g, ' ');
    const normCode = cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '');
    const existingYears = await db.select({ id: schoolYears.id, code: schoolYears.code }).from(schoolYears);
    if (existingYears.some((y) => y.code.toLowerCase().replace(/[^a-z0-9]/g, '') === normCode)) {
      return res.status(409).json({
        error: `Mã năm học "${cleanCode}" đã tồn tại (hoặc bị trùng định dạng với năm học hiện có).`,
      });
    }

    const [created] = await db
      .insert(schoolYears)
      .values({
        code: cleanCode,
        name: name.trim(),
        startDate,
        endDate,
        status: 'draft',
        isSample: Boolean(isSample),
        notes: notes || '',
      })
      .returning();

    if (copyFromYearId) {
      await copySchoolYearData(copyFromYearId, created.id);
    } else {
      await initializeEmptySchoolYearDefaults(created.id);
    }

    await writeAudit(req, {
      schoolYearId: created.id,
      action: copyFromYearId ? 'COPY_YEAR' : 'CREATE_YEAR',
      entityType: 'school_year',
      entityId: created.id,
      summary: copyFromYearId
        ? `Tạo năm học ${created.code} và sao chép dữ liệu nền từ năm học #${copyFromYearId}`
        : `Tạo mới năm học ${created.code}`,
    });

    res.status(201).json(created);
  } catch (error: unknown) {
    console.error('Create school year error:', error);
    const pgCode = (error as { code?: string })?.code;
    if (pgCode === '23505') {
      return res.status(409).json({ error: 'Mã năm học này đã tồn tại.' });
    }
    res.status(500).json({ error: 'Không thể tạo năm học mới.' });
  }
});

apiRouter.post('/school-years/seed-sample', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  try {
    const suffix = Math.floor(100 + Math.random() * 900);
    const sy = await seedSampleSchoolYear(
      `2026-2027-M${suffix}`,
      `Năm học mẫu thử nghiệm #${suffix} (28 GV / 16 lớp)`
    );
    await writeAudit(req, {
      schoolYearId: sy.id,
      action: 'SEED_SAMPLE',
      entityType: 'school_year',
      entityId: sy.id,
      summary: `Khởi tạo năm học dữ liệu mẫu thử nghiệm ${sy.code}`,
    });
    res.status(201).json(sy);
  } catch (error) {
    console.error('Seed sample error:', error);
    res.status(500).json({ error: 'Không thể tạo dữ liệu mẫu.' });
  }
});

const patchYearSchema = z.object({
  name: z.string().min(3).max(160).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  status: z.enum(['active', 'draft', 'locked']).optional(),
  notes: z.string().max(500).optional(),
});

apiRouter.patch('/school-years/:id', requireRoles(...CAN_APPROVE), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  const parsed = patchYearSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu cập nhật không hợp lệ.' });

  try {
    const [updated] = await db
      .update(schoolYears)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(schoolYears.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy năm học.' });

    await writeAudit(req, {
      schoolYearId: id,
      action: parsed.data.status === 'locked' ? 'LOCK_YEAR' : 'UPDATE_YEAR',
      entityType: 'school_year',
      entityId: id,
      summary: `Cập nhật năm học ${updated.code} (Trạng thái: ${updated.status})`,
    });
    res.json(updated);
  } catch (error) {
    console.error('Update school year error:', error);
    res.status(500).json({ error: 'Không thể cập nhật năm học.' });
  }
});

apiRouter.delete('/school-years/:id', requireRoles(...CAN_APPROVE), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  }

  try {
    const allYears = await db
      .select({ id: schoolYears.id, code: schoolYears.code, name: schoolYears.name, status: schoolYears.status })
      .from(schoolYears);
    const target = allYears.find((y) => y.id === id);
    if (!target) {
      return res.status(404).json({ error: 'Không tìm thấy năm học.' });
    }
    if (target.status === 'locked') {
      return res.status(403).json({
        error: 'Năm học đang bị khóa để bảo toàn dữ liệu lịch sử. Vui lòng mở khóa trước khi xóa.',
      });
    }
    if (allYears.length <= 1) {
      return res.status(400).json({
        error: 'Không thể xóa năm học duy nhất còn lại trong hệ thống.',
      });
    }

    const [deleted] = await db.delete(schoolYears).where(eq(schoolYears.id, id)).returning();
    if (!deleted) {
      return res.status(404).json({ error: 'Không tìm thấy năm học.' });
    }

    await writeAudit(req, {
      schoolYearId: null,
      action: 'DELETE_YEAR',
      entityType: 'school_year',
      entityId: deleted.id,
      summary: `Xóa năm học ${deleted.code} – ${deleted.name}`,
      details: { deletedCode: deleted.code, deletedName: deleted.name, wasSample: deleted.isSample },
    });

    res.json({ deleted: true, deletedId: deleted.id });
  } catch (error) {
    console.error('Delete school year error:', error);
    res.status(500).json({ error: 'Không thể xóa năm học.' });
  }
});

// =========================================================================
// 3. SCHOOL YEAR FULL DATA BUNDLE
// =========================================================================
apiRouter.get('/school-years/:yearId/bundle', async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId)) return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  try {
    const yearRows = await db.select().from(schoolYears).where(eq(schoolYears.id, yearId)).limit(1);
    if (yearRows.length === 0) return res.status(404).json({ error: 'Không tìm thấy năm học.' });

    const solverInput = await loadSolverInput(yearId);
    const [runs, otherDutyRows] = await Promise.all([
      db
        .select()
        .from(timetableRuns)
        .where(eq(timetableRuns.schoolYearId, yearId))
        .orderBy(desc(timetableRuns.id)),
      db
        .select()
        .from(teacherOtherDuties)
        .where(eq(teacherOtherDuties.schoolYearId, yearId)),
    ]);

    const validation = validateSchoolYearData(solverInput);

    res.json({
      schoolYear: yearRows[0],
      teachers: solverInput.teachers.sort((a, b) => a.code.localeCompare(b.code)),
      rooms: solverInput.rooms.sort((a, b) => a.code.localeCompare(b.code)),
      classes: solverInput.classes.sort((a, b) => a.grade - b.grade || a.code.localeCompare(b.code)),
      subjects: solverInput.subjects.sort((a, b) => a.code.localeCompare(b.code)),
      requirements: solverInput.requirements,
      assignments: solverInput.assignments,
      otherDuties: otherDutyRows.sort((a, b) => a.id - b.id),
      timeSlots: solverInput.timeSlots.sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek ||
          (a.session === 'morning' ? 0 : 1) - (b.session === 'morning' ? 0 : 1) ||
          a.periodNumber - b.periodNumber
      ),
      constraints: solverInput.constraints.sort((a, b) => a.code.localeCompare(b.code)),
      lockedSlots: solverInput.lockedSlots,
      runs,
      validation,
    });
  } catch (error) {
    console.error('Bundle load error:', error);
    res.status(500).json({ error: 'Không thể tải dữ liệu năm học.' });
  }
});

// =========================================================================
// 4. TEACHERS CRUD (28 GV, 1 mã duy nhất, vai trò kiêm nhiệm, giờ bận)
// =========================================================================
const teacherConstraintRuleSchema = z
  .object({
    blockedDays: z.array(z.number().int().min(2).max(6)).max(5).default([]),
    blockedSessions: z
      .array(z.string().regex(/^[2-6]-(morning|afternoon)$/))
      .max(10)
      .default([]),
    compactDays: z.boolean().default(false),
    maxTeachingDays: z.number().int().min(1).max(5).nullable().default(null),
    maxPeriodsPerDay: z.number().int().min(1).max(7).nullable().default(null),
  })
  .default({
    blockedDays: [],
    blockedSessions: [],
    compactDays: false,
    maxTeachingDays: null,
    maxPeriodsPerDay: null,
  });

const teacherDutyReductionSchema = z.object({
  title: z.string().trim().min(2).max(160),
  periodsReduced: z.number().int().min(1).max(24),
});

const teacherSchema = z.object({
  code: z.string().min(2).max(24),
  fullName: z.string().min(2).max(120),
  department: z.string().min(1).max(80),
  position: z.string().min(1).max(80),
  roles: z.array(z.string()).default([]),
  capableSubjects: z.array(z.string()).default([]),
  baseQuotaPeriods: z.number().int().min(0).max(35).default(PRIMARY_STANDARD_QUOTA),
  quotaPeriods: z.number().int().min(0).max(35).default(PRIMARY_STANDARD_QUOTA),
  dutyReductions: z.array(teacherDutyReductionSchema).max(20).default([]),
  maxConsecutive: z.number().int().min(1).max(4).default(4),
  unavailableSlotKeys: z.array(z.string()).default([]),
  teacherConstraints: teacherConstraintRuleSchema.optional(),
  preferences: z.string().max(400).optional().default(''),
  status: z.enum(['active', 'inactive']).default('active'),
});

apiRouter.post('/school-years/:yearId/teachers', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = teacherSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu giáo viên không hợp lệ.' });

  const isBgh = Boolean(req.appUser && CAN_APPROVE.includes(req.appUser.role));
  const cleanDutyReductions = normalizeDutyReductions(parsed.data.dutyReductions);
  if (!isBgh && cleanDutyReductions.length > 0) {
    return res.status(403).json({
      error: 'Chỉ Ban giám hiệu hoặc Quản trị hệ thống mới có quyền quy định số tiết giảm cho nhiệm vụ kiêm nhiệm của trường.',
    });
  }

  try {
    const cleanConstraints = parsed.data.teacherConstraints ?? {
      blockedDays: [],
      blockedSessions: [],
      compactDays: false,
      maxTeachingDays: null,
      maxPeriodsPerDay: null,
    };
    const [created] = await db
      .insert(teachers)
      .values({
        ...parsed.data,
        dutyReductions: isBgh ? cleanDutyReductions : [],
        teacherConstraints: cleanConstraints,
        code: parsed.data.code.trim().toUpperCase(),
        schoolYearId: yearId,
      })
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'CREATE_TEACHER',
      entityType: 'teacher',
      entityId: created.id,
      summary: `Thêm giáo viên ${created.code} – ${created.fullName}`,
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({
        error: 'Mã giáo viên này đã tồn tại trong năm học. Mỗi người chỉ có một mã duy nhất kể cả khi kiêm nhiệm.',
      });
    }
    res.status(500).json({ error: 'Không thể thêm giáo viên.' });
  }
});

apiRouter.put('/school-years/:yearId/teachers/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = teacherSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu giáo viên không hợp lệ.' });

  try {
    const existingRows = await db
      .select()
      .from(teachers)
      .where(and(eq(teachers.id, id), eq(teachers.schoolYearId, yearId)))
      .limit(1);
    if (existingRows.length === 0) return res.status(404).json({ error: 'Không tìm thấy giáo viên.' });
    const existing = existingRows[0];

    const isBgh = Boolean(req.appUser && CAN_APPROVE.includes(req.appUser.role));
    const existingReductions = normalizeDutyReductions(existing.dutyReductions);
    const incomingReductions = normalizeDutyReductions(parsed.data.dutyReductions);
    const reductionsChanged =
      JSON.stringify(existingReductions) !== JSON.stringify(incomingReductions);

    if (!isBgh && reductionsChanged) {
      return res.status(403).json({
        error: 'Chỉ Ban giám hiệu hoặc Quản trị hệ thống mới có quyền thay đổi số tiết giảm cho nhiệm vụ kiêm nhiệm của trường.',
      });
    }

    const cleanConstraints = parsed.data.teacherConstraints ?? {
      blockedDays: [],
      blockedSessions: [],
      compactDays: false,
      maxTeachingDays: null,
      maxPeriodsPerDay: null,
    };
    const [updated] = await db
      .update(teachers)
      .set({
        ...parsed.data,
        dutyReductions: isBgh ? incomingReductions : existingReductions,
        teacherConstraints: cleanConstraints,
        code: parsed.data.code.trim().toUpperCase(),
      })
      .where(and(eq(teachers.id, id), eq(teachers.schoolYearId, yearId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy giáo viên.' });
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'UPDATE_TEACHER',
      entityType: 'teacher',
      entityId: id,
      summary: reductionsChanged
        ? `Cập nhật hồ sơ, định mức & giảm tiết BGH giáo viên ${updated.code} – ${updated.fullName}`
        : `Cập nhật hồ sơ & ràng buộc giáo viên ${updated.code} – ${updated.fullName}`,
    });
    res.json(updated);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({ error: 'Mã giáo viên bị trùng trong năm học.' });
    }
    res.status(500).json({ error: 'Không thể cập nhật giáo viên.' });
  }
});

apiRouter.delete('/school-years/:yearId/teachers/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  try {
    const [deleted] = await db
      .delete(teachers)
      .where(and(eq(teachers.id, id), eq(teachers.schoolYearId, yearId)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Không tìm thấy giáo viên.' });
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'DELETE_TEACHER',
      entityType: 'teacher',
      entityId: id,
      summary: `Xóa giáo viên ${deleted.code} – ${deleted.fullName}`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa giáo viên.' });
  }
});

const bulkDeleteTeachersSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
});

apiRouter.post('/school-years/:yearId/teachers/bulk-delete', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId) || yearId <= 0) {
    return res.status(400).json({ error: 'Năm học không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = bulkDeleteTeachersSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Danh sách giáo viên cần xóa không hợp lệ.' });
  }

  const uniqueIds = Array.from(new Set(parsed.data.ids));
  try {
    const deletedRows = await db
      .delete(teachers)
      .where(and(eq(teachers.schoolYearId, yearId), inArray(teachers.id, uniqueIds)))
      .returning({ id: teachers.id, code: teachers.code, fullName: teachers.fullName });

    if (deletedRows.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy giáo viên nào phù hợp để xóa.' });
    }

    const previewCodes = deletedRows
      .slice(0, 5)
      .map((t) => t.code)
      .join(', ');
    const moreSuffix = deletedRows.length > 5 ? ` và ${deletedRows.length - 5} giáo viên khác` : '';

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'BULK_DELETE_TEACHERS',
      entityType: 'teacher',
      summary: `Xóa hàng loạt ${deletedRows.length} giáo viên (${previewCodes}${moreSuffix})`,
      details: { deletedIds: deletedRows.map((t) => t.id), deletedCodes: deletedRows.map((t) => t.code) },
    });

    res.json({ deletedCount: deletedRows.length, deletedIds: deletedRows.map((t) => t.id) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa hàng loạt giáo viên.' });
  }
});

// =========================================================================
// 5. ROOMS CRUD
// =========================================================================
const roomSchema = z.object({
  code: z.string().min(1).max(24),
  name: z.string().min(2).max(120),
  roomType: z.enum(['homeroom', 'it', 'english', 'music', 'art', 'pe', 'multipurpose']),
  capacity: z.number().int().min(1).max(200).default(40),
  status: z.enum(['active', 'maintenance']).default('active'),
  notes: z.string().max(300).optional().default(''),
});

apiRouter.post('/school-years/:yearId/rooms', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = roomSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu phòng học không hợp lệ.' });
  try {
    const [created] = await db
      .insert(rooms)
      .values({ ...parsed.data, code: parsed.data.code.trim().toUpperCase(), schoolYearId: yearId })
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'CREATE_ROOM',
      entityType: 'room',
      entityId: created.id,
      summary: `Thêm phòng ${created.code} – ${created.name}`,
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({ error: 'Mã phòng đã tồn tại trong năm học.' });
    }
    res.status(500).json({ error: 'Không thể thêm phòng học.' });
  }
});

apiRouter.put('/school-years/:yearId/rooms/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = roomSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu phòng học không hợp lệ.' });
  try {
    const [updated] = await db
      .update(rooms)
      .set({ ...parsed.data, code: parsed.data.code.trim().toUpperCase() })
      .where(and(eq(rooms.id, id), eq(rooms.schoolYearId, yearId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy phòng học.' });
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'UPDATE_ROOM',
      entityType: 'room',
      entityId: id,
      summary: `Cập nhật phòng ${updated.code} – ${updated.name}`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật phòng học.' });
  }
});

apiRouter.delete('/school-years/:yearId/rooms/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!Number.isInteger(yearId) || yearId <= 0 || !Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Thông tin phòng học hoặc năm học không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  try {
    const [deleted] = await db
      .delete(rooms)
      .where(and(eq(rooms.id, id), eq(rooms.schoolYearId, yearId)))
      .returning();
    if (!deleted) return res.status(404).json({ error: 'Không tìm thấy phòng học.' });
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'DELETE_ROOM',
      entityType: 'room',
      entityId: id,
      summary: `Xóa phòng ${deleted.code} – ${deleted.name}`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa phòng học.' });
  }
});

// =========================================================================
// 6. CLASSES & HOMEROOM ASSIGNMENT (1 GVCN max 1 lớp, 1 lớp max 1 phòng chính)
// =========================================================================
const satelliteCampusRuleSchema = z.object({
  enabled: z.boolean().default(true),
  visitDay: z.number().int().refine((v) => v === 0 || (v >= 2 && v <= 6), {
    message: 'Ngày ra điểm chính phải là 0 (linh hoạt) hoặc từ Thứ 2 đến Thứ 6.',
  }).default(3),
  visitSession: z.enum(['morning', 'afternoon']).default('morning'),
  weekParity: z.enum(['all', 'even', 'odd']).default('even'),
  primarySubjectCode: z.string().min(1).max(20).default('TIN'),
  allowDoubleConsecutive: z.boolean().default(true),
  consecutivePeriods: z.number().int().min(1).max(3).default(2),
  companionSubjectCodes: z.array(z.string().min(1).max(20)).max(10).default([]),
  allowFridayAfternoonFallback: z.boolean().default(true),
});

const classSchema = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(2).max(80),
  grade: z.number().int().min(1).max(5),
  studentCount: z.number().int().min(1).max(60).default(35),
  homeroomTeacherId: z.number().int().positive().nullable().optional(),
  homeroomRoomId: z.number().int().positive().nullable().optional(),
  campusType: z.enum(['main', 'satellite']).default('main'),
  campusName: z.string().min(1).max(80).default('Điểm chính'),
  satelliteRule: satelliteCampusRuleSchema.nullable().optional(),
  notes: z.string().max(300).optional().default(''),
});

async function checkHomeroomConflicts(
  yearId: number,
  homeroomTeacherId: number | null | undefined,
  homeroomRoomId: number | null | undefined,
  excludeClassId?: number
): Promise<string | null> {
  const allCls = await db.select().from(classes).where(eq(classes.schoolYearId, yearId));
  if (homeroomTeacherId) {
    const dupT = allCls.find(
      (c) => c.homeroomTeacherId === homeroomTeacherId && c.id !== excludeClassId
    );
    if (dupT) {
      return `Giáo viên này đã chủ nhiệm lớp ${dupT.name}. Mỗi giáo viên chỉ được chủ nhiệm tối đa 1 lớp/năm học.`;
    }
  }
  if (homeroomRoomId) {
    const dupR = allCls.find(
      (c) => c.homeroomRoomId === homeroomRoomId && c.id !== excludeClassId
    );
    if (dupR) {
      return `Phòng học này đã được gán làm phòng chính của lớp ${dupR.name}.`;
    }
  }
  return null;
}

apiRouter.post('/school-years/:yearId/classes', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = classSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu lớp học không hợp lệ.' });

  const conflict = await checkHomeroomConflicts(
    yearId,
    parsed.data.homeroomTeacherId,
    parsed.data.homeroomRoomId
  );
  if (conflict) return res.status(409).json({ error: conflict });

  try {
    const cleanCampusType = parsed.data.campusType === 'satellite' ? 'satellite' : 'main';
    const cleanCampusName =
      parsed.data.campusName.trim() || (cleanCampusType === 'satellite' ? 'Điểm lẻ' : 'Điểm chính');
    const cleanSatelliteRule =
      cleanCampusType === 'satellite' && parsed.data.satelliteRule
        ? {
            ...parsed.data.satelliteRule,
            primarySubjectCode: parsed.data.satelliteRule.primarySubjectCode.trim().toUpperCase(),
            companionSubjectCodes: Array.from(
              new Set(
                parsed.data.satelliteRule.companionSubjectCodes
                  .map((c) => c.trim().toUpperCase())
                  .filter(Boolean)
              )
            ),
          }
        : null;

    const [created] = await db
      .insert(classes)
      .values({
        ...parsed.data,
        code: parsed.data.code.trim().toUpperCase(),
        homeroomTeacherId: parsed.data.homeroomTeacherId ?? null,
        homeroomRoomId: parsed.data.homeroomRoomId ?? null,
        campusType: cleanCampusType,
        campusName: cleanCampusName,
        satelliteRule: cleanSatelliteRule,
        schoolYearId: yearId,
      })
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'CREATE_CLASS',
      entityType: 'class',
      entityId: created.id,
      summary: `Thêm lớp ${created.name} (Khối ${created.grade}, ${created.campusName})`,
    });
    res.status(201).json(created);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({ error: 'Mã lớp đã tồn tại trong năm học.' });
    }
    res.status(500).json({ error: 'Không thể thêm lớp học.' });
  }
});

apiRouter.put('/school-years/:yearId/classes/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = classSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu lớp học không hợp lệ.' });

  const conflict = await checkHomeroomConflicts(
    yearId,
    parsed.data.homeroomTeacherId,
    parsed.data.homeroomRoomId,
    id
  );
  if (conflict) return res.status(409).json({ error: conflict });

  try {
    const cleanCampusType = parsed.data.campusType === 'satellite' ? 'satellite' : 'main';
    const cleanCampusName =
      parsed.data.campusName.trim() || (cleanCampusType === 'satellite' ? 'Điểm lẻ' : 'Điểm chính');
    const cleanSatelliteRule =
      cleanCampusType === 'satellite' && parsed.data.satelliteRule
        ? {
            ...parsed.data.satelliteRule,
            primarySubjectCode: parsed.data.satelliteRule.primarySubjectCode.trim().toUpperCase(),
            companionSubjectCodes: Array.from(
              new Set(
                parsed.data.satelliteRule.companionSubjectCodes
                  .map((c) => c.trim().toUpperCase())
                  .filter(Boolean)
              )
            ),
          }
        : null;

    const [updated] = await db
      .update(classes)
      .set({
        ...parsed.data,
        code: parsed.data.code.trim().toUpperCase(),
        homeroomTeacherId: parsed.data.homeroomTeacherId ?? null,
        homeroomRoomId: parsed.data.homeroomRoomId ?? null,
        campusType: cleanCampusType,
        campusName: cleanCampusName,
        satelliteRule: cleanSatelliteRule,
      })
      .where(and(eq(classes.id, id), eq(classes.schoolYearId, yearId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy lớp học.' });
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'UPDATE_CLASS',
      entityType: 'class',
      entityId: id,
      summary: `Cập nhật lớp ${updated.name} (${updated.campusName})`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật lớp học.' });
  }
});

apiRouter.delete('/school-years/:yearId/classes/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  try {
    const [deleted] = await db
      .delete(classes)
      .where(and(eq(classes.id, id), eq(classes.schoolYearId, yearId)))
      .returning({ id: classes.id, code: classes.code, name: classes.name });
    if (!deleted) return res.status(404).json({ error: 'Không tìm thấy lớp học.' });
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'DELETE_CLASS',
      entityType: 'class',
      entityId: deleted.id,
      summary: `Xóa lớp ${deleted.name} (${deleted.code})`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa lớp học.' });
  }
});

const bulkDeleteClassesSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(500),
});

apiRouter.post('/school-years/:yearId/classes/bulk-delete', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId) || yearId <= 0) {
    return res.status(400).json({ error: 'Năm học không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = bulkDeleteClassesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Danh sách lớp học cần xóa không hợp lệ.' });
  }

  const uniqueIds = Array.from(new Set(parsed.data.ids));
  try {
    const deletedRows = await db
      .delete(classes)
      .where(and(eq(classes.schoolYearId, yearId), inArray(classes.id, uniqueIds)))
      .returning({ id: classes.id, code: classes.code, name: classes.name });

    if (deletedRows.length === 0) {
      return res.status(404).json({ error: 'Không tìm thấy lớp học nào phù hợp để xóa.' });
    }

    const previewCodes = deletedRows
      .slice(0, 6)
      .map((c) => c.code)
      .join(', ');
    const moreSuffix = deletedRows.length > 6 ? ` và ${deletedRows.length - 6} lớp khác` : '';

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'BULK_DELETE_CLASSES',
      entityType: 'class',
      summary: `Xóa đồng loạt ${deletedRows.length} lớp học (${previewCodes}${moreSuffix})`,
      details: { deletedIds: deletedRows.map((c) => c.id), deletedCodes: deletedRows.map((c) => c.code) },
    });

    res.json({ deletedCount: deletedRows.length, deletedIds: deletedRows.map((c) => c.id) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa đồng loạt lớp học.' });
  }
});

// =========================================================================
// 7. SUBJECTS & GRADE REQUIREMENTS
// =========================================================================
const subjectSchema = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(2).max(120),
  subjectType: z.enum(['core', 'specialist', 'activity']),
  applicableGrades: z.array(z.number().int().min(1).max(5)).default([1, 2, 3, 4, 5]),
  allowedSession: z.enum(['morning', 'afternoon', 'both']).default('both'),
  preferredSession: z.enum(['morning', 'afternoon', 'none']).default('none'),
  maxPerDay: z.number().int().min(1).max(4).default(2),
  allowConsecutive: z.boolean().default(true),
  maxConsecutive: z.number().int().min(1).max(3).default(2),
  requiredRoomType: z.enum(['homeroom', 'it', 'english', 'music', 'art', 'pe', 'multipurpose']).default('homeroom'),
  allowHomeroomFallback: z.boolean().default(true),
  avoidLastPeriod: z.boolean().default(false),
  colorHex: z.string().max(16).default('#E2E8F0'),
});

apiRouter.post('/school-years/:yearId/subjects', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = subjectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu môn học không hợp lệ.' });
  try {
    const [created] = await db
      .insert(subjects)
      .values({ ...parsed.data, code: parsed.data.code.trim().toUpperCase(), schoolYearId: yearId })
      .returning();
    res.status(201).json(created);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({ error: 'Mã môn học đã tồn tại.' });
    }
    res.status(500).json({ error: 'Không thể tạo môn học.' });
  }
});

apiRouter.put('/school-years/:yearId/subjects/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = subjectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu môn học không hợp lệ.' });
  try {
    const [updated] = await db
      .update(subjects)
      .set({ ...parsed.data, code: parsed.data.code.trim().toUpperCase() })
      .where(and(eq(subjects.id, id), eq(subjects.schoolYearId, yearId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy môn học.' });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật môn học.' });
  }
});

apiRouter.delete('/school-years/:yearId/subjects/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  try {
    await db.delete(subjects).where(and(eq(subjects.id, id), eq(subjects.schoolYearId, yearId)));
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa môn học.' });
  }
});

const reqUpsertSchema = z.object({
  grade: z.number().int().min(1).max(5),
  subjectId: z.number().int().positive(),
  periodsPerWeek: z.number().int().min(0).max(15),
});

apiRouter.put('/school-years/:yearId/requirements', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = reqUpsertSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Định mức tiết không hợp lệ.' });
  try {
    const { grade, subjectId, periodsPerWeek } = parsed.data;
    const [saved] = await db
      .insert(subjectRequirements)
      .values({ schoolYearId: yearId, grade, subjectId, periodsPerWeek })
      .onConflictDoUpdate({
        target: [subjectRequirements.schoolYearId, subjectRequirements.grade, subjectRequirements.subjectId],
        set: { periodsPerWeek },
      })
      .returning();
    res.json(saved);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể lưu định mức môn học.' });
  }
});

// =========================================================================
// 8. TEACHING ASSIGNMENTS (PHÂN CÔNG CHUYÊN MÔN)
// =========================================================================
const assignmentSchema = z.object({
  teacherId: z.number().int().positive(),
  subjectId: z.number().int().positive(),
  classId: z.number().int().positive(),
  periodsPerWeek: z.number().int().min(1).max(20),
  assignmentType: z.enum(['homeroom', 'specialist', 'concurrent', 'team_leader', 'vice_principal']).default('homeroom'),
  notes: z.string().max(300).optional().default(''),
});

apiRouter.post('/school-years/:yearId/assignments', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = assignmentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu phân công không hợp lệ.' });
  try {
    const [saved] = await db
      .insert(teachingAssignments)
      .values({ ...parsed.data, schoolYearId: yearId })
      .onConflictDoUpdate({
        target: [
          teachingAssignments.schoolYearId,
          teachingAssignments.classId,
          teachingAssignments.subjectId,
          teachingAssignments.teacherId,
        ],
        set: {
          periodsPerWeek: parsed.data.periodsPerWeek,
          assignmentType: parsed.data.assignmentType,
          notes: parsed.data.notes,
        },
      })
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'SAVE_ASSIGNMENT',
      entityType: 'teaching_assignment',
      entityId: saved.id,
      summary: `Lưu phân công chuyên môn (GV #${saved.teacherId}, Lớp #${saved.classId}, Môn #${saved.subjectId}: ${saved.periodsPerWeek} tiết)`,
    });
    res.status(201).json(saved);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể lưu phân công chuyên môn.' });
  }
});

const bulkAssignmentSchema = z.object({
  teacherId: z.number().int().positive(),
  subjectId: z.number().int().positive(),
  periodsPerWeek: z.number().int().min(1).max(20).default(1),
  assignmentType: z
    .enum(['homeroom', 'specialist', 'concurrent', 'team_leader', 'vice_principal'])
    .default('specialist'),
  classIds: z.array(z.number().int().positive()).min(1).max(200),
  notes: z.string().max(300).optional().default(''),
});

apiRouter.post(
  '/school-years/:yearId/assignments/bulk',
  requireRoles(...CAN_MANAGE_DATA),
  async (req: AuthRequest, res) => {
    const yearId = Number(req.params.yearId);
    if (!Number.isInteger(yearId) || yearId <= 0) {
      return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
    }
    if (!(await assertYearWritable(yearId, res))) return;
    const parsed = bulkAssignmentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Dữ liệu phân công hàng loạt không hợp lệ. Vui lòng chọn giáo viên, môn học và ít nhất 1 lớp.',
      });
    }

    const uniqueClassIds = Array.from(new Set(parsed.data.classIds));

    try {
      const [[teacherRow], [subjectRow], classRows] = await Promise.all([
        db
          .select({ id: teachers.id, code: teachers.code, fullName: teachers.fullName })
          .from(teachers)
          .where(and(eq(teachers.id, parsed.data.teacherId), eq(teachers.schoolYearId, yearId))),
        db
          .select({ id: subjects.id, code: subjects.code, name: subjects.name })
          .from(subjects)
          .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.schoolYearId, yearId))),
        db
          .select({ id: classes.id, code: classes.code })
          .from(classes)
          .where(and(eq(classes.schoolYearId, yearId), inArray(classes.id, uniqueClassIds))),
      ]);

      if (!teacherRow || !subjectRow) {
        return res.status(400).json({
          error: 'Giáo viên hoặc môn học không thuộc năm học hiện tại.',
        });
      }
      if (classRows.length !== uniqueClassIds.length) {
        return res.status(400).json({
          error: 'Một hoặc nhiều lớp học được chọn không tồn tại trong năm học hiện tại.',
        });
      }

      const savedRows = [];
      for (const classId of uniqueClassIds) {
        const [saved] = await db
          .insert(teachingAssignments)
          .values({
            schoolYearId: yearId,
            teacherId: parsed.data.teacherId,
            subjectId: parsed.data.subjectId,
            classId,
            periodsPerWeek: parsed.data.periodsPerWeek,
            assignmentType: parsed.data.assignmentType,
            notes: parsed.data.notes,
          })
          .onConflictDoUpdate({
            target: [
              teachingAssignments.schoolYearId,
              teachingAssignments.classId,
              teachingAssignments.subjectId,
              teachingAssignments.teacherId,
            ],
            set: {
              periodsPerWeek: parsed.data.periodsPerWeek,
              assignmentType: parsed.data.assignmentType,
              notes: parsed.data.notes,
            },
          })
          .returning();
        savedRows.push(saved);
      }

      await writeAudit(req, {
        schoolYearId: yearId,
        action: 'BULK_SAVE_ASSIGNMENTS',
        entityType: 'teaching_assignment',
        summary: `Phân công ${teacherRow.code} (${teacherRow.fullName}) dạy ${subjectRow.name} (${parsed.data.periodsPerWeek} tiết/tuần) cho ${savedRows.length} lớp (${classRows.map((c) => c.code).join(', ')})`,
      });

      res.status(201).json({ count: savedRows.length, assignments: savedRows });
    } catch (error) {
      console.error('Bulk save assignments error:', error);
      res.status(500).json({ error: 'Không thể lưu phân công chuyên môn cho các lớp đã chọn.' });
    }
  }
);

apiRouter.put('/school-years/:yearId/assignments/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!Number.isInteger(yearId) || yearId <= 0 || !Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Thông tin phân công hoặc năm học không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = assignmentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu phân công không hợp lệ.' });

  try {
    const [[teacherRow], [subjectRow], [classRow]] = await Promise.all([
      db
        .select({ id: teachers.id, code: teachers.code })
        .from(teachers)
        .where(and(eq(teachers.id, parsed.data.teacherId), eq(teachers.schoolYearId, yearId))),
      db
        .select({ id: subjects.id, code: subjects.code })
        .from(subjects)
        .where(and(eq(subjects.id, parsed.data.subjectId), eq(subjects.schoolYearId, yearId))),
      db
        .select({ id: classes.id, code: classes.code })
        .from(classes)
        .where(and(eq(classes.id, parsed.data.classId), eq(classes.schoolYearId, yearId))),
    ]);

    if (!teacherRow || !subjectRow || !classRow) {
      return res.status(400).json({
        error: 'Giáo viên, môn học hoặc lớp học không thuộc năm học hiện tại.',
      });
    }

    const [updated] = await db
      .update(teachingAssignments)
      .set({
        teacherId: parsed.data.teacherId,
        subjectId: parsed.data.subjectId,
        classId: parsed.data.classId,
        periodsPerWeek: parsed.data.periodsPerWeek,
        assignmentType: parsed.data.assignmentType,
        notes: parsed.data.notes,
      })
      .where(and(eq(teachingAssignments.id, id), eq(teachingAssignments.schoolYearId, yearId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Không tìm thấy bản ghi phân công chuyên môn.' });

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'UPDATE_ASSIGNMENT',
      entityType: 'teaching_assignment',
      entityId: updated.id,
      summary: `Cập nhật phân công (${teacherRow.code} – Lớp ${classRow.code} – ${subjectRow.code}: ${updated.periodsPerWeek} tiết)`,
    });
    res.json(updated);
  } catch (error: unknown) {
    if ((error as { code?: string })?.code === '23505') {
      return res.status(409).json({
        error: 'Phân công cho tổ hợp Giáo viên – Lớp – Môn học này đã tồn tại trong năm học.',
      });
    }
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật phân công chuyên môn.' });
  }
});

apiRouter.delete('/school-years/:yearId/assignments/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  try {
    await db
      .delete(teachingAssignments)
      .where(and(eq(teachingAssignments.id, id), eq(teachingAssignments.schoolYearId, yearId)));
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'DELETE_ASSIGNMENT',
      entityType: 'teaching_assignment',
      entityId: id,
      summary: `Xóa phân công chuyên môn #${id}`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa phân công.' });
  }
});

// =========================================================================
// 8b. OTHER DUTIES (PHÂN CÔNG NHIỆM VỤ KHÁC BÙ TIẾT THIẾU)
// =========================================================================
const otherDutyCreateSchema = z.object({
  teacherId: z.number().int().positive(),
  dutyName: z.string().trim().min(2).max(180),
  equivalentPeriods: z.number().int().min(1).max(24).default(1),
  notes: z.string().trim().max(500).optional().default(''),
});

const otherDutyUpdateSchema = z.object({
  teacherId: z.number().int().positive().optional(),
  dutyName: z.string().trim().min(2).max(180),
  equivalentPeriods: z.number().int().min(1).max(24),
  notes: z.string().trim().max(500).optional().default(''),
});

apiRouter.post(
  '/school-years/:yearId/other-duties',
  requireRoles(...CAN_MANAGE_DATA),
  async (req: AuthRequest, res) => {
    const yearId = Number(req.params.yearId);
    if (!Number.isInteger(yearId) || yearId <= 0) {
      return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
    }
    if (!(await assertYearWritable(yearId, res))) return;
    const parsed = otherDutyCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Thông tin phân công nhiệm vụ khác không hợp lệ. Vui lòng nhập tên nhiệm vụ và số tiết quy đổi (1–24).',
      });
    }

    try {
      const [teacherRow] = await db
        .select({ id: teachers.id, code: teachers.code, fullName: teachers.fullName })
        .from(teachers)
        .where(and(eq(teachers.id, parsed.data.teacherId), eq(teachers.schoolYearId, yearId)))
        .limit(1);

      if (!teacherRow) {
        return res.status(400).json({ error: 'Giáo viên không thuộc năm học hiện tại.' });
      }

      const [saved] = await db
        .insert(teacherOtherDuties)
        .values({
          schoolYearId: yearId,
          teacherId: parsed.data.teacherId,
          dutyName: parsed.data.dutyName,
          equivalentPeriods: parsed.data.equivalentPeriods,
          notes: parsed.data.notes,
        })
        .returning();

      await writeAudit(req, {
        schoolYearId: yearId,
        action: 'CREATE_OTHER_DUTY',
        entityType: 'teacher_other_duty',
        entityId: saved.id,
        summary: `Phân công nhiệm vụ khác cho ${teacherRow.code} (${teacherRow.fullName}): ${saved.dutyName} (+${saved.equivalentPeriods} tiết/tuần)`,
      });

      res.status(201).json(saved);
    } catch (error) {
      console.error('Create other duty error:', error);
      res.status(500).json({ error: 'Không thể lưu phân công nhiệm vụ khác.' });
    }
  }
);

apiRouter.put(
  '/school-years/:yearId/other-duties/:id',
  requireRoles(...CAN_MANAGE_DATA),
  async (req: AuthRequest, res) => {
    const yearId = Number(req.params.yearId);
    const id = Number(req.params.id);
    if (!Number.isInteger(yearId) || yearId <= 0 || !Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Thông tin nhiệm vụ hoặc năm học không hợp lệ.' });
    }
    if (!(await assertYearWritable(yearId, res))) return;
    const parsed = otherDutyUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dữ liệu cập nhật nhiệm vụ khác không hợp lệ.' });
    }

    try {
      let targetTeacherId = parsed.data.teacherId;
      if (targetTeacherId !== undefined) {
        const [tRow] = await db
          .select({ id: teachers.id })
          .from(teachers)
          .where(and(eq(teachers.id, targetTeacherId), eq(teachers.schoolYearId, yearId)))
          .limit(1);
        if (!tRow) {
          return res.status(400).json({ error: 'Giáo viên không thuộc năm học hiện tại.' });
        }
      }

      const [updated] = await db
        .update(teacherOtherDuties)
        .set({
          ...(targetTeacherId !== undefined ? { teacherId: targetTeacherId } : {}),
          dutyName: parsed.data.dutyName,
          equivalentPeriods: parsed.data.equivalentPeriods,
          notes: parsed.data.notes,
        })
        .where(and(eq(teacherOtherDuties.id, id), eq(teacherOtherDuties.schoolYearId, yearId)))
        .returning();

      if (!updated) {
        return res.status(404).json({ error: 'Không tìm thấy bản ghi phân công nhiệm vụ khác.' });
      }

      await writeAudit(req, {
        schoolYearId: yearId,
        action: 'UPDATE_OTHER_DUTY',
        entityType: 'teacher_other_duty',
        entityId: updated.id,
        summary: `Cập nhật nhiệm vụ khác #${updated.id}: ${updated.dutyName} (+${updated.equivalentPeriods} tiết/tuần)`,
      });

      res.json(updated);
    } catch (error) {
      console.error('Update other duty error:', error);
      res.status(500).json({ error: 'Không thể cập nhật phân công nhiệm vụ khác.' });
    }
  }
);

apiRouter.delete(
  '/school-years/:yearId/other-duties/:id',
  requireRoles(...CAN_MANAGE_DATA),
  async (req: AuthRequest, res) => {
    const yearId = Number(req.params.yearId);
    const id = Number(req.params.id);
    if (!Number.isInteger(yearId) || yearId <= 0 || !Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Mã nhiệm vụ hoặc năm học không hợp lệ.' });
    }
    if (!(await assertYearWritable(yearId, res))) return;
    try {
      const [deleted] = await db
        .delete(teacherOtherDuties)
        .where(and(eq(teacherOtherDuties.id, id), eq(teacherOtherDuties.schoolYearId, yearId)))
        .returning();
      if (!deleted) {
        return res.status(404).json({ error: 'Không tìm thấy bản ghi nhiệm vụ khác.' });
      }
      await writeAudit(req, {
        schoolYearId: yearId,
        action: 'DELETE_OTHER_DUTY',
        entityType: 'teacher_other_duty',
        entityId: id,
        summary: `Xóa nhiệm vụ khác "${deleted.dutyName}" (#${id})`,
      });
      res.json({ deleted: true });
    } catch (error) {
      console.error('Delete other duty error:', error);
      res.status(500).json({ error: 'Không thể xóa phân công nhiệm vụ khác.' });
    }
  }
);

// =========================================================================
// 9. TIME SLOTS & CONSTRAINTS & LOCKED SLOTS
// =========================================================================
apiRouter.put('/school-years/:yearId/time-slots/session-toggle', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId) || yearId <= 0) {
    return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  const schema = z.object({
    dayOfWeek: z.number().int().min(2).max(6),
    session: z.enum(['morning', 'afternoon']),
    isActive: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu buổi học không hợp lệ.' });
  try {
    const updated = await db
      .update(timeSlots)
      .set({ isActive: parsed.data.isActive })
      .where(
        and(
          eq(timeSlots.schoolYearId, yearId),
          eq(timeSlots.dayOfWeek, parsed.data.dayOfWeek),
          eq(timeSlots.session, parsed.data.session)
        )
      )
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'TOGGLE_SESSION',
      entityType: 'time_slot',
      summary: `${parsed.data.isActive ? 'Bật' : 'Tắt'} buổi ${parsed.data.session === 'morning' ? 'Sáng' : 'Chiều'} Thứ ${parsed.data.dayOfWeek}`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể thay đổi trạng thái buổi học.' });
  }
});

apiRouter.put(
  '/school-years/:yearId/time-slots/schedule',
  requireRoles('admin'),
  async (req: AuthRequest, res) => {
    const yearId = Number(req.params.yearId);
    if (!Number.isInteger(yearId) || yearId <= 0) {
      return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
    }
    if (!(await assertYearWritable(yearId, res))) return;

    const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
    const scheduleSchema = z.object({
      items: z
        .array(
          z.object({
            session: z.enum(['morning', 'afternoon']),
            periodNumber: z.number().int().min(1).max(4),
            startTime: z.string().regex(hhmmRegex, 'Giờ bắt đầu phải theo định dạng HH:MM (VD: 07:00).'),
            endTime: z.string().regex(hhmmRegex, 'Giờ kết thúc phải theo định dạng HH:MM (VD: 07:35).'),
          })
        )
        .min(1)
        .max(7),
    });

    const parsed = scheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Dữ liệu khung giờ tiết học không hợp lệ.',
      });
    }

    const toMinutes = (hhmm: string) => {
      const [h, m] = hhmm.split(':').map(Number);
      return h * 60 + m;
    };

    for (const item of parsed.data.items) {
      if (item.session === 'afternoon' && item.periodNumber > 3) {
        return res.status(400).json({ error: 'Buổi chiều chỉ có tối đa 3 tiết (Tiết 1–3).' });
      }
      if (toMinutes(item.startTime) >= toMinutes(item.endTime)) {
        return res.status(400).json({
          error: `${item.session === 'morning' ? 'Sáng' : 'Chiều'} Tiết ${item.periodNumber}: giờ kết thúc (${item.endTime}) phải sau giờ bắt đầu (${item.startTime}).`,
        });
      }
    }

    for (const sess of ['morning', 'afternoon'] as const) {
      const sessItems = parsed.data.items
        .filter((i) => i.session === sess)
        .sort((a, b) => a.periodNumber - b.periodNumber);
      for (let idx = 1; idx < sessItems.length; idx++) {
        const prev = sessItems[idx - 1];
        const curr = sessItems[idx];
        if (toMinutes(curr.startTime) < toMinutes(prev.endTime)) {
          return res.status(400).json({
            error: `${sess === 'morning' ? 'Buổi sáng' : 'Buổi chiều'} Tiết ${curr.periodNumber} (${curr.startTime}) không được bắt đầu trước khi Tiết ${prev.periodNumber} kết thúc (${prev.endTime}).`,
          });
        }
      }
    }

    try {
      for (const item of parsed.data.items) {
        await db
          .update(timeSlots)
          .set({
            startTime: item.startTime,
            endTime: item.endTime,
          })
          .where(
            and(
              eq(timeSlots.schoolYearId, yearId),
              eq(timeSlots.session, item.session),
              eq(timeSlots.periodNumber, item.periodNumber)
            )
          );
      }

      const summaryText = parsed.data.items
        .map((i) => `${i.session === 'morning' ? 'S' : 'C'} T${i.periodNumber}: ${i.startTime}-${i.endTime}`)
        .join(', ');

      await writeAudit(req, {
        schoolYearId: yearId,
        action: 'UPDATE_PERIOD_SCHEDULE',
        entityType: 'time_slot',
        summary: `Quản trị viên cập nhật giờ học các tiết (${summaryText})`,
      });

      const updatedRows = await db
        .select()
        .from(timeSlots)
        .where(eq(timeSlots.schoolYearId, yearId));
      res.json({ updatedCount: parsed.data.items.length, timeSlots: updatedRows });
    } catch (error) {
      console.error('Update period schedule error:', error);
      res.status(500).json({ error: 'Không thể cập nhật giờ bắt đầu/kết thúc tiết học.' });
    }
  }
);

apiRouter.put('/school-years/:yearId/time-slots/:slotId', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const slotId = Number(req.params.slotId);
  if (!Number.isInteger(yearId) || yearId <= 0 || !Number.isInteger(slotId) || slotId <= 0) {
    return res.status(400).json({ error: 'Mã năm học hoặc khung giờ không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
  const schema = z.object({
    isActive: z.boolean().optional(),
    startTime: z.string().regex(hhmmRegex, 'Giờ bắt đầu phải theo định dạng HH:MM.').optional(),
    endTime: z.string().regex(hhmmRegex, 'Giờ kết thúc phải theo định dạng HH:MM.').optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dữ liệu khung giờ không hợp lệ.' });
  }
  if (
    (parsed.data.startTime !== undefined || parsed.data.endTime !== undefined) &&
    req.appUser?.role !== 'admin'
  ) {
    return res.status(403).json({ error: 'Chỉ Quản trị hệ thống mới được phép thay đổi giờ bắt đầu/kết thúc tiết học.' });
  }
  try {
    const [updated] = await db
      .update(timeSlots)
      .set(parsed.data)
      .where(and(eq(timeSlots.id, slotId), eq(timeSlots.schoolYearId, yearId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy khung giờ.' });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật khung giờ.' });
  }
});

apiRouter.put('/school-years/:yearId/constraints/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!Number.isInteger(yearId) || yearId <= 0 || !Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Mã năm học hoặc ràng buộc không hợp lệ.' });
  }
  if (!(await assertYearWritable(yearId, res))) return;
  const schema = z.object({
    weight: z.number().int().min(0).max(100).optional(),
    isEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu ràng buộc không hợp lệ.' });
  try {
    const existing = await db
      .select()
      .from(constraintsConfig)
      .where(and(eq(constraintsConfig.id, id), eq(constraintsConfig.schoolYearId, yearId)))
      .limit(1);
    if (!existing[0]) return res.status(404).json({ error: 'Không tìm thấy ràng buộc.' });
    if (existing[0].constraintType === 'hard' && parsed.data.isEnabled === false) {
      return res.status(400).json({ error: 'Không được phép tắt ràng buộc cứng bắt buộc (HC01–HC19).' });
    }
    const [updated] = await db
      .update(constraintsConfig)
      .set(parsed.data)
      .where(eq(constraintsConfig.id, id))
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'UPDATE_CONSTRAINT',
      entityType: 'constraint',
      entityId: id,
      summary: `Điều chỉnh ràng buộc ${updated.code}: trọng số ${updated.weight}, trạng thái ${updated.isEnabled ? 'Bật' : 'Tắt'}`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật ràng buộc.' });
  }
});

const lockedSlotSchema = z.object({
  classId: z.number().int().positive(),
  subjectId: z.number().int().positive(),
  teacherId: z.number().int().positive(),
  roomId: z.number().int().positive().nullable().optional(),
  timeSlotId: z.number().int().positive(),
  lockLevel: z.enum(['hard', 'soft']).default('hard'),
  reason: z.string().min(2).max(300),
});

apiRouter.post('/school-years/:yearId/locked-slots', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = lockedSlotSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Thông tin tiết khóa không hợp lệ (cần nhập lý do khóa).' });
  try {
    const [created] = await db
      .insert(lockedSlots)
      .values({
        ...parsed.data,
        roomId: parsed.data.roomId ?? null,
        schoolYearId: yearId,
        lockedByEmail: req.appUser?.email || '',
      })
      .returning();
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'LOCK_SLOT',
      entityType: 'locked_slot',
      entityId: created.id,
      summary: `Khóa ${created.lockLevel === 'hard' ? 'cứng' : 'mềm'} tiết học: ${created.reason}`,
    });
    res.status(201).json(created);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể tạo tiết khóa.' });
  }
});

apiRouter.delete('/school-years/:yearId/locked-slots/:id', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  const id = Number(req.params.id);
  if (!(await assertYearWritable(yearId, res))) return;
  try {
    await db
      .delete(lockedSlots)
      .where(and(eq(lockedSlots.id, id), eq(lockedSlots.schoolYearId, yearId)));
    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'UNLOCK_SLOT',
      entityType: 'locked_slot',
      entityId: id,
      summary: `Gỡ bỏ tiết khóa #${id}`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể gỡ tiết khóa.' });
  }
});

// =========================================================================
// 10. VALIDATION & WHOLE-SCHOOL AUTOMATIC SOLVER
// =========================================================================
apiRouter.get('/school-years/:yearId/validate', async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  try {
    const input = await loadSolverInput(yearId);
    const report = validateSchoolYearData(input);
    res.json(report);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể kiểm tra dữ liệu.' });
  }
});

const solveBodySchema = z.object({
  planName: z.string().min(2).max(120).optional(),
  numVariants: z.number().int().min(1).max(3).default(2),
});

apiRouter.post('/school-years/:yearId/solve', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = solveBodySchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Tham số chạy xếp TKB không hợp lệ.' });

  try {
    const input = await loadSolverInput(yearId);
    const existingRuns = await db
      .select()
      .from(timetableRuns)
      .where(eq(timetableRuns.schoolYearId, yearId));
    let nextVersion = existingRuns.length + 1;

    const strategies: { key: SolverStrategy; label: string; seed: number }[] = [
      { key: 'balanced', label: 'Cân bằng toàn diện', seed: 101 + nextVersion * 17 },
      { key: 'morning_core', label: 'Ưu tiên tối đa Toán & Tiếng Việt sáng', seed: 307 + nextVersion * 29 },
      { key: 'min_gaps', label: 'Tối thiểu tiết trống giáo viên', seed: 613 + nextVersion * 43 },
    ];

    const selected = strategies.slice(0, parsed.data.numVariants);
    const createdRuns = [];

    for (const st of selected) {
      const result = solveSchoolTimetable(input, st.key, st.seed);
      const runName = parsed.data.planName
        ? selected.length > 1
          ? `${parsed.data.planName} – ${st.label}`
          : parsed.data.planName
        : `Phương án v${nextVersion} – ${st.label}`;

      const [savedRun] = await db
        .insert(timetableRuns)
        .values({
          schoolYearId: yearId,
          name: runName,
          versionNumber: nextVersion,
          status: result.evaluation.status,
          approvalStatus: 'draft',
          score: result.evaluation.score,
          totalGaps: result.evaluation.totalGaps,
          morningCoreViolations: result.evaluation.morningCoreViolations,
          diagnostics: result.evaluation.diagnostics,
          configSnapshot: {
            strategy: st.key,
            seed: st.seed,
            activeSlots: input.timeSlots.filter((s) => s.isActive).length,
            totalAssignments: input.assignments.length,
          },
          createdByEmail: req.appUser?.email || '',
        })
        .returning();

      if (result.entries.length > 0) {
        await db.insert(timetableEntries).values(
          result.entries.map((e) => ({
            runId: savedRun.id,
            schoolYearId: yearId,
            classId: e.classId,
            subjectId: e.subjectId,
            teacherId: e.teacherId,
            roomId: e.roomId,
            timeSlotId: e.timeSlotId,
            isLocked: e.isLocked,
            lockLevel: e.lockLevel,
          }))
        );
      }

      createdRuns.push(savedRun);
      nextVersion++;

      // If infeasible due to input contradiction, stop after saving diagnostic run
      if (result.evaluation.status === 'infeasible') break;
    }

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'RUN_SOLVER',
      entityType: 'timetable_run',
      entityId: createdRuns[0]?.id,
      summary: `Chạy thuật toán xếp TKB toàn trường (${createdRuns.length} phương án, trạng thái: ${createdRuns[0]?.status})`,
      details: { runIds: createdRuns.map((r) => r.id) },
    });

    res.status(201).json({ runs: createdRuns });
  } catch (error) {
    console.error('Solver execution error:', error);
    res.status(500).json({ error: 'Có lỗi xảy ra khi chạy thuật toán xếp thời khóa biểu.' });
  }
});

// =========================================================================
// 11. TIMETABLE RUN VIEW, MANUAL SWAP/MOVE, LOCK, APPROVAL
// =========================================================================
apiRouter.get('/runs/:runId', async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  if (!Number.isInteger(runId)) return res.status(400).json({ error: 'Mã phương án không hợp lệ.' });
  try {
    const runRows = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (runRows.length === 0) return res.status(404).json({ error: 'Không tìm thấy phương án TKB.' });
    const entries = await db.select().from(timetableEntries).where(eq(timetableEntries.runId, runId));
    res.json({ run: runRows[0], entries });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể tải chi tiết phương án TKB.' });
  }
});

apiRouter.post('/runs/:runId/check-move', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  const schema = z.object({
    entryId: z.number().int().positive(),
    targetTimeSlotId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Tham số kiểm tra không hợp lệ.' });
  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án.' });
    const [input, entries] = await Promise.all([
      loadSolverInput(run.schoolYearId),
      db.select().from(timetableEntries).where(eq(timetableEntries.runId, runId)),
    ]);
    const check = validateManualSwapOrMove(
      input,
      entries.map((e) => ({ ...e, lockLevel: e.lockLevel as 'none' | 'soft' | 'hard' })),
      parsed.data.entryId,
      parsed.data.targetTimeSlotId
    );
    res.json(check);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Lỗi kiểm tra xung đột.' });
  }
});

apiRouter.post('/runs/:runId/move', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  const schema = z.object({
    entryId: z.number().int().positive(),
    targetTimeSlotId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Tham số di chuyển tiết không hợp lệ.' });

  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án.' });
    if (!(await assertYearWritable(run.schoolYearId, res))) return;

    // HC16: Approved timetable can only be modified by Admin / Principal / VP
    if (run.approvalStatus === 'approved' && !CAN_APPROVE.includes(req.appUser!.role)) {
      return res.status(403).json({
        error: 'HC16: Thời khóa biểu đã được phê duyệt. Chỉ Ban giám hiệu hoặc Quản trị viên mới được phép chỉnh sửa.',
      });
    }

    const [input, entries] = await Promise.all([
      loadSolverInput(run.schoolYearId),
      db.select().from(timetableEntries).where(eq(timetableEntries.runId, runId)),
    ]);

    const typedEntries = entries.map((e) => ({
      ...e,
      lockLevel: e.lockLevel as 'none' | 'soft' | 'hard',
    }));

    const check = validateManualSwapOrMove(
      input,
      typedEntries,
      parsed.data.entryId,
      parsed.data.targetTimeSlotId
    );
    if (!check.valid) {
      return res.status(409).json({
        error: 'Không thể lưu thay đổi vì vi phạm ràng buộc cứng.',
        conflicts: check.conflicts,
      });
    }

    const moving = typedEntries.find((e) => e.id === parsed.data.entryId)!;
    const oldSlotId = moving.timeSlotId;

    await db
      .update(timetableEntries)
      .set({
        timeSlotId: parsed.data.targetTimeSlotId,
        roomId: check.resolvedMovingRoomId,
      })
      .where(eq(timetableEntries.id, moving.id));

    if (check.swappedWithEntryId) {
      await db
        .update(timetableEntries)
        .set({
          timeSlotId: oldSlotId,
          roomId: check.resolvedSwappedRoomId,
        })
        .where(eq(timetableEntries.id, check.swappedWithEntryId));
    }

    // Re-evaluate updated timetable metrics
    const updatedEntries = await db
      .select()
      .from(timetableEntries)
      .where(eq(timetableEntries.runId, runId));
    const evalRes = evaluateTimetable(
      input,
      updatedEntries.map((e) => ({
        classId: e.classId,
        subjectId: e.subjectId,
        teacherId: e.teacherId,
        roomId: e.roomId,
        timeSlotId: e.timeSlotId,
        isLocked: e.isLocked,
        lockLevel: e.lockLevel as PlacedEntry['lockLevel'],
      }))
    );

    const [updatedRun] = await db
      .update(timetableRuns)
      .set({
        status: evalRes.status,
        score: evalRes.score,
        totalGaps: evalRes.totalGaps,
        morningCoreViolations: evalRes.morningCoreViolations,
        diagnostics: evalRes.diagnostics,
      })
      .where(eq(timetableRuns.id, runId))
      .returning();

    await writeAudit(req, {
      schoolYearId: run.schoolYearId,
      action: check.swappedWithEntryId ? 'MANUAL_SWAP' : 'MANUAL_MOVE',
      entityType: 'timetable_entry',
      entityId: moving.id,
      summary: check.swappedWithEntryId
        ? `Hoán đổi thủ công tiết #${moving.id} và #${check.swappedWithEntryId} trong phương án "${run.name}"`
        : `Di chuyển thủ công tiết #${moving.id} sang khung giờ #${parsed.data.targetTimeSlotId} trong phương án "${run.name}"`,
    });

    res.json({ run: updatedRun, entries: updatedEntries, swappedWithEntryId: check.swappedWithEntryId });
  } catch (error) {
    console.error('Manual move error:', error);
    res.status(500).json({ error: 'Không thể thực hiện chỉnh sửa thủ công.' });
  }
});

// Thỏa thuận đổi phòng chức năng <-> phòng của GVCN giữa 2 giáo viên dạy cùng tiết (hoặc chuyển phòng đơn lẻ)
apiRouter.post('/runs/:runId/swap-room', async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  const schema = z.object({
    entryId: z.number().int().positive(),
    peerEntryId: z.number().int().positive().optional(),
    targetRoomId: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.peerEntryId && !parsed.data.targetRoomId)) {
    return res.status(400).json({ error: 'Cần chọn tiết đối tác để đổi phòng hoặc phòng đích cần chuyển.' });
  }

  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án TKB.' });
    if (!(await assertYearWritable(run.schoolYearId, res))) return;

    const [input, entries] = await Promise.all([
      loadSolverInput(run.schoolYearId),
      db.select().from(timetableEntries).where(eq(timetableEntries.runId, runId)),
    ]);

    const classMap = new Map(input.classes.map((c) => [c.id, c]));
    const subjectMap = new Map(input.subjects.map((s) => [s.id, s]));
    const teacherMap = new Map(input.teachers.map((t) => [t.id, t]));
    const roomMap = new Map(input.rooms.map((r) => [r.id, r]));

    const entryA = entries.find((e) => e.id === parsed.data.entryId);
    if (!entryA) return res.status(404).json({ error: 'Không tìm thấy tiết học cần đổi phòng.' });

    const entryB = parsed.data.peerEntryId
      ? entries.find((e) => e.id === parsed.data.peerEntryId)
      : undefined;
    if (parsed.data.peerEntryId && !entryB) {
      return res.status(404).json({ error: 'Không tìm thấy tiết học đối tác cùng khung giờ.' });
    }

    // RBAC: Admin, BGH, Scheduler, Dept Head can swap any room; Teachers can swap rooms involving their own lesson
    const role = req.appUser!.role;
    const isManager = CAN_MANAGE_DATA.includes(role) || role === 'dept_head';
    if (!isManager) {
      const myCode = (req.appUser?.teacherCode || '').trim().toUpperCase();
      const tACode = (teacherMap.get(entryA.teacherId)?.code || '').trim().toUpperCase();
      const tBCode = entryB ? (teacherMap.get(entryB.teacherId)?.code || '').trim().toUpperCase() : '';
      if (!myCode || (myCode !== tACode && myCode !== tBCode)) {
        return res.status(403).json({
          error: 'Giáo viên chỉ có thể thỏa thuận đổi phòng cho chính tiết giảng dạy của mình.',
        });
      }
    }

    const clsA = classMap.get(entryA.classId)!;
    const subjA = subjectMap.get(entryA.subjectId)!;
    const teacherA = teacherMap.get(entryA.teacherId)!;
    let auditSummary = '';

    if (entryB) {
      if (entryA.id === entryB.id) {
        return res.status(400).json({ error: 'Vui lòng chọn 2 tiết học khác nhau để đổi phòng.' });
      }
      if (entryA.timeSlotId !== entryB.timeSlotId) {
        return res.status(409).json({
          error: 'Chỉ có thể thỏa thuận đổi phòng giữa 2 giáo viên đang dạy cùng một tiết trong tuần.',
        });
      }
      const clsB = classMap.get(entryB.classId)!;
      const subjB = subjectMap.get(entryB.subjectId)!;
      const teacherB = teacherMap.get(entryB.teacherId)!;
      const roomA = entryA.roomId ? roomMap.get(entryA.roomId) : null;
      const roomB = entryB.roomId ? roomMap.get(entryB.roomId) : null;

      const sameSlotOtherRooms = new Set(
        entries
          .filter((e) => e.timeSlotId === entryA.timeSlotId && e.id !== entryA.id && e.id !== entryB.id && e.roomId)
          .map((e) => e.roomId!)
      );

      let nextRoomA: number | null = null;
      let nextRoomB: number | null = null;

      const aIsFuncForB = Boolean(roomA && roomA.roomType !== 'homeroom' && roomA.roomType === subjB.requiredRoomType);
      const bIsFuncForA = Boolean(roomB && roomB.roomType !== 'homeroom' && roomB.roomType === subjA.requiredRoomType);

      if (aIsFuncForB && bIsFuncForA) {
        nextRoomA = roomB!.id;
        nextRoomB = roomA!.id;
      } else if (aIsFuncForB) {
        if (!canSubjectUseHomeroomFallback(subjA) || !clsA.homeroomRoomId) {
          return res.status(409).json({
            error: `Môn ${subjA.name} của lớp ${clsA.code} không cho phép chuyển về phòng của GVCN.`,
          });
        }
        if (sameSlotOtherRooms.has(clsA.homeroomRoomId)) {
          return res.status(409).json({
            error: `Phòng của GVCN lớp ${clsA.code} hiện đang có lớp khác sử dụng tại tiết này.`,
          });
        }
        nextRoomB = roomA!.id;
        nextRoomA = clsA.homeroomRoomId;
      } else if (bIsFuncForA) {
        if (!canSubjectUseHomeroomFallback(subjB) || !clsB.homeroomRoomId) {
          return res.status(409).json({
            error: `Môn ${subjB.name} của lớp ${clsB.code} không cho phép chuyển về phòng của GVCN.`,
          });
        }
        if (sameSlotOtherRooms.has(clsB.homeroomRoomId)) {
          return res.status(409).json({
            error: `Phòng của GVCN lớp ${clsB.code} hiện đang có lớp khác sử dụng tại tiết này.`,
          });
        }
        nextRoomA = roomB!.id;
        nextRoomB = clsB.homeroomRoomId;
      } else {
        return res.status(409).json({
          error: 'Hai tiết học này không có phòng chức năng phù hợp để trao đổi.',
        });
      }

      await db.update(timetableEntries).set({ roomId: nextRoomA }).where(eq(timetableEntries.id, entryA.id));
      await db.update(timetableEntries).set({ roomId: nextRoomB }).where(eq(timetableEntries.id, entryB.id));

      const rNextA = nextRoomA ? roomMap.get(nextRoomA)?.name : '';
      const rNextB = nextRoomB ? roomMap.get(nextRoomB)?.name : '';
      auditSummary = `Thỏa thuận đổi phòng: GV ${teacherA.fullName} (lớp ${clsA.code} → ${rNextA}) ↔ GV ${teacherB.fullName} (lớp ${clsB.code} → ${rNextB})`;
    } else if (parsed.data.targetRoomId) {
      const targetRoom = roomMap.get(parsed.data.targetRoomId);
      if (!targetRoom || targetRoom.status !== 'active') {
        return res.status(404).json({ error: 'Phòng đích không tồn tại hoặc đang bảo trì.' });
      }
      const isOwnHomeroom = Boolean(clsA.homeroomRoomId && targetRoom.id === clsA.homeroomRoomId);
      const isMatchingFunctional =
        subjA.requiredRoomType !== 'homeroom' && targetRoom.roomType === subjA.requiredRoomType;

      if (!isMatchingFunctional && !(isOwnHomeroom && canSubjectUseHomeroomFallback(subjA))) {
        return res.status(409).json({
          error: `Môn ${subjA.name} không thể chuyển sang phòng ${targetRoom.name}.`,
        });
      }

      const conflictEntry = entries.find(
        (e) => e.timeSlotId === entryA.timeSlotId && e.id !== entryA.id && e.roomId === targetRoom.id
      );
      if (conflictEntry) {
        return res.status(409).json({
          error: `Phòng ${targetRoom.name} đang được lớp ${classMap.get(conflictEntry.classId)?.code} sử dụng. Hãy chọn nút "Đổi phòng" với giáo viên đang dùng phòng đó.`,
        });
      }

      await db.update(timetableEntries).set({ roomId: targetRoom.id }).where(eq(timetableEntries.id, entryA.id));
      auditSummary = `Đổi phòng tiết ${subjA.name} lớp ${clsA.code} (GV ${teacherA.fullName}) sang ${targetRoom.name}`;
    }

    const updatedEntries = await db
      .select()
      .from(timetableEntries)
      .where(eq(timetableEntries.runId, runId));
    const evalRes = evaluateTimetable(
      input,
      updatedEntries.map((e) => ({
        classId: e.classId,
        subjectId: e.subjectId,
        teacherId: e.teacherId,
        roomId: e.roomId,
        timeSlotId: e.timeSlotId,
        isLocked: e.isLocked,
        lockLevel: e.lockLevel as PlacedEntry['lockLevel'],
      }))
    );

    const [updatedRun] = await db
      .update(timetableRuns)
      .set({
        status: evalRes.status,
        score: evalRes.score,
        totalGaps: evalRes.totalGaps,
        morningCoreViolations: evalRes.morningCoreViolations,
        diagnostics: evalRes.diagnostics,
      })
      .where(eq(timetableRuns.id, runId))
      .returning();

    await writeAudit(req, {
      schoolYearId: run.schoolYearId,
      action: 'SWAP_ROOM',
      entityType: 'timetable_entry',
      entityId: entryA.id,
      summary: auditSummary,
    });

    res.json({ run: updatedRun, entries: updatedEntries, message: auditSummary });
  } catch (error) {
    console.error('Swap room error:', error);
    res.status(500).json({ error: 'Không thể thực hiện đổi phòng học.' });
  }
});

apiRouter.post('/runs/:runId/toggle-lock', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  const schema = z.object({
    entryId: z.number().int().positive(),
    lockLevel: z.enum(['none', 'soft', 'hard']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu khóa tiết không hợp lệ.' });

  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án.' });

    const [updated] = await db
      .update(timetableEntries)
      .set({
        lockLevel: parsed.data.lockLevel,
        isLocked: parsed.data.lockLevel !== 'none',
      })
      .where(and(eq(timetableEntries.id, parsed.data.entryId), eq(timetableEntries.runId, runId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy tiết học.' });

    await writeAudit(req, {
      schoolYearId: run.schoolYearId,
      action: 'TOGGLE_ENTRY_LOCK',
      entityType: 'timetable_entry',
      entityId: updated.id,
      summary: `Đổi trạng thái khóa tiết #${updated.id} thành "${parsed.data.lockLevel}"`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật trạng thái khóa tiết.' });
  }
});

apiRouter.post('/runs/:runId/submit', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án.' });
    if (run.status === 'infeasible') {
      return res.status(400).json({ error: 'Không thể trình duyệt phương án ở trạng thái KHÔNG THỂ XẾP.' });
    }
    const [updated] = await db
      .update(timetableRuns)
      .set({
        approvalStatus: 'pending',
        submittedByEmail: req.appUser?.email || '',
        submittedAt: new Date(),
      })
      .where(eq(timetableRuns.id, runId))
      .returning();
    await writeAudit(req, {
      schoolYearId: run.schoolYearId,
      action: 'SUBMIT_TIMETABLE',
      entityType: 'timetable_run',
      entityId: runId,
      summary: `Trình duyệt phương án TKB "${run.name}" lên Ban giám hiệu`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể trình duyệt phương án.' });
  }
});

apiRouter.post('/runs/:runId/approve', requireRoles(...CAN_APPROVE), async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  const schema = z.object({
    decision: z.enum(['approved', 'rejected']),
    note: z.string().max(400).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu phê duyệt không hợp lệ.' });

  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án.' });

    const [updated] = await db
      .update(timetableRuns)
      .set({
        approvalStatus: parsed.data.decision,
        approvedByEmail: req.appUser?.email || '',
        approvedAt: new Date(),
        approvalNote: parsed.data.note,
      })
      .where(eq(timetableRuns.id, runId))
      .returning();

    await writeAudit(req, {
      schoolYearId: run.schoolYearId,
      action: parsed.data.decision === 'approved' ? 'APPROVE_TIMETABLE' : 'REJECT_TIMETABLE',
      entityType: 'timetable_run',
      entityId: runId,
      summary: `${parsed.data.decision === 'approved' ? 'Phê duyệt chính thức' : 'Yêu cầu chỉnh sửa lại'} phương án "${run.name}". Ghi chú: ${parsed.data.note || 'Không có'}`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật phê duyệt.' });
  }
});

apiRouter.delete('/runs/:runId', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án.' });
    if (run.approvalStatus === 'approved' && req.appUser?.role !== 'admin') {
      return res.status(403).json({ error: 'Không thể xóa phương án đã phê duyệt.' });
    }
    await db.delete(timetableRuns).where(eq(timetableRuns.id, runId));
    await writeAudit(req, {
      schoolYearId: run.schoolYearId,
      action: 'DELETE_RUN',
      entityType: 'timetable_run',
      entityId: runId,
      summary: `Xóa phương án TKB "${run.name}"`,
    });
    res.json({ deleted: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xóa phương án.' });
  }
});

// =========================================================================
// 12. EXCEL EXPORT, TEMPLATES, PREVIEW IMPORT & JSON BACKUP
// =========================================================================
apiRouter.get('/templates', (_req, res) => {
  res.json(
    Object.entries(EXCEL_TEMPLATE_SCHEMAS).map(([key, val]) => ({
      key,
      filename: val.filename,
      title: val.title,
      columns: val.columns,
    }))
  );
});

apiRouter.get('/templates/:key', async (req: AuthRequest, res) => {
  const key = req.params.key;
  const buf = await generateTemplateWorkbook(key);
  if (!buf) return res.status(404).json({ error: 'Không tìm thấy biểu mẫu Excel.' });
  const filename = EXCEL_TEMPLATE_SCHEMAS[key].filename;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

const exportXlsxQuerySchema = z.object({
  scope: z
    .enum([
      'school',
      'grade',
      'class',
      'teacher',
      'gvbm_teachers',
      'non_homeroom_teachers',
      'assignments',
      'gaps',
    ])
    .default('school'),
  runId: z.coerce.number().int().positive().optional(),
  filterId: z.coerce.number().int().positive().optional(),
  grade: z.coerce.number().int().min(1).max(5).optional(),
});

const exportPdfQuerySchema = z.object({
  scope: z
    .enum([
      'school',
      'grade',
      'class',
      'teacher',
      'gvbm_teachers',
      'non_homeroom_teachers',
      'room',
      'subject',
      'assignments',
      'reports_gaps',
      'reports_teacher_load',
      'reports_class_quota',
    ])
    .default('school'),
  runId: z.coerce.number().int().positive().optional(),
  filterId: z.coerce.number().int().positive().optional(),
  grade: z.coerce.number().int().min(1).max(5).optional(),
});

async function buildExportDataset(
  yearId: number,
  runId?: number
) {
  const [sy] = await db.select().from(schoolYears).where(eq(schoolYears.id, yearId)).limit(1);
  if (!sy) return null;

  const input = await loadSolverInput(yearId);
  const otherDutyRows = await db
    .select()
    .from(teacherOtherDuties)
    .where(eq(teacherOtherDuties.schoolYearId, yearId));
  let run = null;
  let entries: {
    classId: number;
    subjectId: number;
    teacherId: number;
    roomId: number | null;
    timeSlotId: number;
    isLocked: boolean;
  }[] = [];

  if (runId) {
    const rRows = await db
      .select()
      .from(timetableRuns)
      .where(and(eq(timetableRuns.id, runId), eq(timetableRuns.schoolYearId, yearId)))
      .limit(1);
    run = rRows[0] || null;
    if (run) {
      entries = await db.select().from(timetableEntries).where(eq(timetableEntries.runId, run.id));
    }
  } else {
    const rRows = await db
      .select()
      .from(timetableRuns)
      .where(eq(timetableRuns.schoolYearId, yearId))
      .orderBy(desc(timetableRuns.versionNumber));
    const preferred = rRows.find((r) => r.status !== 'infeasible');
    if (preferred) {
      run = preferred;
      entries = await db.select().from(timetableEntries).where(eq(timetableEntries.runId, preferred.id));
    }
  }

  const teacherById = new Map(input.teachers.map((t) => [t.id, t]));
  const roomById = new Map(input.rooms.map((r) => [r.id, r]));
  const subjById = new Map(input.subjects.map((s) => [s.id, s]));
  const clsById = new Map(input.classes.map((c) => [c.id, c]));

  const assignedByTeacher = new Map<number, number>();
  for (const a of input.assignments) {
    assignedByTeacher.set(a.teacherId, (assignedByTeacher.get(a.teacherId) || 0) + a.periodsPerWeek);
  }

  const otherDutyByTeacher = new Map<number, number>();
  for (const d of otherDutyRows) {
    otherDutyByTeacher.set(d.teacherId, (otherDutyByTeacher.get(d.teacherId) || 0) + d.equivalentPeriods);
  }

  const reqByGrade = new Map<number, number>();
  for (const r of input.requirements) {
    reqByGrade.set(r.grade, (reqByGrade.get(r.grade) || 0) + r.periodsPerWeek);
  }

  const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

  return {
    sy,
    meta: {
      schoolYearName: sy.name,
      runName: run?.name,
      versionNumber: run?.versionNumber,
      exportedAt: nowStr,
    },
    classes: input.classes
      .sort((a, b) => a.grade - b.grade || a.code.localeCompare(b.code))
      .map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        grade: c.grade,
        homeroomTeacherId: c.homeroomTeacherId,
        homeroomRoomId: c.homeroomRoomId,
        homeroomTeacherName: c.homeroomTeacherId ? teacherById.get(c.homeroomTeacherId)?.fullName || '' : 'Chưa gán',
        homeroomRoomName: c.homeroomRoomId ? roomById.get(c.homeroomRoomId)?.code || '' : 'Chưa gán',
        campusType: c.campusType,
        satelliteRule: c.satelliteRule ?? null,
        requiredPeriods: reqByGrade.get(c.grade) || 0,
      })),
    teachers: input.teachers
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((t) => ({
        id: t.id,
        code: t.code,
        fullName: t.fullName,
        department: t.department,
        position: t.position,
        roles: t.roles,
        baseQuotaPeriods: t.baseQuotaPeriods ?? PRIMARY_STANDARD_QUOTA,
        quotaPeriods: t.quotaPeriods,
        dutyReductions: t.dutyReductions ?? [],
        assignedPeriods: assignedByTeacher.get(t.id) || 0,
        otherDutyPeriods: otherDutyByTeacher.get(t.id) || 0,
      })),
    subjects: input.subjects,
    rooms: input.rooms,
    timeSlots: input.timeSlots,
    entries,
    assignments: input.assignments.map((a) => ({
      teacherCode: teacherById.get(a.teacherId)?.code || '',
      teacherName: teacherById.get(a.teacherId)?.fullName || '',
      subjectName: subjById.get(a.subjectId)?.name || '',
      classCode: clsById.get(a.classId)?.code || '',
      periodsPerWeek: a.periodsPerWeek,
      assignmentType: a.assignmentType,
    })),
    otherDuties: otherDutyRows
      .sort((a, b) => a.id - b.id)
      .map((d) => ({
        id: d.id,
        teacherId: d.teacherId,
        teacherCode: teacherById.get(d.teacherId)?.code || '',
        teacherName: teacherById.get(d.teacherId)?.fullName || '',
        dutyName: d.dutyName,
        equivalentPeriods: d.equivalentPeriods,
        notes: d.notes || '',
      })),
    diagnostics: run?.diagnostics ?? null,
  };
}

apiRouter.get('/school-years/:yearId/export-xlsx', async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId) || yearId <= 0) {
    return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  }
  const parsed = exportXlsxQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Tham số xuất Excel không hợp lệ.' });
  }
  const { scope, runId, filterId, grade } = parsed.data;

  try {
    const dataset = await buildExportDataset(yearId, runId);
    if (!dataset) return res.status(404).json({ error: 'Không tìm thấy năm học.' });

    const buffer = await generateTimetableWorkbook({
      meta: dataset.meta,
      scope: scope as TimetableExportScope,
      filterId,
      gradeFilter: grade,
      classes: dataset.classes,
      teachers: dataset.teachers,
      subjects: dataset.subjects,
      rooms: dataset.rooms,
      timeSlots: dataset.timeSlots,
      entries: dataset.entries,
      assignments: dataset.assignments,
      otherDuties: dataset.otherDuties,
      diagnostics: dataset.diagnostics,
    });

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'EXPORT_XLSX',
      entityType: 'export',
      summary: `Xuất tệp Excel (${scope}) năm học ${dataset.sy.code}`,
    });

    const safeYearCode = dataset.sy.code.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `TKB_${safeYearCode}_${scope}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    console.error('Export XLSX error:', error);
    res.status(500).json({ error: 'Không thể xuất tệp Excel.' });
  }
});

apiRouter.get('/school-years/:yearId/export-pdf', async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId) || yearId <= 0) {
    return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  }
  const parsed = exportPdfQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Tham số xuất PDF không hợp lệ.' });
  }
  const { scope, runId, filterId, grade } = parsed.data;

  try {
    const dataset = await buildExportDataset(yearId, runId);
    if (!dataset) return res.status(404).json({ error: 'Không tìm thấy năm học.' });

    const buffer = await generateTimetablePdf({
      meta: dataset.meta,
      scope: scope as PdfExportScope,
      filterId,
      gradeFilter: grade,
      classes: dataset.classes,
      teachers: dataset.teachers,
      subjects: dataset.subjects,
      rooms: dataset.rooms,
      timeSlots: dataset.timeSlots,
      entries: dataset.entries,
      assignments: dataset.assignments,
      otherDuties: dataset.otherDuties,
      diagnostics: dataset.diagnostics,
    });

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'EXPORT_PDF',
      entityType: 'export',
      summary: `Xuất tệp PDF (${scope}) năm học ${dataset.sy.code}`,
    });

    const safeYearCode = dataset.sy.code.replace(/[^A-Za-z0-9_-]/g, '_');
    const filename = `TKB_${safeYearCode}_${scope}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    console.error('Export PDF error:', error);
    res.status(500).json({ error: 'Không thể xuất tệp PDF.' });
  }
});

// Export solver error diagnostics with actionable solutions for a specific timetable run
apiRouter.get('/runs/:runId/errors-xlsx', async (req: AuthRequest, res) => {
  const runId = Number(req.params.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    return res.status(400).json({ error: 'Mã phương án không hợp lệ.' });
  }
  try {
    const [run] = await db.select().from(timetableRuns).where(eq(timetableRuns.id, runId)).limit(1);
    if (!run) return res.status(404).json({ error: 'Không tìm thấy phương án TKB.' });

    const [sy] = await db
      .select()
      .from(schoolYears)
      .where(eq(schoolYears.id, run.schoolYearId))
      .limit(1);

    const diag = run.diagnostics;
    let issues =
      diag?.infeasibleDetails && diag.infeasibleDetails.length > 0
        ? diag.infeasibleDetails
        : buildErrorDetailsFromViolations(
            diag?.hardViolations?.length
              ? diag.hardViolations
              : diag?.infeasibleReasons || []
          );

    if (issues.length === 0) {
      const input = await loadSolverInput(run.schoolYearId);
      const validation = validateSchoolYearData(input);
      issues = validation.issues.map((i) => ({
        code: i.code,
        severity: i.severity,
        category: i.category,
        message: i.detail ? `${i.message} (${i.detail})` : i.message,
        solution: i.solution || getSolutionForIssue(i),
      }));
    }

    const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    const buffer = await generateSolverErrorReportWorkbook({
      schoolYearName: sy?.name || `Năm học #${run.schoolYearId}`,
      runName: `${run.name} (v${run.versionNumber})`,
      exportedAt: nowStr,
      issues,
    });

    const safeCode = (sy?.code || String(run.schoolYearId)).replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `BaoCaoLoi_TKB_${safeCode}_v${run.versionNumber}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    console.error('Export run errors XLSX error:', error);
    res.status(500).json({ error: 'Không thể xuất tệp Excel thông báo lỗi.' });
  }
});

// Export pre-solve validation errors & warnings with solutions for a school year
apiRouter.get('/school-years/:yearId/validation-errors-xlsx', async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!Number.isInteger(yearId) || yearId <= 0) {
    return res.status(400).json({ error: 'Mã năm học không hợp lệ.' });
  }
  try {
    const [sy] = await db.select().from(schoolYears).where(eq(schoolYears.id, yearId)).limit(1);
    if (!sy) return res.status(404).json({ error: 'Không tìm thấy năm học.' });

    const input = await loadSolverInput(yearId);
    const validation = validateSchoolYearData(input);
    const issues = validation.issues.map((i) => ({
      code: i.code,
      severity: i.severity,
      category: i.category,
      message: i.detail ? `${i.message} (${i.detail})` : i.message,
      solution: i.solution || getSolutionForIssue(i),
    }));

    const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    const buffer = await generateSolverErrorReportWorkbook({
      schoolYearName: sy.name,
      runName: 'Kiểm tra dữ liệu trước khi xếp TKB',
      exportedAt: nowStr,
      issues,
    });

    const safeCode = sy.code.replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `BaoCaoLoi_DuLieu_${safeCode}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error) {
    console.error('Export validation errors XLSX error:', error);
    res.status(500).json({ error: 'Không thể xuất tệp Excel kiểm tra lỗi dữ liệu.' });
  }
});

// Download printable Word (.docx) workflow guide for school staff
apiRouter.get('/guides/workflow-docx', async (_req: AuthRequest, res) => {
  try {
    const buffer = await generateWorkflowGuideDocx();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="Quy_Trinh_Su_Dung_TKB_Primary.docx"'
    );
    res.send(buffer);
  } catch (error) {
    console.error('Export workflow DOCX error:', error);
    res.status(500).json({ error: 'Không thể xuất tệp Word quy trình sử dụng.' });
  }
});

// Download printable Word (.docx) guide on room coding conventions
apiRouter.get('/guides/room-coding-docx', async (_req: AuthRequest, res) => {
  try {
    const buffer = await generateRoomCodingGuideDocx();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="HuongDan_DanhMaSoPhong_TKB_Primary.docx"'
    );
    res.send(buffer);
  } catch (error) {
    console.error('Export room coding guide DOCX error:', error);
    res.status(500).json({ error: 'Không thể xuất tệp hướng dẫn đánh mã số phòng.' });
  }
});

// Import Excel Preview & Commit (Base64 payload)
const importSchema = z.object({
  entityType: z.enum(['teachers', 'classes', 'rooms', 'assignments']),
  fileBase64: z.string().min(10),
  commit: z.boolean().default(false),
  conflictMode: z.enum(['reject', 'update']).default('reject'),
});

apiRouter.post('/school-years/:yearId/import-xlsx', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  if (!(await assertYearWritable(yearId, res))) return;
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Tệp nhập Excel không hợp lệ.' });

  try {
    const buffer = Buffer.from(parsed.data.fileBase64, 'base64');
    if (buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({ error: 'Kích thước tệp vượt quá giới hạn 5 MB.' });
    }
    const { headers, rows, rowNumbers } = await parseExcelBuffer(buffer);
    const errors: { row: number; column: string; message: string }[] = [];
    const warnings: { row: number; column: string; message: string }[] = [];

    if (rows.length === 0) {
      return res.status(400).json({ error: 'Tệp Excel không có dòng dữ liệu nào.' });
    }

    const input = await loadSolverInput(yearId);
    const seenCodes = new Set<string>();
    let toCreateCount = 0;
    let toUpdateCount = 0;
    let normalizedTeachers: {
      rowNumber: number;
      action: 'create' | 'update';
      code: string;
      fullName: string;
      department: string;
      position: string;
      roles: string[];
      capableSubjects: string[];
      baseQuotaPeriods: number;
      quotaPeriods: number;
      maxConsecutive: number;
      preferences: string;
      status: 'active' | 'inactive';
    }[] = [];

    let normalizedClasses: {
      rowNumber: number;
      action: 'create' | 'update';
      code: string;
      name: string;
      grade: number;
      studentCount: number;
      homeroomTeacherId: number | null;
      homeroomTeacherLabel: string;
      homeroomRoomId: number | null;
      homeroomRoomLabel: string;
      campusType: 'main' | 'satellite';
      campusName: string;
      notes: string;
    }[] = [];

    if (parsed.data.entityType === 'teachers') {
      const existingByCode = new Map(input.teachers.map((t) => [t.code.toUpperCase(), t]));
      const validSubjectCodes = new Set(input.subjects.map((s) => s.code.toUpperCase()));

      rows.forEach((r, idx) => {
        const rowNum = rowNumbers[idx] ?? idx + 2;
        const norm = normalizeTeacherRow(r, rowNum);
        const exists = Boolean(norm.code && existingByCode.has(norm.code));

        if (!norm.code) {
          errors.push({ row: rowNum, column: 'MaGV', message: 'Thiếu mã giáo viên.' });
        } else if (norm.code.length > 24) {
          errors.push({ row: rowNum, column: 'MaGV', message: `Mã "${norm.code}" vượt quá 24 ký tự.` });
        } else if (seenCodes.has(norm.code)) {
          errors.push({ row: rowNum, column: 'MaGV', message: `Mã ${norm.code} bị trùng lặp trong cùng tệp Excel.` });
        } else if (exists && parsed.data.conflictMode === 'reject') {
          errors.push({
            row: rowNum,
            column: 'MaGV',
            message: `Mã ${norm.code} đã tồn tại trong năm học (chọn chế độ "Cập nhật nếu trùng Mã GV" để ghi đè hồ sơ).`,
          });
        }
        if (norm.code) seenCodes.add(norm.code);

        if (!norm.fullName) {
          errors.push({ row: rowNum, column: 'HoTen', message: 'Thiếu họ và tên giáo viên.' });
        } else if (norm.fullName.length > 120) {
          errors.push({ row: rowNum, column: 'HoTen', message: 'Họ và tên vượt quá 120 ký tự.' });
        }

        if (norm.quotaPeriodsRaw) {
          if (!Number.isInteger(norm.quotaPeriods) || norm.quotaPeriods < 0 || norm.quotaPeriods > 35) {
            errors.push({
              row: rowNum,
              column: 'DinhMucTiet',
              message: `Định mức tiết "${norm.quotaPeriodsRaw}" không hợp lệ (phải là số nguyên từ 0 đến 35).`,
            });
          }
        }

        if (norm.maxConsecutiveRaw) {
          if (!Number.isInteger(norm.maxConsecutive) || norm.maxConsecutive < 1 || norm.maxConsecutive > 4) {
            errors.push({
              row: rowNum,
              column: 'ToiDaLienTiep',
              message: `Giới hạn tiết liên tiếp "${norm.maxConsecutiveRaw}" không hợp lệ (số nguyên từ 1 đến 4).`,
            });
          }
        }

        if (validSubjectCodes.size > 0 && norm.capableSubjects.length > 0) {
          const unknown = norm.capableSubjects.filter((sc) => !validSubjectCodes.has(sc));
          if (unknown.length > 0) {
            warnings.push({
              row: rowNum,
              column: 'MonNangLuc',
              message: `Mã môn chưa có trong danh mục năm học: ${unknown.join(', ')}.`,
            });
          }
        }

        const action: 'create' | 'update' = exists ? 'update' : 'create';
        if (action === 'update') toUpdateCount++;
        else toCreateCount++;

        normalizedTeachers.push({
          rowNumber: rowNum,
          action,
          code: norm.code,
          fullName: norm.fullName,
          department: norm.department,
          position: norm.position,
          roles: norm.roles,
          capableSubjects: norm.capableSubjects,
          baseQuotaPeriods: norm.baseQuotaPeriods,
          quotaPeriods: Number.isInteger(norm.quotaPeriods) ? norm.quotaPeriods : PRIMARY_STANDARD_QUOTA,
          maxConsecutive: Number.isInteger(norm.maxConsecutive) ? norm.maxConsecutive : 4,
          preferences: norm.preferences,
          status: norm.status,
        });
      });

      if (parsed.data.commit && errors.length === 0) {
        for (const t of normalizedTeachers) {
          await db
            .insert(teachers)
            .values({
              schoolYearId: yearId,
              code: t.code,
              fullName: t.fullName,
              department: t.department,
              position: t.position,
              roles: t.roles,
              capableSubjects: t.capableSubjects,
              baseQuotaPeriods: t.baseQuotaPeriods,
              quotaPeriods: t.quotaPeriods,
              maxConsecutive: t.maxConsecutive,
              preferences: t.preferences,
              status: t.status,
            })
            .onConflictDoUpdate({
              target: [teachers.schoolYearId, teachers.code],
              set: {
                fullName: t.fullName,
                department: t.department,
                position: t.position,
                roles: t.roles,
                capableSubjects: t.capableSubjects,
                baseQuotaPeriods: t.baseQuotaPeriods,
                quotaPeriods: t.quotaPeriods,
                maxConsecutive: t.maxConsecutive,
                preferences: t.preferences,
                status: t.status,
              },
            });
        }
        await writeAudit(req, {
          schoolYearId: yearId,
          action: 'IMPORT_XLSX',
          entityType: 'teacher',
          summary: `Nhập Excel giáo viên: thêm mới ${toCreateCount}, cập nhật ${toUpdateCount} giáo viên`,
          details: { toCreateCount, toUpdateCount, conflictMode: parsed.data.conflictMode },
        });
      }
    } else if (parsed.data.entityType === 'classes') {
      const existingByCode = new Map(input.classes.map((c) => [c.code.toUpperCase(), c]));
      const teacherByCode = new Map(input.teachers.map((t) => [t.code.toUpperCase(), t]));
      const roomByCode = new Map(input.rooms.map((rm) => [rm.code.toUpperCase(), rm]));

      // Track codes being updated in this file so their old teacher/room assignments are freed if reassigned
      const incomingCodes = new Set<string>();
      const parsedRows = rows.map((r, idx) => {
        const rowNum = rowNumbers[idx] ?? idx + 2;
        const norm = normalizeClassRow(r, rowNum);
        if (norm.code) incomingCodes.add(norm.code);
        return norm;
      });

      const occupiedTeacherByOtherClass = new Map<number, string>();
      const occupiedRoomByOtherClass = new Map<number, string>();
      for (const c of input.classes) {
        const willBeOverwritten =
          parsed.data.conflictMode === 'update' && incomingCodes.has(c.code.toUpperCase());
        if (willBeOverwritten) continue;
        if (c.homeroomTeacherId) occupiedTeacherByOtherClass.set(c.homeroomTeacherId, c.code);
        if (c.homeroomRoomId) occupiedRoomByOtherClass.set(c.homeroomRoomId, c.code);
      }

      const usedTeachersInFile = new Map<number, string>();
      const usedRoomsInFile = new Map<number, string>();

      parsedRows.forEach((norm) => {
        const rowNum = norm.rowNumber;
        const existingCls = norm.code ? existingByCode.get(norm.code) : undefined;
        const exists = Boolean(existingCls);

        if (!norm.code) {
          errors.push({ row: rowNum, column: 'MaLop', message: 'Thiếu mã lớp học.' });
        } else if (norm.code.length > 20) {
          errors.push({ row: rowNum, column: 'MaLop', message: `Mã lớp "${norm.code}" vượt quá 20 ký tự.` });
        } else if (seenCodes.has(norm.code)) {
          errors.push({ row: rowNum, column: 'MaLop', message: `Mã lớp ${norm.code} bị trùng lặp trong cùng tệp Excel.` });
        } else if (exists && parsed.data.conflictMode === 'reject') {
          errors.push({
            row: rowNum,
            column: 'MaLop',
            message: `Mã lớp ${norm.code} đã tồn tại trong năm học (chọn chế độ "Cập nhật nếu trùng Mã lớp" để ghi đè).`,
          });
        }
        if (norm.code) seenCodes.add(norm.code);

        if (!norm.name) {
          errors.push({ row: rowNum, column: 'TenLop', message: 'Thiếu tên lớp học.' });
        } else if (norm.name.length > 80) {
          errors.push({ row: rowNum, column: 'TenLop', message: 'Tên lớp vượt quá 80 ký tự.' });
        }

        if (!Number.isInteger(norm.grade) || norm.grade < 1 || norm.grade > 5) {
          errors.push({
            row: rowNum,
            column: 'Khoi',
            message: `Khối lớp "${norm.gradeRaw || ''}" không hợp lệ (phải là số nguyên từ 1 đến 5).`,
          });
        }

        if (norm.studentCountRaw) {
          if (!Number.isInteger(norm.studentCount) || norm.studentCount < 1 || norm.studentCount > 60) {
            errors.push({
              row: rowNum,
              column: 'SiSo',
              message: `Sĩ số "${norm.studentCountRaw}" không hợp lệ (phải là số nguyên từ 1 đến 60).`,
            });
          }
        }

        let homeroomTeacherId: number | null = null;
        let homeroomTeacherLabel = 'Chưa gán';
        if (norm.homeroomTeacherCode) {
          const t = teacherByCode.get(norm.homeroomTeacherCode);
          if (!t) {
            errors.push({
              row: rowNum,
              column: 'MaGVCN',
              message: `Không tìm thấy mã GVCN "${norm.homeroomTeacherCode}" trong danh sách Giáo viên năm học.`,
            });
          } else {
            const dupInFile = usedTeachersInFile.get(t.id);
            const dupInDb = occupiedTeacherByOtherClass.get(t.id);
            if (dupInFile) {
              errors.push({
                row: rowNum,
                column: 'MaGVCN',
                message: `Giáo viên ${t.code} đã được gán chủ nhiệm cho lớp ${dupInFile} trong cùng tệp Excel (1 GVCN tối đa 1 lớp).`,
              });
            } else if (dupInDb) {
              errors.push({
                row: rowNum,
                column: 'MaGVCN',
                message: `Giáo viên ${t.code} hiện đang chủ nhiệm lớp ${dupInDb} (mỗi GV chỉ chủ nhiệm tối đa 1 lớp).`,
              });
            } else {
              usedTeachersInFile.set(t.id, norm.code || `Dòng ${rowNum}`);
              homeroomTeacherId = t.id;
              homeroomTeacherLabel = `${t.code} – ${t.fullName}`;
            }
          }
        } else {
          warnings.push({
            row: rowNum,
            column: 'MaGVCN',
            message: `Lớp ${norm.code || `(dòng ${rowNum})`} chưa gán GVCN (có thể bổ sung sau).`,
          });
        }

        let homeroomRoomId: number | null = null;
        let homeroomRoomLabel = 'Chưa gán';
        if (norm.homeroomRoomCode) {
          const rm = roomByCode.get(norm.homeroomRoomCode);
          if (!rm) {
            errors.push({
              row: rowNum,
              column: 'MaPhongGVCN',
              message: `Không tìm thấy mã phòng "${norm.homeroomRoomCode}" trong danh mục Phòng học (hãy nhập Phòng học trước).`,
            });
          } else if (rm.roomType !== 'homeroom') {
            errors.push({
              row: rowNum,
              column: 'MaPhongGVCN',
              message: `Phòng ${rm.code} (${rm.name}) là phòng chức năng (${rm.roomType}), không thể gán làm phòng của GVCN (chỉ nhận loại homeroom).`,
            });
          } else {
            const dupInFile = usedRoomsInFile.get(rm.id);
            const dupInDb = occupiedRoomByOtherClass.get(rm.id);
            if (dupInFile) {
              errors.push({
                row: rowNum,
                column: 'MaPhongGVCN',
                message: `Phòng ${rm.code} bị gán trùng cho lớp ${dupInFile} trong cùng tệp Excel (mỗi lớp cần 1 phòng riêng).`,
              });
            } else if (dupInDb) {
              errors.push({
                row: rowNum,
                column: 'MaPhongGVCN',
                message: `Phòng ${rm.code} hiện đã gán làm phòng của GVCN cho lớp ${dupInDb}.`,
              });
            } else {
              usedRoomsInFile.set(rm.id, norm.code || `Dòng ${rowNum}`);
              homeroomRoomId = rm.id;
              homeroomRoomLabel = `${rm.code} – ${rm.name}`;
            }
          }
        } else {
          warnings.push({
            row: rowNum,
            column: 'MaPhongGVCN',
            message: `Lớp ${norm.code || `(dòng ${rowNum})`} chưa gán phòng của GVCN (có thể bổ sung sau).`,
          });
        }

        const action: 'create' | 'update' = exists ? 'update' : 'create';
        if (action === 'update') toUpdateCount++;
        else toCreateCount++;

        normalizedClasses.push({
          rowNumber: rowNum,
          action,
          code: norm.code,
          name: norm.name,
          grade: Number.isInteger(norm.grade) ? norm.grade : 1,
          studentCount: Number.isInteger(norm.studentCount) ? norm.studentCount : 35,
          homeroomTeacherId,
          homeroomTeacherLabel,
          homeroomRoomId,
          homeroomRoomLabel,
          campusType: norm.campusType,
          campusName: norm.campusName,
          notes: norm.notes.slice(0, 300),
        });
      });

      if (parsed.data.commit && errors.length === 0) {
        for (const c of normalizedClasses) {
          const existingCls = existingByCode.get(c.code);
          const preservedSatelliteRule =
            c.campusType === 'satellite' ? (existingCls?.satelliteRule ?? null) : null;
          await db
            .insert(classes)
            .values({
              schoolYearId: yearId,
              code: c.code,
              name: c.name,
              grade: c.grade,
              studentCount: c.studentCount,
              homeroomTeacherId: c.homeroomTeacherId,
              homeroomRoomId: c.homeroomRoomId,
              campusType: c.campusType,
              campusName: c.campusName,
              satelliteRule: preservedSatelliteRule,
              notes: c.notes,
            })
            .onConflictDoUpdate({
              target: [classes.schoolYearId, classes.code],
              set: {
                name: c.name,
                grade: c.grade,
                studentCount: c.studentCount,
                homeroomTeacherId: c.homeroomTeacherId,
                homeroomRoomId: c.homeroomRoomId,
                campusType: c.campusType,
                campusName: c.campusName,
                satelliteRule: preservedSatelliteRule,
                notes: c.notes,
              },
            });
        }
        await writeAudit(req, {
          schoolYearId: yearId,
          action: 'IMPORT_XLSX',
          entityType: 'class',
          summary: `Nhập Excel lớp học: thêm mới ${toCreateCount}, cập nhật ${toUpdateCount} lớp`,
          details: { toCreateCount, toUpdateCount, conflictMode: parsed.data.conflictMode },
        });
      }
    } else if (parsed.data.entityType === 'rooms') {
      const existingByCode = new Map(input.rooms.map((rm) => [rm.code.toUpperCase(), rm]));
      const parsedRooms: {
        code: string;
        name: string;
        roomType: 'homeroom' | 'it' | 'english' | 'music' | 'art' | 'pe' | 'multipurpose';
        capacity: number;
        status: 'active' | 'maintenance';
        notes: string;
      }[] = [];

      rows.forEach((r, idx) => {
        const rowNum = rowNumbers[idx] ?? idx + 2;
        const norm = normalizeRoomRow(r, rowNum);
        const exists = Boolean(norm.code && existingByCode.has(norm.code));

        if (!norm.code) {
          errors.push({ row: rowNum, column: 'MaPhong', message: 'Thiếu mã phòng.' });
        } else if (norm.code.length > 24) {
          errors.push({ row: rowNum, column: 'MaPhong', message: `Mã phòng "${norm.code}" vượt quá 24 ký tự.` });
        } else if (seenCodes.has(norm.code)) {
          errors.push({ row: rowNum, column: 'MaPhong', message: `Mã phòng ${norm.code} bị trùng trong tệp.` });
        } else if (exists && parsed.data.conflictMode === 'reject') {
          errors.push({
            row: rowNum,
            column: 'MaPhong',
            message: `Mã phòng ${norm.code} đã tồn tại (chọn chế độ cập nhật nếu muốn ghi đè).`,
          });
        }
        if (norm.code) seenCodes.add(norm.code);

        if (!norm.name) {
          errors.push({ row: rowNum, column: 'TenPhong', message: 'Thiếu tên phòng.' });
        }
        if (!norm.roomType) {
          errors.push({
            row: rowNum,
            column: 'LoaiPhong',
            message: `Loại phòng "${norm.roomTypeRaw}" không hợp lệ (hỗ trợ: homeroom, it, english, music, art, pe, multipurpose).`,
          });
        }
        if (norm.capacityRaw && (!Number.isInteger(norm.capacity) || norm.capacity < 1 || norm.capacity > 200)) {
          errors.push({
            row: rowNum,
            column: 'SucChua',
            message: `Sức chứa "${norm.capacityRaw}" không hợp lệ (số nguyên 1–200).`,
          });
        }

        if (exists) toUpdateCount++;
        else toCreateCount++;

        parsedRooms.push({
          code: norm.code,
          name: norm.name,
          roomType: norm.roomType || 'homeroom',
          capacity: Number.isInteger(norm.capacity) ? norm.capacity : 40,
          status: norm.status,
          notes: norm.notes.slice(0, 300),
        });
      });

      if (parsed.data.commit && errors.length === 0) {
        for (const rm of parsedRooms) {
          await db
            .insert(rooms)
            .values({
              schoolYearId: yearId,
              code: rm.code,
              name: rm.name,
              roomType: rm.roomType,
              capacity: rm.capacity,
              status: rm.status,
              notes: rm.notes,
            })
            .onConflictDoUpdate({
              target: [rooms.schoolYearId, rooms.code],
              set: {
                name: rm.name,
                roomType: rm.roomType,
                capacity: rm.capacity,
                status: rm.status,
                notes: rm.notes,
              },
            });
        }
        await writeAudit(req, {
          schoolYearId: yearId,
          action: 'IMPORT_XLSX',
          entityType: 'room',
          summary: `Nhập Excel phòng học: thêm mới ${toCreateCount}, cập nhật ${toUpdateCount} phòng`,
          details: { toCreateCount, toUpdateCount, conflictMode: parsed.data.conflictMode },
        });
      }
    } else if (parsed.data.entityType === 'assignments') {
      const tByCode = new Map(input.teachers.map((t) => [t.code.toUpperCase(), t]));
      const sByCode = new Map(input.subjects.map((s) => [s.code.toUpperCase(), s]));
      const cByCode = new Map(input.classes.map((c) => [c.code.toUpperCase(), c]));
      rows.forEach((r, idx) => {
        const rowNum = rowNumbers[idx] ?? idx + 2;
        if (!tByCode.has((r.MaGV || '').toUpperCase())) {
          errors.push({ row: rowNum, column: 'MaGV', message: `Không tìm thấy mã GV "${r.MaGV}".` });
        }
        if (!sByCode.has((r.MaMon || '').toUpperCase())) {
          errors.push({ row: rowNum, column: 'MaMon', message: `Không tìm thấy mã môn "${r.MaMon}".` });
        }
        if (!cByCode.has((r.MaLop || '').toUpperCase())) {
          errors.push({ row: rowNum, column: 'MaLop', message: `Không tìm thấy mã lớp "${r.MaLop}".` });
        }
        const p = Number(r.SoTietTuan);
        if (!Number.isInteger(p) || p <= 0) {
          errors.push({ row: rowNum, column: 'SoTietTuan', message: 'Số tiết/tuần phải là số nguyên dương.' });
        }
      });

      if (parsed.data.commit && errors.length === 0) {
        for (const r of rows) {
          const t = tByCode.get(r.MaGV.toUpperCase())!;
          const s = sByCode.get(r.MaMon.toUpperCase())!;
          const c = cByCode.get(r.MaLop.toUpperCase())!;
          await db
            .insert(teachingAssignments)
            .values({
              schoolYearId: yearId,
              teacherId: t.id,
              subjectId: s.id,
              classId: c.id,
              periodsPerWeek: Number(r.SoTietTuan),
              assignmentType: r.LoaiPhanCong || 'homeroom',
              notes: r.GhiChu || '',
            })
            .onConflictDoUpdate({
              target: [
                teachingAssignments.schoolYearId,
                teachingAssignments.classId,
                teachingAssignments.subjectId,
                teachingAssignments.teacherId,
              ],
              set: { periodsPerWeek: Number(r.SoTietTuan) },
            });
        }
        await writeAudit(req, {
          schoolYearId: yearId,
          action: 'IMPORT_XLSX',
          entityType: 'teaching_assignment',
          summary: `Nhập ${rows.length} dòng phân công chuyên môn từ Excel`,
        });
      }
    }

    res.json({
      headers,
      rowCount: rows.length,
      toCreateCount,
      toUpdateCount,
      previewRows: rows.slice(0, 50),
      normalizedTeachers: normalizedTeachers.slice(0, 100),
      normalizedClasses: normalizedClasses.slice(0, 100),
      errors,
      warnings,
      committed: parsed.data.commit && errors.length === 0,
    });
  } catch (error) {
    console.error('Import XLSX error:', error);
    res.status(400).json({ error: 'Không thể đọc tệp Excel. Đảm bảo tệp đúng định dạng .xlsx.' });
  }
});

apiRouter.post('/import-error-report', requireRoles(...CAN_MANAGE_DATA), async (req: AuthRequest, res) => {
  const schema = z.object({
    errors: z.array(
      z.object({
        row: z.number().int(),
        column: z.string(),
        message: z.string(),
      })
    ),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Danh sách lỗi không hợp lệ.' });
  try {
    const buf = await generateImportErrorReportWorkbook(parsed.data.errors);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="BaoCaoLoi_NhapGiaoVien.xlsx"');
    res.send(buf);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể tạo tệp báo cáo lỗi.' });
  }
});

apiRouter.get('/school-years/:yearId/backup-json', requireRoles(...CAN_APPROVE), async (req: AuthRequest, res) => {
  const yearId = Number(req.params.yearId);
  try {
    const [sy] = await db.select().from(schoolYears).where(eq(schoolYears.id, yearId)).limit(1);
    if (!sy) return res.status(404).json({ error: 'Không tìm thấy năm học.' });
    const input = await loadSolverInput(yearId);
    const runs = await db.select().from(timetableRuns).where(eq(timetableRuns.schoolYearId, yearId));
    const entries = await db.select().from(timetableEntries).where(eq(timetableEntries.schoolYearId, yearId));

    await writeAudit(req, {
      schoolYearId: yearId,
      action: 'EXPORT_BACKUP',
      entityType: 'school_year',
      entityId: yearId,
      summary: `Xuất bản sao lưu dữ liệu năm học ${sy.code}`,
    });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="backup_${sy.code}.json"`);
    res.send(JSON.stringify({ exportedAt: new Date().toISOString(), schoolYear: sy, ...input, runs, entries }, null, 2));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể xuất bản sao lưu.' });
  }
});

// =========================================================================
// 13. USERS & RBAC + AUDIT LOGS
// =========================================================================
apiRouter.get('/users', requireRoles('admin', 'principal', 'vice_principal'), async (_req, res) => {
  try {
    const list = await db.select().from(users).orderBy(desc(users.id));
    res.json(list);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể tải danh sách tài khoản.' });
  }
});

apiRouter.patch('/users/:id', requireRoles('admin'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    fullName: z.string().min(1).max(120).optional(),
    role: z.enum(['admin', 'principal', 'vice_principal', 'scheduler', 'dept_head', 'teacher']).optional(),
    department: z.string().max(80).optional(),
    teacherCode: z.string().max(24).optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Dữ liệu phân quyền không hợp lệ.' });
  try {
    const [updated] = await db
      .update(users)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    await writeAudit(req, {
      action: 'UPDATE_USER_ROLE',
      entityType: 'user',
      entityId: id,
      summary: `Cập nhật phân quyền tài khoản ${updated.email} -> vai trò "${updated.role}"`,
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể cập nhật tài khoản.' });
  }
});

apiRouter.get('/audit-logs', requireRoles('admin', 'principal', 'vice_principal', 'scheduler'), async (req: AuthRequest, res) => {
  const yearId = req.query.yearId ? Number(req.query.yearId) : undefined;
  try {
    const logs = yearId
      ? await db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.schoolYearId, yearId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(200)
      : await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(200);
    res.json(logs);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Không thể tải nhật ký thao tác.' });
  }
});

// =========================================================================
// 14. INDEPENDENT FULL-SYSTEM BACKUP & RESTORE (ADMIN ONLY — 15 TABLES)
// =========================================================================
class BackupUploadError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function extractBackupPassphraseFromHeaders(req: AuthRequest): string | undefined {
  const b64 = req.header('x-backup-passphrase-b64');
  if (b64 && b64.trim().length > 0) {
    try {
      const decoded = Buffer.from(b64.trim(), 'base64').toString('utf8');
      return decoded.length > 0 ? decoded : undefined;
    } catch {
      return undefined;
    }
  }
  const raw = req.header('x-backup-passphrase');
  return raw && raw.length > 0 ? raw : undefined;
}

async function streamRequestToTempBackupFile(
  req: AuthRequest,
  maxBytes: number
): Promise<{ filePath: string; sizeBytes: number }> {
  const filePath = path.join(
    os.tmpdir(),
    `tkb_upload_${Date.now()}_${crypto.randomBytes(8).toString('hex')}.bin`
  );

  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    let settled = false;
    let headerChecked = false;
    const headerChunks: Buffer[] = [];
    let headerCollected = 0;

    const out = fs.createWriteStream(filePath, { mode: 0o600 });

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onReqError);
      req.removeListener('aborted', onAborted);
      out.destroy();
      fs.promises.unlink(filePath).catch(() => {});
      reject(err);
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;

      if (totalBytes > maxBytes) {
        req.pause();
        fail(
          new BackupUploadError(
            413,
            `Tệp sao lưu vượt quá giới hạn tải lên (${getMaxUploadMb()} MB). Vui lòng dùng CLI độc lập.`
          )
        );
        return;
      }

      if (!headerChecked) {
        headerChunks.push(buf);
        headerCollected += buf.length;
        if (headerCollected >= 4) {
          const head = Buffer.concat(headerChunks, headerCollected);
          headerChecked = true;
          if (!isEncryptedEnvelopeHeader(head) && !isGzipHeader(head)) {
            req.pause();
            fail(
              new BackupUploadError(
                400,
                'Định dạng tệp không hợp lệ. Chỉ chấp nhận tệp Portable Snapshot (.ndjson.gz) hoặc tệp mã hóa chuẩn TKB1 (.tkb.enc).'
              )
            );
            return;
          }
        }
      }

      if (!out.write(buf)) {
        req.pause();
        out.once('drain', () => {
          if (!settled) req.resume();
        });
      }
    };

    const onEnd = () => {
      if (settled) return;
      if (totalBytes === 0) {
        fail(new BackupUploadError(400, 'Tệp tải lên rỗng. Vui lòng chọn tệp sao lưu hợp lệ.'));
        return;
      }
      if (!headerChecked) {
        const head = Buffer.concat(headerChunks, headerCollected);
        if (!isEncryptedEnvelopeHeader(head) && !isGzipHeader(head)) {
          fail(
            new BackupUploadError(
              400,
              'Định dạng tệp không hợp lệ. Chỉ chấp nhận tệp .ndjson.gz hoặc .tkb.enc.'
            )
          );
          return;
        }
      }
      out.end();
    };

    const onReqError = (err: Error) => {
      fail(new BackupUploadError(400, `Lỗi đọc luồng tệp tải lên: ${err.message}`));
    };

    const onAborted = () => {
      fail(new BackupUploadError(499, 'Quá trình tải tệp lên đã bị hủy.'));
    };

    out.on('error', (err) => {
      fail(new BackupUploadError(500, `Lỗi ghi tệp tạm kiểm tra sao lưu: ${err.message}`));
    });

    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve({ filePath, sizeBytes: totalBytes });
    });

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onReqError);
    req.on('aborted', onAborted);
  });
}

apiRouter.get('/admin/backups/capabilities', requireRoles('admin'), async (_req: AuthRequest, res) => {
  try {
    const capabilities = await detectBackupCapabilities(createPool());
    res.json(capabilities);
  } catch (error) {
    console.error('Backup capabilities check failed:', error);
    res.status(500).json({ error: 'Không thể kiểm tra trạng thái hệ thống sao lưu.' });
  }
});

apiRouter.get('/admin/backups/history', requireRoles('admin'), async (_req: AuthRequest, res) => {
  try {
    const history = await db
      .select()
      .from(auditLogs)
      .where(inArray(auditLogs.action, [...BACKUP_AUDIT_ACTIONS]))
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);
    res.json(history);
  } catch (error) {
    console.error('Backup history query failed:', error);
    res.status(500).json({ error: 'Không thể tải lịch sử sao lưu.' });
  }
});

apiRouter.post('/admin/backups/export', requireRoles('admin'), async (req: AuthRequest, res) => {
  const schema = z
    .object({
      passphrase: z.string().optional(),
    })
    .strict();

  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Tham số xuất sao lưu không hợp lệ. Hệ thống không nhận thông tin kết nối cơ sở dữ liệu từ giao diện.',
    });
  }

  const rawPassphrase = parsed.data.passphrase?.trim() ? parsed.data.passphrase : undefined;
  if (rawPassphrase !== undefined && rawPassphrase.length < 8) {
    return res.status(400).json({
      error: 'Mật khẩu mã hóa phải có tối thiểu 8 ký tự.',
    });
  }

  try {
    const exported = await exportPortableBackupToFile({
      pool: createPool(),
      passphrase: rawPassphrase,
    });

    await writeAudit(req, {
      schoolYearId: null,
      action: 'BACKUP_EXPORT',
      entityType: BACKUP_AUDIT_ENTITY_TYPE,
      entityId: exported.manifest.backupId,
      summary: `Xuất bản sao lưu toàn hệ thống 15 bảng (${exported.manifest.totalRows} bản ghi${exported.manifest.encrypted ? ', mã hóa AES-256-GCM' : ''})`,
      details: {
        backupId: exported.manifest.backupId,
        format: exported.manifest.format,
        fileSizeBytes: exported.manifest.fileSizeBytes,
        fileSha256: exported.manifest.fileSha256,
        payloadSha256: exported.manifest.payloadSha256,
        encrypted: exported.manifest.encrypted,
        encryptionAlgorithm: exported.manifest.encryptionAlgorithm,
        tableCount: exported.manifest.tableCount,
        totalRows: exported.manifest.totalRows,
        rowCounts: exported.manifest.rowCounts,
        postgresVersion: exported.manifest.postgresVersion,
        schemaVersion: exported.manifest.schemaVersion,
        status: 'success',
      },
    });

    res.setHeader('Content-Type', exported.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
    res.setHeader('Content-Length', String(exported.manifest.fileSizeBytes));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Backup-Id', exported.manifest.backupId);
    res.setHeader('X-Backup-Sha256', exported.manifest.fileSha256);
    res.setHeader('X-Backup-Payload-Sha256', exported.manifest.payloadSha256);
    res.setHeader('X-Backup-Encrypted', String(exported.manifest.encrypted));

    let cleaned = false;
    const runCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      exported.cleanup().catch(() => {});
    };

    const readStream = fs.createReadStream(exported.filePath);
    readStream.once('error', (err) => {
      console.error('Backup download stream error:', err);
      runCleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Lỗi khi truyền tệp sao lưu về máy.' });
      } else {
        res.destroy();
      }
    });
    res.once('close', runCleanup);
    res.once('finish', runCleanup);
    readStream.pipe(res);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Không thể xuất bản sao lưu hệ thống.';
    console.error('Backup export failed:', message);
    await writeAudit(req, {
      schoolYearId: null,
      action: 'BACKUP_EXPORT',
      entityType: BACKUP_AUDIT_ENTITY_TYPE,
      summary: 'Xuất bản sao lưu toàn hệ thống thất bại',
      details: { status: 'failed', errorMessage: message },
    });
    const status = message.includes('Đang có một tiến trình sao lưu') ? 409 : 500;
    return res.status(status).json({ error: message });
  }
});

apiRouter.post('/admin/backups/verify', requireRoles('admin'), async (req: AuthRequest, res) => {
  let tempPath: string | null = null;
  try {
    const uploaded = await streamRequestToTempBackupFile(req, getMaxUploadBytes());
    tempPath = uploaded.filePath;
    const passphrase = extractBackupPassphraseFromHeaders(req);

    const result = await verifyPortableBackupFile({
      filePath: tempPath,
      passphrase,
      pool: createPool(),
    });

    await writeAudit(req, {
      schoolYearId: null,
      action: 'BACKUP_VERIFY',
      entityType: BACKUP_AUDIT_ENTITY_TYPE,
      summary: result.valid
        ? `Kiểm tra toàn vẹn bản sao lưu đạt (${result.tableCount} bảng, ${result.totalRows} bản ghi)`
        : `Kiểm tra toàn vẹn bản sao lưu không đạt (${result.errors.length} lỗi)`,
      details: {
        format: result.format,
        fileSizeBytes: result.fileSizeBytes,
        fileSha256: result.fileSha256,
        payloadSha256: result.payloadSha256,
        encrypted: result.encrypted,
        tableCount: result.tableCount,
        totalRows: result.totalRows,
        postgresVersion: result.postgresVersion,
        schemaVersion: result.schemaVersion,
        status: result.valid ? 'success' : 'failed',
      },
    });

    return res.json(result);
  } catch (error) {
    if (error instanceof BackupUploadError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    const message = error instanceof Error ? error.message : 'Không thể kiểm tra tệp sao lưu.';
    console.error('Backup verify failed:', message);
    return res.status(400).json({ error: message });
  } finally {
    if (tempPath) {
      await fs.promises.unlink(tempPath).catch(() => {});
    }
  }
});

apiRouter.post('/admin/backups/restore', requireRoles('admin'), async (req: AuthRequest, res) => {
  if (!isWebRestoreEnabled()) {
    return res.status(403).json({
      error:
        'Chức năng khôi phục qua giao diện web đang bị khóa (ALLOW_WEB_RESTORE != "true") để bảo vệ cơ sở dữ liệu vận hành. Vui lòng sử dụng công cụ CLI độc lập trên database thử nghiệm.',
    });
  }

  const confirmationPhrase = (req.header('x-restore-confirm') || '').trim();
  if (confirmationPhrase !== RESTORE_CONFIRMATION_PHRASE) {
    return res.status(400).json({
      error: `Thiếu hoặc sai mã xác nhận. Vui lòng nhập chính xác "${RESTORE_CONFIRMATION_PHRASE}".`,
    });
  }

  let tempPath: string | null = null;
  try {
    const uploaded = await streamRequestToTempBackupFile(req, getMaxUploadBytes());
    tempPath = uploaded.filePath;
    const passphrase = extractBackupPassphraseFromHeaders(req);

    const result = await restorePortableBackupFromFile({
      filePath: tempPath,
      passphrase,
      pool: createPool(),
      confirmationPhrase,
      allowCliMode: false,
    });

    await writeAudit(req, {
      schoolYearId: null,
      action: 'BACKUP_RESTORE',
      entityType: BACKUP_AUDIT_ENTITY_TYPE,
      summary: `Khôi phục toàn hệ thống thành công (${result.restoredTables} bảng, ${result.totalRows} bản ghi, ${result.sequencesVerified} sequences)`,
      details: {
        tableCount: result.restoredTables,
        totalRows: result.totalRows,
        rowCounts: result.rowCounts,
        fileSha256: result.fileSha256,
        payloadSha256: result.payloadSha256,
        sequencesVerified: result.sequencesVerified,
        foreignKeysCount: result.foreignKeysCount,
        indexesCount: result.indexesCount,
        rootAdminVerified: result.rootAdminVerified,
        status: 'success',
      },
    });

    return res.json(result);
  } catch (error) {
    if (error instanceof BackupUploadError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    const message = error instanceof Error ? error.message : 'Khôi phục cơ sở dữ liệu thất bại.';
    console.error('Backup restore failed:', message);
    await writeAudit(req, {
      schoolYearId: null,
      action: 'BACKUP_RESTORE',
      entityType: BACKUP_AUDIT_ENTITY_TYPE,
      summary: 'Khôi phục cơ sở dữ liệu thất bại (đã hủy toàn bộ giao dịch)',
      details: { status: 'failed', errorMessage: message },
    });
    const status = message.includes('Đang có một tiến trình khôi phục')
      ? 409
      : message.includes('không trống') || message.includes('đang chứa dữ liệu')
        ? 409
        : 400;
    return res.status(status).json({ error: message });
  } finally {
    if (tempPath) {
      await fs.promises.unlink(tempPath).catch(() => {});
    }
  }
});
