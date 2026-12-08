import ExcelJS from 'exceljs';
import type { SolverDiagnostics, TeacherDutyReduction } from '../db/schema.ts';
import {
  calculateTeacherQuotaBreakdown,
  getSuggestedBaseAndQuota,
  PRIMARY_STANDARD_QUOTA,
} from '../lib/quotaRules.ts';
import {
  buildHomeroomTeacherIdSet,
  formatShortTeacherName,
  isNonHomeroomTeacher,
  isSubjectTeacherGVBM,
} from '../lib/teacherFormat.ts';

interface ExportMeta {
  schoolYearName: string;
  runName?: string;
  versionNumber?: number;
  exportedAt: string;
}

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let base = (cleaned || 'Sheet').slice(0, 31).trim();
  if (!usedNames.has(base)) {
    usedNames.add(base);
    return base;
  }
  let idx = 2;
  while (idx < 999) {
    const suffix = ` (${idx})`;
    const candidate = `${base.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
    idx++;
  }
  return base;
}

function styleHeaderRow(row: ExcelJS.Row) {
  row.height = 24;
  row.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
}

function styleDataCell(cell: ExcelJS.Cell, align: 'left' | 'center' | 'right' = 'left', bgArgb?: string) {
  cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
  cell.alignment = { vertical: 'middle', horizontal: align, wrapText: true };
  if (bgArgb) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
  }
  cell.border = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };
}

export type TimetableExportScope =
  | 'school'
  | 'grade'
  | 'class'
  | 'teacher'
  | 'gvbm_teachers'
  | 'non_homeroom_teachers'
  | 'assignments'
  | 'gaps';

export async function generateTimetableWorkbook(params: {
  meta: ExportMeta;
  scope: TimetableExportScope;
  filterId?: number;
  gradeFilter?: number;
  classes: {
    id: number;
    code: string;
    name: string;
    grade: number;
    homeroomTeacherId?: number | null;
    homeroomRoomId?: number | null;
    homeroomTeacherName: string;
    homeroomRoomName: string;
    campusType?: string;
    satelliteRule?: {
      enabled?: boolean;
      weekParity?: 'all' | 'even' | 'odd';
      primarySubjectCode?: string;
      allowDoubleConsecutive?: boolean;
      consecutivePeriods?: number;
    } | null;
  }[];
  teachers: {
    id: number;
    code: string;
    fullName: string;
    department: string;
    position: string;
    roles: string[];
    baseQuotaPeriods?: number;
    quotaPeriods: number;
    dutyReductions?: TeacherDutyReduction[];
    assignedPeriods: number;
    otherDutyPeriods?: number;
  }[];
  subjects: { id: number; code: string; name: string; requiredRoomType?: string; colorHex?: string }[];
  rooms: { id: number; code: string; name: string }[];
  timeSlots: { id: number; dayOfWeek: number; session: string; periodNumber: number; startTime: string; endTime: string; isActive: boolean }[];
  entries: { classId: number; subjectId: number; teacherId: number; roomId: number | null; timeSlotId: number; isLocked: boolean }[];
  assignments: { teacherCode: string; teacherName: string; subjectName: string; classCode: string; periodsPerWeek: number; assignmentType: string }[];
  otherDuties?: {
    id: number;
    teacherId: number;
    teacherCode: string;
    teacherName: string;
    dutyName: string;
    equivalentPeriods: number;
    notes: string;
  }[];
  diagnostics?: SolverDiagnostics | null;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'TKB Primary Web';
  wb.created = new Date();
  const usedSheetNames = new Set<string>();

  const subjMap = new Map(params.subjects.map((s) => [s.id, s]));
  const teacherMap = new Map(params.teachers.map((t) => [t.id, t]));
  const classMap = new Map(params.classes.map((c) => [c.id, c]));
  const roomMap = new Map(params.rooms.map((r) => [r.id, r]));
  const homeroomTeacherIds = buildHomeroomTeacherIdSet(params.classes, params.teachers);
  const isSatParityPrimary = (
    cls?: (typeof params.classes)[number],
    subjCode?: string
  ): boolean => {
    if (
      !cls ||
      cls.campusType !== 'satellite' ||
      !cls.satelliteRule?.enabled ||
      !subjCode ||
      subjCode.trim().toUpperCase() !== (cls.satelliteRule.primarySubjectCode || 'TIN').trim().toUpperCase()
    ) {
      return false;
    }
    return cls.satelliteRule.weekParity === 'even' || cls.satelliteRule.weekParity === 'odd';
  };
  const getSatParityNote = (
    cls?: (typeof params.classes)[number],
    subjCode?: string,
    isFridayPm = false
  ): string => {
    if (
      !cls ||
      cls.campusType !== 'satellite' ||
      !cls.satelliteRule?.enabled ||
      !subjCode ||
      subjCode.trim().toUpperCase() !== (cls.satelliteRule.primarySubjectCode || 'TIN').trim().toUpperCase()
    ) {
      return '';
    }
    const consec = cls.satelliteRule.allowDoubleConsecutive
      ? Math.max(2, cls.satelliteRule.consecutivePeriods || 2)
      : 1;
    if (cls.satelliteRule.weekParity === 'even') {
      return isFridayPm
        ? `Dạy ${consec} tiết tuần chẵn · Học ${consec}t rồi về · Tuần lẻ nghỉ`
        : consec >= 2
        ? `Dạy ${consec} tiết tuần chẵn · Tuần lẻ nghỉ`
        : 'Dạy tuần chẵn · Tuần lẻ nghỉ';
    }
    if (cls.satelliteRule.weekParity === 'odd') {
      return isFridayPm
        ? `Dạy ${consec} tiết tuần lẻ · Học ${consec}t rồi về · Tuần chẵn nghỉ`
        : consec >= 2
        ? `Dạy ${consec} tiết tuần lẻ · Tuần chẵn nghỉ`
        : 'Dạy tuần lẻ · Tuần chẵn nghỉ';
    }
    return isFridayPm ? 'Chiều T6 · Học 2t rồi về' : 'Điểm chính';
  };

  const orderedSlots = [
    ...params.timeSlots
      .filter((s) => s.session === 'morning')
      .sort((a, b) => a.periodNumber - b.periodNumber),
  ];
  const morningPeriods = [1, 2, 3, 4];
  const afternoonPeriods = [1, 2, 3];
  const days = [2, 3, 4, 5, 6];
  // Xen kẽ 2 màu dịu giữa các thứ trong tuần: Thứ 2, 4, 6 (xanh nhạt) và Thứ 3, 5 (xanh ngọc nhạt)
  const getDayBandColor = (day: number): string =>
    day % 2 === 0 ? 'FFE8F1FB' : 'FFEBF7EE';
  const SAT_PARITY_BLOCK_BG = 'FFBAE6FD';

  const findSlot = (day: number, session: string, period: number) =>
    params.timeSlots.find(
      (s) => s.dayOfWeek === day && s.session === session && s.periodNumber === period
    );

  const addTitleBanner = (ws: ExcelJS.Worksheet, title: string, colSpan: number) => {
    ws.mergeCells(1, 1, 1, colSpan);
    const tCell = ws.getCell(1, 1);
    tCell.value = title;
    tCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF1E3A5F' } };
    tCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(1).height = 28;

    ws.mergeCells(2, 1, 2, colSpan);
    const subCell = ws.getCell(2, 1);
    subCell.value = `${params.meta.schoolYearName}${params.meta.runName ? `  |  Phương án: ${params.meta.runName} (v${params.meta.versionNumber || 1})` : ''}  |  Ngày xuất: ${params.meta.exportedAt}`;
    subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475569' } };
    subCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(2).height = 20;
    ws.addRow([]);
  };

  const renderTeacherScheduleSheet = (
    t: (typeof params.teachers)[number],
    sheetTitle: string,
    bannerHeading: string
  ) => {
    const ws = wb.addWorksheet(sanitizeSheetName(sheetTitle, usedSheetNames));
    addTitleBanner(ws, bannerHeading, 7);
    const header = ws.addRow(['Buổi', 'Tiết', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6']);
    styleHeaderRow(header);

    const gridCellMeta = new Map<
      string,
      { rowNumber: number; classId: number; subjectId: number; isSatHighlight: boolean }
    >();
    const satParityClassNames = new Set<string>();

    for (const sess of ['morning', 'afternoon'] as const) {
      const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
      for (const p of pList) {
        const sampleSl = findSlot(2, sess, p);
        const timeRange = sampleSl ? `\n${sampleSl.startTime}–${sampleSl.endTime}` : '';
        const vals: string[] = [sess === 'morning' ? 'Sáng' : 'Chiều', `Tiết ${p}${timeRange}`];
        const bgOverrides: (string | null)[] = [null, null];
        const boldFlags: boolean[] = [true, true];
        const cellEntriesByDay: { day: number; classId: number; subjectId: number; isSatHighlight: boolean }[] = [];

        for (const d of days) {
          const sl = findSlot(d, sess, p);
          const e = sl
            ? params.entries.find((en) => en.teacherId === t.id && en.timeSlotId === sl.id)
            : undefined;
          if (!sl || (!sl.isActive && !e)) {
            vals.push('Nghỉ');
            bgOverrides.push('FFF1F5F9');
            boldFlags.push(false);
            continue;
          }
          if (e) {
            const subj = subjMap.get(e.subjectId);
            const cls = classMap.get(e.classId);
            const r = e.roomId ? roomMap.get(e.roomId) : null;
            const isFallback = !sl.isActive;
            const isHrFallback = Boolean(
              subj?.requiredRoomType &&
                subj.requiredRoomType !== 'homeroom' &&
                cls?.homeroomRoomId &&
                e.roomId === cls.homeroomRoomId
            );
            const isSatBlock = isSatParityPrimary(cls, subj?.code) || isFallback;
            const parityNote = getSatParityNote(cls, subj?.code, isFallback);
            if (isSatBlock && cls?.name) satParityClassNames.add(cls.name);
            bgOverrides.push(isSatBlock ? SAT_PARITY_BLOCK_BG : null);
            boldFlags.push(isSatBlock);
            cellEntriesByDay.push({
              day: d,
              classId: e.classId,
              subjectId: e.subjectId,
              isSatHighlight: isSatBlock,
            });
            vals.push(
              `${cls?.name || ''} – ${subj?.name || ''}${r ? `\nPhòng ${r.code}` : ''}${
                isHrFallback ? ' (Phòng GVCN)' : ''
              }${parityNote ? `\n(${parityNote})` : ''}`
            );
          } else {
            vals.push('');
            bgOverrides.push(null);
            boldFlags.push(false);
          }
        }
        const row = ws.addRow(vals);
        row.height = bgOverrides.some((bg) => bg === SAT_PARITY_BLOCK_BG) ? 42 : 34;
        row.eachCell((cell, colIdx) => {
          const dayColor = colIdx >= 3 ? getDayBandColor(days[colIdx - 3]) : 'FFF8FAFC';
          const bg = bgOverrides[colIdx - 1] || dayColor;
          styleDataCell(cell, 'center', bg);
          if (boldFlags[colIdx - 1]) {
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
          }
        });
        for (const item of cellEntriesByDay) {
          gridCellMeta.set(`${item.day}:${sess}:${p}`, {
            rowNumber: row.number,
            classId: item.classId,
            subjectId: item.subjectId,
            isSatHighlight: item.isSatHighlight,
          });
        }
      }
    }

    // Gộp ô theo chiều dọc cho các khối 2 tiết liên tiếp (Tiết 1–2 tuần chẵn/lẻ) giống mẫu
    for (let dIdx = 0; dIdx < days.length; dIdx++) {
      const d = days[dIdx];
      const colIdx = 3 + dIdx;
      for (const sess of ['morning', 'afternoon'] as const) {
        const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
        let runStartIdx = 0;
        while (runStartIdx < pList.length) {
          const mStart = gridCellMeta.get(`${d}:${sess}:${pList[runStartIdx]}`);
          if (!mStart || !mStart.isSatHighlight) {
            runStartIdx++;
            continue;
          }
          let runEndIdx = runStartIdx;
          while (runEndIdx + 1 < pList.length) {
            const mNext = gridCellMeta.get(`${d}:${sess}:${pList[runEndIdx + 1]}`);
            if (
              mNext &&
              mNext.isSatHighlight &&
              mNext.classId === mStart.classId &&
              mNext.subjectId === mStart.subjectId &&
              mNext.rowNumber === gridCellMeta.get(`${d}:${sess}:${pList[runEndIdx]}`)!.rowNumber + 1
            ) {
              runEndIdx++;
            } else {
              break;
            }
          }
          if (runEndIdx > runStartIdx) {
            const mEnd = gridCellMeta.get(`${d}:${sess}:${pList[runEndIdx]}`)!;
            ws.mergeCells(mStart.rowNumber, colIdx, mEnd.rowNumber, colIdx);
            const mergedCell = ws.getCell(mStart.rowNumber, colIdx);
            mergedCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
          }
          runStartIdx = runEndIdx + 1;
        }
      }
    }

    // Dòng tổng hợp cuối bảng giống mẫu TKB của giáo viên
    const tDuties = (params.otherDuties || []).filter((d) => d.teacherId === t.id);
    const footerParts = [`Tổng số tiết thực dạy theo phân công: ${t.assignedPeriods} tiết/tuần`];
    if (tDuties.length > 0) {
      footerParts.push(
        `Nhiệm vụ khác: ${tDuties.map((d) => `${d.dutyName} (${d.equivalentPeriods} tiết)`).join(', ')}`
      );
    }
    if (satParityClassNames.size > 0) {
      footerParts.push(
        `Khối xanh: Dạy 2 tiết tuần chẵn (hoặc tuần lẻ theo quy định) – Tuần còn lại nghỉ (${Array.from(satParityClassNames).join(', ')})`
      );
    }
    const footerRow = ws.addRow([footerParts.join('  |  ')]);
    ws.mergeCells(footerRow.number, 1, footerRow.number, 7);
    footerRow.height = 24;
    const footerCell = ws.getCell(footerRow.number, 1);
    footerCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A5F' } };
    footerCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    footerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    footerCell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };

    ws.getColumn(1).width = 11;
    ws.getColumn(2).width = 14;
    for (let i = 3; i <= 7; i++) ws.getColumn(i).width = 25;
  };

  if (params.scope === 'class' || params.scope === 'school' || params.scope === 'grade') {
    const targetClasses =
      params.scope === 'class' && params.filterId
        ? params.classes.filter((c) => c.id === params.filterId)
        : params.scope === 'grade' && params.gradeFilter
        ? params.classes.filter((c) => c.grade === params.gradeFilter)
        : params.classes;

    if (params.scope === 'school' || params.scope === 'grade') {
      const masterName =
        params.scope === 'grade' && params.gradeFilter
          ? `TKB Khối ${params.gradeFilter}`
          : 'TKB Toàn trường';
      const masterTitle =
        params.scope === 'grade' && params.gradeFilter
          ? `THỜI KHÓA BIỂU CHUNG KHỐI ${params.gradeFilter}`
          : 'THỜI KHÓA BIỂU TOÀN TRƯỜNG TIỂU HỌC';
      const ws = wb.addWorksheet(sanitizeSheetName(masterName, usedSheetNames));
      const totalCols = 3 + targetClasses.length;
      addTitleBanner(ws, masterTitle, totalCols);

      const header = ws.addRow(['Thứ', 'Buổi', 'Tiết', ...targetClasses.map((c) => c.code)]);
      styleHeaderRow(header);

      for (const day of days) {
        for (const sess of ['morning', 'afternoon'] as const) {
          const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
          for (const p of pList) {
            const sl = findSlot(day, sess, p);
            if (!sl) continue;
            const hasAnyEntry = params.entries.some((en) => en.timeSlotId === sl.id);
            if (!sl.isActive && !hasAnyEntry) continue;
            const rowVals: (string | number)[] = [
              `Thứ ${day}`,
              sess === 'morning' ? 'Sáng' : 'Chiều',
              !sl.isActive
                ? `Tiết ${p} (${sl.startTime}–${sl.endTime})\n(Dự phòng C6)`
                : `Tiết ${p}\n${sl.startTime}–${sl.endTime}`,
            ];
            const satBlockCols: boolean[] = [false, false, false];
            for (const c of targetClasses) {
              const e = params.entries.find((en) => en.classId === c.id && en.timeSlotId === sl.id);
              if (e) {
                const subj = subjMap.get(e.subjectId);
                const t = teacherMap.get(e.teacherId);
                const shortTeacherName = formatShortTeacherName(t?.fullName);
                const isHrFallback = Boolean(
                  subj?.requiredRoomType &&
                    subj.requiredRoomType !== 'homeroom' &&
                    c.homeroomRoomId &&
                    e.roomId === c.homeroomRoomId
                );
                const isSatBlock = isSatParityPrimary(c, subj?.code) || !sl.isActive;
                satBlockCols.push(isSatBlock);
                const parityNote = getSatParityNote(c, subj?.code, !sl.isActive);
                rowVals.push(
                  `${subj?.name || ''}${shortTeacherName ? `\n${shortTeacherName}` : ''}${
                    isHrFallback ? '\n[Phòng GVCN]' : ''
                  }${parityNote ? `\n[${parityNote}]` : ''}`
                );
              } else {
                rowVals.push('');
                satBlockCols.push(false);
              }
            }
            const row = ws.addRow(rowVals);
            row.height = !sl.isActive || satBlockCols.some(Boolean) ? 44 : 32;
            const dayBg = getDayBandColor(day);
            row.eachCell((cell, colIdx) => {
              const isSatCell = satBlockCols[colIdx - 1];
              styleDataCell(
                cell,
                'center',
                isSatCell && cell.value ? SAT_PARITY_BLOCK_BG : dayBg
              );
              if (isSatCell && cell.value) {
                cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
              }
            });
          }
        }
      }
      ws.getColumn(1).width = 10;
      ws.getColumn(2).width = 10;
      ws.getColumn(3).width = 14;
      for (let i = 4; i <= totalCols; i++) ws.getColumn(i).width = 18;
    }

    for (const cls of targetClasses) {
      const ws = wb.addWorksheet(sanitizeSheetName(`Lớp ${cls.code}`, usedSheetNames));
      addTitleBanner(
        ws,
        `THỜI KHÓA BIỂU ${cls.name.toUpperCase()} – GVCN: ${cls.homeroomTeacherName} – PHÒNG: ${cls.homeroomRoomName}`,
        7
      );
      const header = ws.addRow(['Buổi', 'Tiết', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6']);
      styleHeaderRow(header);

      const clsCellMeta = new Map<
        string,
        { rowNumber: number; subjectId: number; teacherId: number; isSatHighlight: boolean }
      >();

      for (const sess of ['morning', 'afternoon'] as const) {
        const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
        for (const p of pList) {
          const sampleSl = findSlot(2, sess, p);
          const timeRange = sampleSl ? `\n${sampleSl.startTime}–${sampleSl.endTime}` : '';
          const vals: string[] = [sess === 'morning' ? 'Sáng' : 'Chiều', `Tiết ${p}${timeRange}`];
          const bgOverrides: (string | null)[] = [null, null];
          const boldFlags: boolean[] = [true, true];
          const cellEntriesByDay: { day: number; subjectId: number; teacherId: number; isSatHighlight: boolean }[] = [];

          for (const d of days) {
            const sl = findSlot(d, sess, p);
            const e = sl
              ? params.entries.find((en) => en.classId === cls.id && en.timeSlotId === sl.id)
              : undefined;
            if (!sl || (!sl.isActive && !e)) {
              vals.push('Nghỉ');
              bgOverrides.push('FFF1F5F9');
              boldFlags.push(false);
              continue;
            }
            if (e) {
              const subj = subjMap.get(e.subjectId);
              const t = teacherMap.get(e.teacherId);
              const r = e.roomId ? roomMap.get(e.roomId) : null;
              const isFallback = !sl.isActive;
              const isHrFallback = Boolean(
                subj?.requiredRoomType &&
                  subj.requiredRoomType !== 'homeroom' &&
                  cls.homeroomRoomId &&
                  e.roomId === cls.homeroomRoomId
              );
              const isSatBlock = isSatParityPrimary(cls, subj?.code) || isFallback;
              const parityNote = getSatParityNote(cls, subj?.code, isFallback);
              bgOverrides.push(isSatBlock ? SAT_PARITY_BLOCK_BG : null);
              boldFlags.push(isSatBlock);
              cellEntriesByDay.push({
                day: d,
                subjectId: e.subjectId,
                teacherId: e.teacherId,
                isSatHighlight: isSatBlock,
              });
              vals.push(
                `${subj?.name || ''}\n${t?.fullName || ''}${r ? ` · ${r.code}` : ''}${
                  isHrFallback ? '\n(Dạy tại phòng GVCN)' : ''
                }${parityNote ? `\n(${parityNote})` : ''}`
              );
            } else {
              vals.push('');
              bgOverrides.push(null);
              boldFlags.push(false);
            }
          }
          const row = ws.addRow(vals);
          row.height = bgOverrides.some((bg) => bg === SAT_PARITY_BLOCK_BG) ? 44 : 36;
          row.eachCell((cell, colIdx) => {
            const dayColor = colIdx >= 3 ? getDayBandColor(days[colIdx - 3]) : 'FFF8FAFC';
            const bg = bgOverrides[colIdx - 1] || dayColor;
            styleDataCell(cell, 'center', bg);
            if (boldFlags[colIdx - 1]) {
              cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
            }
          });
          for (const item of cellEntriesByDay) {
            clsCellMeta.set(`${item.day}:${sess}:${p}`, {
              rowNumber: row.number,
              subjectId: item.subjectId,
              teacherId: item.teacherId,
              isSatHighlight: item.isSatHighlight,
            });
          }
        }
      }

      for (let dIdx = 0; dIdx < days.length; dIdx++) {
        const d = days[dIdx];
        const colIdx = 3 + dIdx;
        for (const sess of ['morning', 'afternoon'] as const) {
          const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
          let runStartIdx = 0;
          while (runStartIdx < pList.length) {
            const mStart = clsCellMeta.get(`${d}:${sess}:${pList[runStartIdx]}`);
            if (!mStart || !mStart.isSatHighlight) {
              runStartIdx++;
              continue;
            }
            let runEndIdx = runStartIdx;
            while (runEndIdx + 1 < pList.length) {
              const mNext = clsCellMeta.get(`${d}:${sess}:${pList[runEndIdx + 1]}`);
              if (
                mNext &&
                mNext.isSatHighlight &&
                mNext.subjectId === mStart.subjectId &&
                mNext.teacherId === mStart.teacherId &&
                mNext.rowNumber === clsCellMeta.get(`${d}:${sess}:${pList[runEndIdx]}`)!.rowNumber + 1
              ) {
                runEndIdx++;
              } else {
                break;
              }
            }
            if (runEndIdx > runStartIdx) {
              const mEnd = clsCellMeta.get(`${d}:${sess}:${pList[runEndIdx]}`)!;
              ws.mergeCells(mStart.rowNumber, colIdx, mEnd.rowNumber, colIdx);
              const mergedCell = ws.getCell(mStart.rowNumber, colIdx);
              mergedCell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            }
            runStartIdx = runEndIdx + 1;
          }
        }
      }

      ws.getColumn(1).width = 11;
      ws.getColumn(2).width = 14;
      for (let i = 3; i <= 7; i++) ws.getColumn(i).width = 25;
    }
  } else if (params.scope === 'teacher') {
    const targetTeachers = params.filterId
      ? params.teachers.filter((t) => t.id === params.filterId)
      : params.teachers;

    for (const t of targetTeachers) {
      renderTeacherScheduleSheet(
        t,
        `${t.code} - ${formatShortTeacherName(t.fullName)}`,
        `THỜI KHÓA BIỂU GIÁO VIÊN: ${t.fullName.toUpperCase()} (${t.code}) – ${t.department}`
      );
    }
  } else if (params.scope === 'gvbm_teachers') {
    const gvbmTeachers = params.teachers.filter((t) =>
      isSubjectTeacherGVBM(t, homeroomTeacherIds)
    );
    const targetTeachers = params.filterId
      ? gvbmTeachers.filter((t) => t.id === params.filterId)
      : gvbmTeachers;

    if (targetTeachers.length === 0) {
      const ws = wb.addWorksheet(sanitizeSheetName('GVBM', usedSheetNames));
      addTitleBanner(ws, 'THỜI KHÓA BIỂU RIÊNG TỪNG GIÁO VIÊN BỘ MÔN', 5);
      ws.addRow(['Chưa có giáo viên bộ môn nào trong danh sách năm học này.']);
    } else {
      for (const t of targetTeachers) {
        renderTeacherScheduleSheet(
          t,
          `${t.code} - ${formatShortTeacherName(t.fullName)}`,
          `THỜI KHÓA BIỂU GIÁO VIÊN BỘ MÔN: ${t.fullName.toUpperCase()} (${t.code}) – ${t.department}`
        );
      }
    }
  } else if (params.scope === 'non_homeroom_teachers') {
    const nonHomeroomTeachers = params.teachers.filter((t) =>
      isNonHomeroomTeacher(t, homeroomTeacherIds)
    );
    const ws = wb.addWorksheet(sanitizeSheetName('TKB Chung GV (Tru GVCN)', usedSheetNames));
    const totalCols = Math.max(4, 3 + nonHomeroomTeachers.length);
    addTitleBanner(ws, 'THỜI KHÓA BIỂU CHUNG TOÀN THỂ GIÁO VIÊN (TRỪ GIÁO VIÊN CHỦ NHIỆM)', totalCols);

    if (nonHomeroomTeachers.length === 0) {
      ws.addRow(['Chưa có giáo viên không chủ nhiệm nào trong danh sách năm học này.']);
    } else {
      const header = ws.addRow([
        'Thứ',
        'Buổi',
        'Tiết',
        ...nonHomeroomTeachers.map((t) => `${t.fullName}\n(${t.position})`),
      ]);
      header.height = 34;
      header.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
      });

      for (const day of days) {
        for (const sess of ['morning', 'afternoon'] as const) {
          const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
          for (const p of pList) {
            const sl = findSlot(day, sess, p);
            if (!sl) continue;
            const hasAnyEntry = params.entries.some(
              (en) =>
                en.timeSlotId === sl.id &&
                nonHomeroomTeachers.some((t) => t.id === en.teacherId)
            );
            if (!sl.isActive && !hasAnyEntry) continue;

            const rowVals: (string | number)[] = [
              `Thứ ${day}`,
              sess === 'morning' ? 'Sáng' : 'Chiều',
              !sl.isActive
                ? `Tiết ${p} (${sl.startTime}–${sl.endTime})\n(Dự phòng C6)`
                : `Tiết ${p}\n${sl.startTime}–${sl.endTime}`,
            ];
            const satBlockCols: boolean[] = [false, false, false];
            for (const t of nonHomeroomTeachers) {
              const e = params.entries.find(
                (en) => en.teacherId === t.id && en.timeSlotId === sl.id
              );
              if (e) {
                const subj = subjMap.get(e.subjectId);
                const cls = classMap.get(e.classId);
                const r = e.roomId ? roomMap.get(e.roomId) : null;
                const isHrFallback = Boolean(
                  subj?.requiredRoomType &&
                    subj.requiredRoomType !== 'homeroom' &&
                    cls?.homeroomRoomId &&
                    e.roomId === cls.homeroomRoomId
                );
                const isSatBlock = isSatParityPrimary(cls, subj?.code) || !sl.isActive;
                satBlockCols.push(isSatBlock);
                const parityNote = getSatParityNote(cls, subj?.code, !sl.isActive);
                rowVals.push(
                  `${cls?.code || ''} · ${subj?.name || ''}${r ? `\n${r.code}` : ''}${
                    isHrFallback ? ' [Phòng GVCN]' : ''
                  }${parityNote ? `\n[${parityNote}]` : ''}`
                );
              } else {
                rowVals.push('');
                satBlockCols.push(false);
              }
            }
            const row = ws.addRow(rowVals);
            row.height = !sl.isActive || satBlockCols.some(Boolean) ? 44 : 34;
            const dayBg = getDayBandColor(day);
            row.eachCell((cell, colIdx) => {
              const isSatCell = satBlockCols[colIdx - 1];
              styleDataCell(
                cell,
                'center',
                isSatCell && cell.value ? SAT_PARITY_BLOCK_BG : dayBg
              );
              if (isSatCell && cell.value) {
                cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
              }
            });
          }
        }
      }
      ws.getColumn(1).width = 10;
      ws.getColumn(2).width = 10;
      ws.getColumn(3).width = 14;
      for (let i = 4; i <= totalCols; i++) ws.getColumn(i).width = 22;
    }
  } else if (params.scope === 'assignments') {
    const ws = wb.addWorksheet('Bảng phân công chuyên môn');
    addTitleBanner(ws, 'BẢNG PHÂN CÔNG CHUYÊN MÔN & TỔNG TIẾT GIÁO VIÊN', 6);
    const header = ws.addRow(['Mã GV', 'Họ và tên', 'Môn học', 'Lớp', 'Số tiết/tuần', 'Loại phân công']);
    styleHeaderRow(header);
    for (const a of params.assignments) {
      const row = ws.addRow([
        a.teacherCode,
        a.teacherName,
        a.subjectName,
        a.classCode,
        a.periodsPerWeek,
        a.assignmentType,
      ]);
      row.height = 22;
      row.eachCell((cell, idx) => styleDataCell(cell, idx === 5 ? 'right' : idx === 1 || idx === 4 ? 'center' : 'left'));
    }
    ws.getColumn(1).width = 12;
    ws.getColumn(2).width = 26;
    ws.getColumn(3).width = 24;
    ws.getColumn(4).width = 12;
    ws.getColumn(5).width = 14;
    ws.getColumn(6).width = 18;

    const dutiesByTeacher = new Map<number, NonNullable<typeof params.otherDuties>>();
    for (const d of params.otherDuties || []) {
      const list = dutiesByTeacher.get(d.teacherId) || [];
      list.push(d);
      dutiesByTeacher.set(d.teacherId, list);
    }

    const wsSum = wb.addWorksheet('Tổng tiết theo Giáo viên');
    addTitleBanner(wsSum, 'TỔNG HỢP SỐ TIẾT GIẢNG DẠY, NHIỆM VỤ KHÁC & ĐỊNH MỨC GIÁO VIÊN', 12);
    const h2 = wsSum.addRow([
      'Mã GV',
      'Họ và tên',
      'Tổ chuyên môn',
      'Chức vụ',
      'Tiết chuẩn',
      'Chi tiết giảm tiết (Bộ GD&ĐT + BGH)',
      'Định mức thực dạy',
      'Thực dạy (TKB)',
      'Nhiệm vụ khác bù tiết & Ghi chú',
      'Tiết NV khác',
      'Tổng quy đổi',
      'Chênh lệch',
    ]);
    styleHeaderRow(h2);
    for (const t of params.teachers) {
      const breakdown = calculateTeacherQuotaBreakdown({
        roles: t.roles,
        position: t.position,
        baseQuotaPeriods: t.baseQuotaPeriods ?? PRIMARY_STANDARD_QUOTA,
        dutyReductions: t.dutyReductions ?? [],
      });
      const reductionLabels = [
        ...breakdown.statutoryItems.map((i) => `${i.label} (-${i.periodsReduced}t)`),
        ...breakdown.customItems.map((i) => `${i.title} (-${i.periodsReduced}t)`),
      ];
      const tDuties = dutiesByTeacher.get(t.id) || [];
      const dutySummaryText =
        tDuties.length > 0
          ? tDuties
              .map((d) => `${d.dutyName} (+${d.equivalentPeriods}t)${d.notes ? ` — ${d.notes}` : ''}`)
              .join('; ')
          : 'Không';
      const otherDutyPeriods =
        t.otherDutyPeriods ?? tDuties.reduce((sum, d) => sum + d.equivalentPeriods, 0);
      const totalPeriods = t.assignedPeriods + otherDutyPeriods;
      const r = wsSum.addRow([
        t.code,
        t.fullName,
        t.department,
        t.position,
        breakdown.baseQuota,
        reductionLabels.length > 0 ? reductionLabels.join('; ') : 'Không',
        t.quotaPeriods,
        t.assignedPeriods,
        dutySummaryText,
        otherDutyPeriods,
        totalPeriods,
        totalPeriods - t.quotaPeriods,
      ]);
      r.height = tDuties.length > 1 ? 34 : 24;
      r.eachCell((cell, idx) =>
        styleDataCell(
          cell,
          idx === 5 || idx === 7 || idx === 8 || idx >= 10 ? 'right' : idx === 1 ? 'center' : 'left'
        )
      );
    }
    [12, 26, 20, 18, 12, 34, 15, 14, 38, 13, 14, 13].forEach((w, i) => (wsSum.getColumn(i + 1).width = w));

    const wsDuties = wb.addWorksheet('Phân công nhiệm vụ khác');
    addTitleBanner(wsDuties, 'BẢNG PHÂN CÔNG NHIỆM VỤ KHÁC BÙ TIẾT THIẾU & GHI CHÚ', 6);
    const h3 = wsDuties.addRow([
      'Mã GV',
      'Họ và tên',
      'Định mức / Đã dạy',
      'Nhiệm vụ khác được BGH phân công',
      'Số tiết quy đổi/tuần',
      'Ghi chú',
    ]);
    styleHeaderRow(h3);
    const allDuties = params.otherDuties || [];
    if (allDuties.length === 0) {
      const emptyRow = wsDuties.addRow(['—', 'Chưa có phân công nhiệm vụ khác', '—', '—', 0, '—']);
      emptyRow.height = 24;
      emptyRow.eachCell((cell, idx) => styleDataCell(cell, idx === 5 ? 'right' : 'left'));
    } else {
      for (const d of allDuties) {
        const t = teacherMap.get(d.teacherId);
        const r = wsDuties.addRow([
          d.teacherCode || t?.code || '',
          d.teacherName || t?.fullName || '',
          t ? `${t.assignedPeriods}/${t.quotaPeriods} tiết` : '—',
          d.dutyName,
          d.equivalentPeriods,
          d.notes || '',
        ]);
        r.height = 24;
        r.eachCell((cell, idx) =>
          styleDataCell(cell, idx === 5 ? 'right' : idx === 1 || idx === 3 ? 'center' : 'left')
        );
      }
    }
    [12, 26, 18, 34, 18, 42].forEach((w, i) => (wsDuties.getColumn(i + 1).width = w));
  } else if (params.scope === 'gaps') {
    const ws = wb.addWorksheet('Báo cáo tiết trống & Ưu tiên');
    addTitleBanner(ws, 'BÁO CÁO TIẾT TRỐNG GIÁO VIÊN VÀ MỨC ĐỘ ĐẠT ƯU TIÊN MỀM', 5);
    const h1 = ws.addRow(['Mã GV', 'Họ và tên', 'Số tiết trống xen giữa', 'Chi tiết khung giờ trống', 'Đánh giá']);
    styleHeaderRow(h1);
    const gaps = params.diagnostics?.teacherGaps || [];
    for (const g of gaps) {
      const r = ws.addRow([
        g.teacherCode,
        g.teacherName,
        g.gapCount,
        g.details.join('; ') || 'Không có tiết trống xen giữa',
        g.gapCount === 0 ? 'Tối ưu' : g.gapCount <= 2 ? 'Chấp nhận được' : 'Cần tối ưu thêm',
      ]);
      r.height = 24;
      r.eachCell((cell, idx) => styleDataCell(cell, idx === 3 ? 'right' : idx === 1 ? 'center' : 'left'));
    }
    [12, 26, 20, 48, 18].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  }

  // Avoid unused var warning
  void orderedSlots;
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

interface TemplateGuideTable {
  heading: string;
  headers: [string, string, string, string];
  rows: [string, string, string, string][];
  centerFirstCol?: boolean;
}

interface TemplateSchemaDef {
  filename: string;
  title: string;
  columns: string[];
  sampleRows: (string | number)[][];
  guideIntro: string[];
  guideColumns: [string, string, string, string][];
  guideExtraTables?: TemplateGuideTable[];
}

export const EXCEL_TEMPLATE_SCHEMAS: Record<string, TemplateSchemaDef> = {
  '01_DanhSach_GiaoVien': {
    filename: '01_DanhSach_GiaoVien.xlsx',
    title: 'Danh sách Giáo viên (mỗi người 1 mã duy nhất)',
    columns: [
      'MaGV',
      'HoTen',
      'ToChuyenMon',
      'ChucVu',
      'VaiTro',
      'MonNangLuc',
      'DinhMucTiet',
      'ToiDaLienTiep',
      'NguyenVong',
      'TrangThai',
    ],
    sampleRows: [
      ['GV29', 'Nguyễn Thị Hồng Hạnh', 'Tổ Khối 1', 'Tổ trưởng', 'GVCN,TT', 'TV,TOAN,DD,TNXH,HDTN', 17, 3, '', 'active'],
      ['GV30', 'Trần Quốc Huy', 'Tổ Chuyên biệt', 'Tổng phụ trách Đội', 'GVBM,TPT', 'GDTC,HDTN', 10, 3, 'Ưu tiên buổi sáng Thứ 2', 'active'],
      ['GV31', 'Phạm Thị Ngọc Lan', 'Ban giám hiệu', 'Phó Hiệu trưởng', 'HP,GVBM', 'DD', 4, 2, 'Phó Hiệu trưởng dạy Đạo đức', 'active'],
      ['GV32', 'Lê Văn Minh', 'Ban giám hiệu', 'Hiệu trưởng', 'HT', 'DD', 2, 2, 'Hiệu trưởng dạy 2 tiết/tuần', 'active'],
      ['GV33', 'Hoàng Thị Mai', 'Tổ Khối 2', 'Tổ phó', 'GVCN,TP', 'TV,TOAN,DD,TNXH,HDTN', 19, 3, '', 'active'],
    ],
    guideIntro: [
      '1. Nhập dữ liệu tại sheet "DuLieu", giữ nguyên dòng tiêu đề ở dòng 1 và xóa các dòng ví dụ mẫu trước khi tải lên.',
      '2. Mỗi giáo viên chỉ có 01 mã duy nhất trong năm học (kể cả khi kiêm nhiệm nhiều vai trò hay dạy nhiều môn).',
      '3. Định mức chuẩn Tiểu học (Bộ GD&ĐT): 24 tiết/tuần; GVCN giảm 4 tiết, Tổ trưởng giảm 3 tiết, Tổ phó giảm 1 tiết. Nhiệm vụ giảm tiết riêng của trường do Ban giám hiệu thiết lập trên phần mềm.',
    ],
    guideColumns: [
      ['MaGV (hoặc Mã GV)', 'Có', 'Mã giáo viên duy nhất trong năm học (tối đa 24 ký tự, viết liền không dấu)', 'GV29'],
      ['HoTen (hoặc Họ và tên)', 'Có', 'Họ và tên đầy đủ tiếng Việt có dấu (tối đa 120 ký tự)', 'Nguyễn Thị Hồng Hạnh'],
      ['ToChuyenMon (hoặc Tổ chuyên môn)', 'Không', 'Tên tổ chuyên môn (mặc định: Tổ Chuyên biệt)', 'Tổ Khối 1'],
      ['ChucVu (hoặc Chức vụ)', 'Không', 'Giáo viên, Tổ trưởng, Tổ phó, Tổng phụ trách Đội, Phó Hiệu trưởng...', 'Giáo viên'],
      ['VaiTro (hoặc Vai trò)', 'Không', 'Phân cách dấu phẩy. Hỗ trợ mã: GVCN, GVBM, Kiêm nhiệm, TPT, HP, HT, TT, TP, BGH', 'GVCN,TT hoặc GVBM,TPT'],
      ['MonNangLuc (hoặc Môn năng lực)', 'Không', 'Danh sách mã môn phân cách dấu phẩy: TV, TOAN, TA, TIN, GDTC, AN, MT, DD...', 'TA,TIN'],
      ['DinhMucTiet (hoặc Định mức tiết)', 'Không', 'Số nguyên 0–35. Nếu để trống, hệ thống tự tính theo chuẩn Bộ GD&ĐT (24 tiết − giảm trừ chức vụ).', '20 hoặc để trống'],
      ['ToiDaLienTiep (hoặc Tối đa liên tiếp)', 'Không', 'Số nguyên 1–4 (mặc định: 4; mỗi GV dạy tối đa 7 tiết/ngày gồm 4 tiết sáng và 3 tiết chiều)', '4'],
      ['NguyenVong (hoặc Nguyện vọng)', 'Không', 'Ghi chú nguyện vọng lịch giảng dạy', 'Ưu tiên sáng Thứ 2'],
      ['TrangThai (hoặc Trạng thái)', 'Không', 'active (Đang dạy) hoặc inactive (Nghỉ/Ngừng dạy)', 'active'],
    ],
    guideExtraTables: [
      {
        heading: 'BẢNG MÃ VAI TRÒ CHUẨN (CỘT VaiTro)',
        headers: ['Mã vai trò', 'Bắt buộc', 'Tên vai trò tương ứng', 'Ghi chú'],
        centerFirstCol: true,
        rows: [
          ['GVCN', 'Tùy chọn', 'Giáo viên chủ nhiệm', 'Giảm 4 tiết/tuần; ghép nhiều vai trò bằng dấu phẩy (VD: GVCN,TT)'],
          ['GVBM', 'Tùy chọn', 'Giáo viên bộ môn', 'Mặc định nếu để trống cột VaiTro'],
          ['Kiêm nhiệm', 'Tùy chọn', 'Kiêm nhiệm', 'Dạy thêm môn khác ngoài chuyên môn chính'],
          ['TPT', 'Tùy chọn', 'Giáo viên Tổng phụ trách', 'Tự động chuẩn hóa thành "Tổng phụ trách"'],
          ['HP', 'Tùy chọn', 'Hiệu phó', 'Phó Hiệu trưởng tham gia giảng dạy'],
          ['HT', 'Tùy chọn', 'Hiệu trưởng', 'Hiệu trưởng tham gia giảng dạy'],
          ['TT', 'Tùy chọn', 'Tổ trưởng', 'Tổ trưởng chuyên môn (giảm 3 tiết/tuần)'],
          ['TP', 'Tùy chọn', 'Tổ phó', 'Tổ phó chuyên môn (giảm 1 tiết/tuần)'],
          ['BGH', 'Tùy chọn', 'Ban giám hiệu', 'Vai trò chung Ban giám hiệu'],
        ],
      },
    ],
  },
  '02_DanhSach_Lop': {
    filename: '02_DanhSach_Lop.xlsx',
    title: 'Danh sách Lớp học (Khối 1 – Khối 5)',
    columns: [
      'MaLop',
      'TenLop',
      'Khoi',
      'SiSo',
      'MaGVCN',
      'MaPhongGVCN',
      'LoaiDiemTruong',
      'TenDiemTruong',
      'GhiChu',
    ],
    sampleRows: [
      ['1A', 'Lớp 1A', 1, 35, 'GV01', 'P101', 'main', 'Điểm chính', ''],
      ['3E', 'Lớp 3E', 3, 28, 'GV09', 'PL1-P01', 'satellite', 'Điểm lẻ Thôn 2', 'Điểm lẻ ra điểm chính học Tin học tuần chẵn'],
      ['5A', 'Lớp 5A', 5, 38, 'GV14', 'P302', 'main', 'Điểm chính', ''],
    ],
    guideIntro: [
      '1. Nhập danh sách Lớp học tại sheet "DuLieu" (giữ dòng tiêu đề ở dòng 1, xóa các dòng mẫu trước khi tải lên).',
      '2. Nên nhập Danh sách Phòng học (07) và Danh sách Giáo viên (01) trước để cột MaGVCN và MaPhongGVCN tự động khớp.',
      '3. Mỗi giáo viên chủ nhiệm chỉ phụ trách tối đa 01 lớp và mỗi phòng của GVCN (loại homeroom) chỉ gán cho tối đa 01 lớp.',
      '4. Nếu lớp thuộc Điểm lẻ (LoaiDiemTruong = satellite), hệ thống tự gán điểm trường lẻ; bạn có thể cấu hình thêm lịch ra điểm chính chi tiết ngay trên giao diện Lớp học.',
    ],
    guideColumns: [
      ['MaLop (hoặc Mã lớp)', 'Có', 'Mã lớp duy nhất trong năm học (tối đa 20 ký tự, viết HOA không dấu)', '1A, 3E, 5B'],
      ['TenLop (hoặc Tên lớp)', 'Không', 'Tên hiển thị của lớp (nếu để trống hệ thống tự đặt "Lớp " + MaLop)', 'Lớp 1A'],
      ['Khoi (hoặc Khối)', 'Có', 'Số nguyên từ 1 đến 5 (Khối 1 – Khối 5). Nếu bỏ trống có thể tự suy ra từ chữ số đầu của MaLop', '1, 2, 3, 4, 5'],
      ['SiSo (hoặc Sĩ số)', 'Không', 'Số nguyên từ 1 đến 60 (mặc định: 35)', '35'],
      ['MaGVCN (hoặc Mã GVCN)', 'Không', 'Mã giáo viên đã có trong năm học. Mỗi GV chỉ được chủ nhiệm tối đa 1 lớp (có thể để trống và gán sau)', 'GV01'],
      ['MaPhongGVCN (hoặc MaPhongChinh)', 'Không', 'Mã phòng thuộc loại "homeroom" (Phòng của GVCN) đã có trong năm học. Mỗi phòng chỉ gán tối đa 1 lớp', 'P101 hoặc PL1-P01'],
      ['LoaiDiemTruong (hoặc Điểm trường)', 'Không', 'main (Điểm chính – mặc định) hoặc satellite (Điểm lẻ). Hỗ trợ nhập tiếng Việt: "Điểm chính", "Điểm lẻ"', 'main hoặc satellite'],
      ['TenDiemTruong (hoặc Tên điểm trường)', 'Không', 'Tên điểm trường cụ thể (mặc định "Điểm chính" hoặc "Điểm lẻ")', 'Điểm lẻ Thôn 2'],
      ['GhiChu (hoặc Ghi chú)', 'Không', 'Ghi chú bổ sung cho lớp học (tối đa 300 ký tự)', 'Lớp bán trú'],
    ],
    guideExtraTables: [
      {
        heading: 'BẢNG MÃ ĐIỂM TRƯỜNG (CỘT LoaiDiemTruong)',
        headers: ['Giá trị hợp lệ', 'Bắt buộc', 'Ý nghĩa', 'Ghi chú sử dụng'],
        centerFirstCol: true,
        rows: [
          ['main (hoặc Điểm chính)', 'Mặc định', 'Lớp học tại Điểm chính', 'Học toàn bộ các môn tại điểm trường chính'],
          ['satellite (hoặc Điểm lẻ)', 'Tùy chọn', 'Lớp học tại Điểm lẻ', 'Cho phép thiết lập quy tắc ra điểm chính học Tin học 2 tiết liên tục + môn kèm theo (tuần chẵn/lẻ) và dự phòng Chiều Thứ 6'],
        ],
      },
    ],
  },
  '03_DanhSach_MonHoc': {
    filename: '03_DanhSach_MonHoc.xlsx',
    title: 'Danh mục Môn học',
    columns: ['MaMon', 'TenMon', 'LoaiMon', 'BuoiDuocPhep', 'BuoiUuTien', 'ToiDaMoiNgay', 'LoaiPhong'],
    sampleRows: [
      ['TOAN', 'Toán', 'core', 'both', 'morning', 2, 'homeroom'],
      ['TV', 'Tiếng Việt', 'core', 'both', 'morning', 2, 'homeroom'],
      ['TA', 'Tiếng Anh', 'specialist', 'both', 'none', 2, 'english'],
      ['TIN', 'Tin học', 'specialist', 'both', 'none', 2, 'it'],
    ],
    guideIntro: [
      '1. Nhập danh mục môn học tại sheet "DuLieu", giữ nguyên dòng tiêu đề ở dòng 1.',
      '2. Môn văn hóa cơ bản (Toán, Tiếng Việt, Đạo đức...) chọn LoaiPhong = homeroom (Phòng của GVCN).',
      '3. Các môn chuyên biệt chọn đúng mã phòng chức năng tương ứng; có thể cấu hình thêm tùy chọn "Thiếu phòng chức năng thì về phòng của GVCN dạy" trên màn hình Môn học & Định mức.',
    ],
    guideColumns: [
      ['MaMon (hoặc Mã môn)', 'Có', 'Mã môn viết HOA không dấu, duy nhất trong năm học (tối đa 20 ký tự)', 'TOAN, TV, TA, TIN'],
      ['TenMon (hoặc Tên môn)', 'Có', 'Tên đầy đủ của môn học bằng tiếng Việt', 'Toán, Tiếng Anh'],
      ['LoaiMon (hoặc Loại môn)', 'Có', 'core (Môn cơ bản), specialist (Môn chuyên biệt), activity (Hoạt động giáo dục)', 'core'],
      ['BuoiDuocPhep (hoặc Buổi được phép)', 'Không', 'morning (Chỉ sáng), afternoon (Chỉ chiều), both (Cả sáng và chiều – mặc định)', 'both'],
      ['BuoiUuTien (hoặc Buổi ưu tiên)', 'Không', 'morning (Ưu tiên sáng – Toán/TV), afternoon (Ưu tiên chiều), none (Không ưu tiên)', 'morning'],
      ['ToiDaMoiNgay (hoặc Tối đa/ngày)', 'Không', 'Số tiết tối đa của môn này trong 1 ngày cho 1 lớp (số nguyên 1–4)', '2'],
      ['LoaiPhong (hoặc Loại phòng)', 'Không', 'Mã loại phòng yêu cầu (xem bảng mã LoaiPhong bên dưới; mặc định: homeroom)', 'homeroom, it, english'],
    ],
    guideExtraTables: [
      {
        heading: 'BẢNG MÃ LOẠI PHÒNG CHUẨN (CỘT LoaiPhong)',
        headers: ['Mã LoaiPhong', 'Bắt buộc', 'Ý nghĩa tiếng Việt', 'Môn học thường dùng'],
        centerFirstCol: true,
        rows: [
          ['homeroom', 'Mặc định', 'Phòng của GVCN', 'Toán, Tiếng Việt, Đạo đức, TN&XH, Khoa học, Lịch sử & Địa lý, Công nghệ, HĐTN'],
          ['it', 'Tùy chọn', 'Phòng Tin học', 'Tin học (mặc định bắt buộc có phòng Tin học riêng)'],
          ['english', 'Tùy chọn', 'Phòng Ngoại ngữ / Tiếng Anh', 'Tiếng Anh (nếu thiếu phòng có thể về phòng của GVCN dạy)'],
          ['music', 'Tùy chọn', 'Phòng Âm nhạc', 'Âm nhạc (nếu thiếu phòng có thể về phòng của GVCN dạy)'],
          ['art', 'Tùy chọn', 'Phòng Mỹ thuật', 'Mỹ thuật (nếu thiếu phòng có thể về phòng của GVCN dạy)'],
          ['pe', 'Tùy chọn', 'Sân Thể dục / Đa năng', 'Giáo dục thể chất'],
          ['multipurpose', 'Tùy chọn', 'Phòng đa năng', 'Hoạt động trải nghiệm hoặc môn dùng chung phòng đa năng'],
        ],
      },
    ],
  },
  '04_DinhMuc_TietHoc': {
    filename: '04_DinhMuc_TietHoc.xlsx',
    title: 'Định mức số tiết/tuần theo Khối',
    columns: ['Khoi', 'MaMon', 'SoTietTuan'],
    sampleRows: [
      [1, 'TV', 10],
      [1, 'TOAN', 5],
      [3, 'TIN', 1],
      [5, 'TA', 4],
    ],
    guideIntro: [
      '1. Khai báo số tiết học mỗi tuần của từng môn cho từng Khối (Khối 1 đến Khối 5) tại sheet "DuLieu".',
      '2. Mỗi cặp (Khoi, MaMon) chỉ xuất hiện 01 dòng; nếu khối không học môn đó (VD: Khối 1 không học Tin học) thì ghi 0 hoặc không cần nhập.',
      '3. Tổng số tiết/tuần của mỗi khối nên khớp với Chương trình GDPT 2018 cấp Tiểu học (thường 32–35 tiết/tuần, không vượt quá số tiết mở trong Khung thời gian).',
    ],
    guideColumns: [
      ['Khoi (hoặc Khối)', 'Có', 'Số nguyên từ 1 đến 5 (Khối lớp 1, 2, 3, 4, 5)', '1, 2, 3, 4, 5'],
      ['MaMon (hoặc Mã môn)', 'Có', 'Mã môn học đã khai báo trong mục Môn học (viết HOA không dấu)', 'TV, TOAN, TA, TIN'],
      ['SoTietTuan (hoặc Số tiết/tuần)', 'Có', 'Số nguyên từ 0 đến 15 thể hiện định mức tiết/tuần của môn ở khối đó', '10, 5, 4, 1'],
    ],
    guideExtraTables: [
      {
        heading: 'MÃ MÔN HỌC PHỔ BIẾN CẤP TIỂU HỌC (THAM KHẢO)',
        headers: ['Mã môn', 'Bắt buộc', 'Tên môn học', 'Ghi chú khối áp dụng'],
        centerFirstCol: true,
        rows: [
          ['TV', 'Tham khảo', 'Tiếng Việt', 'Khối 1–5 (ưu tiên buổi sáng)'],
          ['TOAN', 'Tham khảo', 'Toán', 'Khối 1–5 (ưu tiên buổi sáng)'],
          ['TA', 'Tham khảo', 'Tiếng Anh', 'Khối 1–2 (tự chọn 2t), Khối 3–5 (bắt buộc 4t)'],
          ['TIN', 'Tham khảo', 'Tin học', 'Khối 3–5 (1 tiết/tuần; điểm lẻ có thể ghép 2 tiết/2 tuần)'],
          ['GDTC', 'Tham khảo', 'Giáo dục thể chất', 'Khối 1–5 (2 tiết/tuần)'],
          ['AN / MT', 'Tham khảo', 'Âm nhạc / Mỹ thuật', 'Khối 1–5 (1 tiết/tuần mỗi môn)'],
          ['DD / HDTN', 'Tham khảo', 'Đạo đức / Hoạt động trải nghiệm', 'Khối 1–5'],
          ['TNXH / KH / LSDL / CN', 'Tham khảo', 'TN&XH (K1–3), Khoa học & LS-ĐL (K4–5), Công nghệ (K3–5)', 'Theo chương trình GDPT 2018'],
        ],
      },
    ],
  },
  '05_PhanCong_ChuyenMon': {
    filename: '05_PhanCong_ChuyenMon.xlsx',
    title: 'Phân công chuyên môn (GV – Môn – Lớp – Số tiết)',
    columns: ['MaGV', 'MaMon', 'MaLop', 'SoTietTuan', 'LoaiPhanCong', 'GhiChu'],
    sampleRows: [
      ['GV01', 'TOAN', '1A', 5, 'homeroom', ''],
      ['GV28', 'DD', '5A', 1, 'vice_principal', 'Phó Hiệu trưởng dạy Đạo đức'],
    ],
    guideIntro: [
      '1. Nhập bảng phân công giảng dạy tại sheet "DuLieu" sau khi đã có đủ Giáo viên, Lớp học và Môn học trong năm học.',
      '2. Các cột MaGV, MaMon, MaLop phải khớp chính xác với mã đã khai báo trên phần mềm (không phân biệt hoa/thường nhưng không được thừa khoảng trắng).',
      '3. Tổng SoTietTuan của các môn phân công cho mỗi lớp phải khớp 100% với Định mức tiết của khối lớp đó để thuật toán xếp TKB hợp lệ.',
    ],
    guideColumns: [
      ['MaGV (hoặc Mã GV)', 'Có', 'Mã giáo viên đã tồn tại trong danh sách Giáo viên của năm học', 'GV01'],
      ['MaMon (hoặc Mã môn)', 'Có', 'Mã môn học đã tồn tại trong danh mục Môn học của năm học', 'TOAN, TA, TIN'],
      ['MaLop (hoặc Mã lớp)', 'Có', 'Mã lớp học đã tồn tại trong danh sách Lớp của năm học', '1A, 3E, 5A'],
      ['SoTietTuan (hoặc Số tiết/tuần)', 'Có', 'Số nguyên dương (1–20) là số tiết GV dạy môn này cho lớp trong 1 tuần', '5'],
      ['LoaiPhanCong (hoặc Loại phân công)', 'Không', 'Mã loại phân công (xem bảng mã bên dưới; mặc định: homeroom)', 'homeroom hoặc specialist'],
      ['GhiChu (hoặc Ghi chú)', 'Không', 'Ghi chú bổ sung (tối đa 300 ký tự)', 'Phó Hiệu trưởng dạy Đạo đức'],
    ],
    guideExtraTables: [
      {
        heading: 'BẢNG MÃ LOẠI PHÂN CÔNG (CỘT LoaiPhanCong)',
        headers: ['Mã LoaiPhanCong', 'Bắt buộc', 'Ý nghĩa tiếng Việt', 'Trường hợp áp dụng'],
        centerFirstCol: true,
        rows: [
          ['homeroom', 'Mặc định', 'GV chủ nhiệm dạy lớp mình', 'GVCN dạy Toán, Tiếng Việt, Đạo đức, TN&XH... cho lớp chủ nhiệm'],
          ['specialist', 'Tùy chọn', 'GV chuyên biệt / bộ môn', 'GV Tiếng Anh, Tin học, Âm nhạc, Mỹ thuật, GDTC'],
          ['concurrent', 'Tùy chọn', 'Dạy kiêm nhiệm / dạy thay', 'GV dạy thêm môn ở lớp khác ngoài lớp chủ nhiệm'],
          ['team_leader', 'Tùy chọn', 'Tổ trưởng / Tổ phó chuyên môn', 'Phân công cho Tổ trưởng, Tổ phó chuyên môn'],
          ['vice_principal', 'Tùy chọn', 'Ban giám hiệu tham gia giảng dạy', 'Hiệu trưởng, Phó Hiệu trưởng dạy theo định mức tiết BGH'],
        ],
      },
    ],
  },
  '07_DanhSach_PhongHoc': {
    filename: '07_DanhSach_PhongHoc.xlsx',
    title: 'Danh sách Phòng của GVCN và Phòng chức năng',
    columns: ['MaPhong', 'TenPhong', 'LoaiPhong', 'SucChua', 'TrangThai'],
    sampleRows: [
      ['P101', 'Phòng 101 (Lớp 1A)', 'homeroom', 38, 'active'],
      ['PL1-P01', 'Phòng 1 – Điểm lẻ 1', 'homeroom', 32, 'active'],
      ['P-TIN1', 'Phòng Tin học 1', 'it', 40, 'active'],
      ['P-TA1', 'Phòng Tiếng Anh 1', 'english', 40, 'active'],
      ['SAN-TD', 'Sân Thể dục', 'pe', 80, 'active'],
    ],
    guideIntro: [
      '1. Nhập toàn bộ phòng học (Phòng của GVCN ở cả điểm chính, điểm lẻ và tất cả Phòng chức năng) vào sheet "DuLieu".',
      '2. Quy tắc đặt MaPhong: viết HOA không dấu, không khoảng trắng, chỉ dùng chữ A–Z, số 0–9 và dấu gạch ngang "-" (tối đa 24 ký tự).',
      '3. Gợi ý đánh mã nhanh: Phòng của GVCN điểm chính dùng P + Tầng + Số thứ tự (P101, P203) hoặc Dãy + Tầng + Số (A101, B202); điểm lẻ thêm tiền tố (PL1-P01, PL2-P01); phòng chức năng dùng tiền tố theo môn (P-TIN1, P-TA1, P-AN1, P-MT1, SAN-TD, P-DN1).',
      '4. Có thể tải thêm tài liệu Word "Hướng dẫn đánh mã số phòng học (.docx)" trong phần mềm để in gửi cán bộ nhập liệu.',
    ],
    guideColumns: [
      ['MaPhong (hoặc Mã phòng)', 'Có', 'Mã phòng duy nhất trong năm học, viết HOA không dấu, không khoảng trắng (≤24 ký tự)', 'P101, PL1-P01, P-TIN1'],
      ['TenPhong (hoặc Tên phòng)', 'Có', 'Tên mô tả đầy đủ của phòng học bằng tiếng Việt (≤120 ký tự)', 'Phòng 101 (Lớp 1A)'],
      ['LoaiPhong (hoặc Loại phòng)', 'Có', 'Mã loại phòng (homeroom, it, english, music, art, pe, multipurpose) hoặc tên tiếng Việt tương ứng', 'homeroom hoặc it'],
      ['SucChua (hoặc Sức chứa)', 'Không', 'Số học sinh tối đa (số nguyên 1–200; mặc định: 40)', '38'],
      ['TrangThai (hoặc Trạng thái)', 'Không', 'active (Đang hoạt động – mặc định) hoặc maintenance (Đang bảo trì)', 'active'],
    ],
    guideExtraTables: [
      {
        heading: 'BẢNG MÃ LOẠI PHÒNG & QUY ƯỚC ĐÁNH MÃ SỐ PHÒNG CHUẨN',
        headers: ['Mã LoaiPhong', 'Tên tiếng Việt', 'Quy ước đặt MaPhong gợi ý', 'Ví dụ & Lưu ý'],
        centerFirstCol: true,
        rows: [
          ['homeroom', 'Phòng của GVCN', 'P[Tầng][STT] hoặc PL[Số điểm lẻ]-P[STT]', 'P101, P202, PL1-P01 (mỗi lớp gắn cố định 1 phòng)'],
          ['it', 'Phòng Tin học', 'P-TIN[STT]', 'P-TIN1, P-TIN2 (môn Tin học mặc định bắt buộc phòng riêng)'],
          ['english', 'Phòng Ngoại ngữ', 'P-TA[STT] hoặc P-NN[STT]', 'P-TA1, P-TA2 (nếu thiếu phòng có thể về phòng GVCN dạy)'],
          ['music', 'Phòng Âm nhạc', 'P-AN[STT]', 'P-AN1 (nếu thiếu phòng có thể về phòng GVCN dạy)'],
          ['art', 'Phòng Mỹ thuật', 'P-MT[STT]', 'P-MT1 (nếu thiếu phòng có thể về phòng GVCN dạy)'],
          ['pe', 'Sân Thể dục / Đa năng', 'SAN-TD hoặc SAN-TD[STT]', 'SAN-TD, SAN-TD2 (sức chứa có thể ghi 80–120)'],
          ['multipurpose', 'Phòng đa năng', 'P-DN[STT] hoặc HOI-TRUONG', 'P-DN1 (dùng chung cho HĐTN, ngoại khóa...)'],
        ],
      },
    ],
  },
};

export async function generateTemplateWorkbook(templateKey: string): Promise<Buffer | null> {
  const def = EXCEL_TEMPLATE_SCHEMAS[templateKey];
  if (!def) return null;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'TKB Primary Web';
  wb.created = new Date();

  // Sheet 1: DuLieu
  const ws = wb.addWorksheet('DuLieu');
  const header = ws.addRow(def.columns);
  styleHeaderRow(header);
  for (const r of def.sampleRows) {
    const row = ws.addRow(r);
    row.height = 22;
    row.eachCell((cell) => styleDataCell(cell, 'left'));
  }
  def.columns.forEach((_, idx) => (ws.getColumn(idx + 1).width = 22));

  // Sheet 2: HuongDan (ALWAYS included on every template!)
  const guide = wb.addWorksheet('HuongDan');
  guide.mergeCells(1, 1, 1, 4);
  const titleCell = guide.getCell(1, 1);
  titleCell.value = `HƯỚNG DẪN NHẬP DỮ LIỆU: ${def.title.toUpperCase()}`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FF1E3A5F' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  guide.getRow(1).height = 28;

  for (const note of def.guideIntro) {
    const r = guide.addRow([note]);
    guide.mergeCells(r.number, 1, r.number, 4);
    const c = r.getCell(1);
    c.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF334155' } };
    c.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    r.height = 22;
  }

  guide.addRow([]);
  const gh = guide.addRow(['Tên cột', 'Bắt buộc', 'Định dạng / Giá trị hợp lệ', 'Ví dụ']);
  styleHeaderRow(gh);
  for (const gr of def.guideColumns) {
    const r = guide.addRow(gr);
    r.height = 28;
    r.eachCell((c, idx) => styleDataCell(c, idx === 2 ? 'center' : 'left'));
  }

  if (def.guideExtraTables && def.guideExtraTables.length > 0) {
    for (const extra of def.guideExtraTables) {
      guide.addRow([]);
      const headingRow = guide.addRow([extra.heading]);
      guide.mergeCells(headingRow.number, 1, headingRow.number, 4);
      const hc = headingRow.getCell(1);
      hc.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF1E3A5F' } };
      hc.alignment = { vertical: 'middle', horizontal: 'left' };
      headingRow.height = 22;

      const eh = guide.addRow(extra.headers);
      styleHeaderRow(eh);
      for (const er of extra.rows) {
        const r = guide.addRow(er);
        r.height = 24;
        r.eachCell((c, idx) =>
          styleDataCell(c, extra.centerFirstCol && idx === 1 ? 'center' : 'left')
        );
      }
    }
  }

  [34, 14, 58, 38].forEach((w, i) => (guide.getColumn(i + 1).width = w));

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

function extractCellString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return String(val).trim();
}

export async function parseExcelBuffer(
  buffer: Buffer
): Promise<{ headers: string[]; rows: Record<string, string>[]; rowNumbers: number[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  // Prefer sheet named 'DuLieu' if present, else first worksheet
  const ws =
    wb.worksheets.find((s) => normalizeHeaderKey(s.name) === 'dulieu') || wb.worksheets[0];
  if (!ws) return { headers: [], rows: [], rowNumbers: [] };

  const headers: string[] = [];
  const firstRow = ws.getRow(1);
  firstRow.eachCell((cell, colNumber) => {
    headers[colNumber - 1] = extractCellString(cell.value);
  });

  const rows: Record<string, string>[] = [];
  const rowNumbers: number[] = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, string> = {};
    let hasData = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const str = extractCellString(row.getCell(idx + 1).value);
      if (str) hasData = true;
      obj[h] = str;
    });
    if (hasData) {
      rows.push(obj);
      rowNumbers.push(rowNumber);
    }
  });

  return { headers: headers.filter(Boolean), rows, rowNumbers };
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
}

export interface NormalizedTeacherExcelRow {
  rowNumber: number;
  code: string;
  fullName: string;
  department: string;
  position: string;
  roles: string[];
  capableSubjects: string[];
  baseQuotaPeriods: number;
  quotaPeriodsRaw: string;
  quotaPeriods: number;
  maxConsecutiveRaw: string;
  maxConsecutive: number;
  preferences: string;
  statusRaw: string;
  status: 'active' | 'inactive';
}

export function normalizeTeacherRow(
  row: Record<string, string>,
  rowNumber: number
): NormalizedTeacherExcelRow {
  const byNorm = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    byNorm.set(normalizeHeaderKey(k), v);
  }
  const pick = (...aliases: string[]) => {
    for (const a of aliases) {
      const val = byNorm.get(a);
      if (val !== undefined && val !== '') return val.trim();
    }
    return '';
  };

  const code = pick('magv', 'magiaovien', 'code', 'id').toUpperCase();
  const fullName = pick('hoten', 'hovaten', 'tengv', 'tengiaovien', 'fullname', 'name');
  const department = pick('tochuyenmon', 'to', 'khoi', 'department') || 'Tổ Chuyên biệt';
  const positionRaw = pick('chucvu', 'position');
  const rolesRaw = pick('vaitro', 'roles', 'role');
  const subjectsRaw = pick('monnangluc', 'monday', 'monhoc', 'capablesubjects', 'subjects');
  const quotaPeriodsRaw = pick('dinhmuctiet', 'dinhmuc', 'sotietdinhmuc', 'quotaperiods', 'quota');
  const maxConsecutiveRaw = pick('toidalientiep', 'tietlientiep', 'maxconsecutive');
  const preferences = pick('nguyenvong', 'ghichu', 'preferences', 'notes');
  const statusRaw = pick('trangthai', 'status');

  const ROLE_CODE_MAP: Record<string, string> = {
    gvcn: 'GVCN',
    giaovienchunhiem: 'GVCN',
    gvbm: 'GVBM',
    giaovienbomon: 'GVBM',
    kiemnhiem: 'Kiêm nhiệm',
    kn: 'Kiêm nhiệm',
    tpt: 'Tổng phụ trách',
    tongphutrach: 'Tổng phụ trách',
    giaovientongphutrach: 'Tổng phụ trách',
    tongphutrachdoi: 'Tổng phụ trách',
    hp: 'Hiệu phó',
    hieupho: 'Hiệu phó',
    phohieutruong: 'Hiệu phó',
    pht: 'Hiệu phó',
    ht: 'Hiệu trưởng',
    hieutruong: 'Hiệu trưởng',
    tt: 'Tổ trưởng',
    totruong: 'Tổ trưởng',
    ttcm: 'Tổ trưởng',
    tp: 'Tổ phó',
    topho: 'Tổ phó',
    tpcm: 'Tổ phó',
    bgh: 'BGH',
    bangiamhieu: 'BGH',
  };

  const roles = rolesRaw
    ? Array.from(
        new Set(
          rolesRaw
            .split(/[,;/]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .map((token) => ROLE_CODE_MAP[normalizeHeaderKey(token)] || token)
        )
      )
    : ['GVBM'];

  const inferredPosition = roles.includes('Hiệu trưởng')
    ? 'Hiệu trưởng'
    : roles.includes('Hiệu phó')
      ? 'Phó Hiệu trưởng'
      : roles.includes('Tổng phụ trách')
        ? 'Tổng phụ trách Đội'
        : roles.includes('Tổ trưởng')
          ? 'Tổ trưởng'
          : roles.includes('Tổ phó')
            ? 'Tổ phó'
            : 'Giáo viên';
  const position = positionRaw || inferredPosition;

  const capableSubjects = subjectsRaw
    ? subjectsRaw
        .split(/[,;/]/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
    : [];

  const normStatus = normalizeHeaderKey(statusRaw);
  const status: 'active' | 'inactive' =
    normStatus === 'inactive' || normStatus === 'nghi' || normStatus === 'ngunghoatdong' || normStatus === 'tamnghi'
      ? 'inactive'
      : 'active';

  const suggested = getSuggestedBaseAndQuota({ roles, position });

  return {
    rowNumber,
    code,
    fullName,
    department,
    position,
    roles,
    capableSubjects,
    baseQuotaPeriods: suggested.baseQuotaPeriods,
    quotaPeriodsRaw,
    quotaPeriods: quotaPeriodsRaw ? Number(quotaPeriodsRaw) : suggested.quotaPeriods,
    maxConsecutiveRaw,
    maxConsecutive: maxConsecutiveRaw ? Number(maxConsecutiveRaw) : 4,
    preferences,
    statusRaw,
    status,
  };
}

export interface NormalizedClassExcelRow {
  rowNumber: number;
  code: string;
  name: string;
  gradeRaw: string;
  grade: number;
  studentCountRaw: string;
  studentCount: number;
  homeroomTeacherCode: string;
  homeroomRoomCode: string;
  campusTypeRaw: string;
  campusType: 'main' | 'satellite';
  campusName: string;
  notes: string;
}

export function normalizeClassRow(
  row: Record<string, string>,
  rowNumber: number
): NormalizedClassExcelRow {
  const byNorm = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    byNorm.set(normalizeHeaderKey(k), v);
  }
  const pick = (...aliases: string[]) => {
    for (const a of aliases) {
      const val = byNorm.get(a);
      if (val !== undefined && val !== '') return val.trim();
    }
    return '';
  };

  const code = pick('malop', 'malophoc', 'lop', 'code', 'classcode').toUpperCase().replace(/\s+/g, '');
  const nameRaw = pick('tenlop', 'tenlophoc', 'name', 'classname');
  const name = nameRaw || (code ? `Lớp ${code}` : '');

  const gradeRaw = pick('khoi', 'khoilop', 'grade');
  let grade = Number.NaN;
  if (gradeRaw) {
    const m = gradeRaw.match(/\d+/);
    grade = m ? Number(m[0]) : Number(gradeRaw);
  } else if (code) {
    const leadingDigit = code.match(/^([1-5])/);
    if (leadingDigit) grade = Number(leadingDigit[1]);
  }

  const studentCountRaw = pick('siso', 'sohs', 'sohocsinh', 'studentcount');
  const studentCount = studentCountRaw ? Number(studentCountRaw) : 35;

  const homeroomTeacherCode = pick('magvcn', 'gvcn', 'magv', 'homeroomteachercode', 'teachercode').toUpperCase();
  const homeroomRoomCode = pick(
    'maphonggvcn',
    'maphongchinh',
    'maphong',
    'phongcuagvcn',
    'phongchinh',
    'phonggvcn',
    'homeroomroomcode',
    'roomcode'
  ).toUpperCase();

  const campusTypeRaw = pick('loaidiemtruong', 'diemtruong', 'campustype');
  const normCampus = normalizeHeaderKey(campusTypeRaw);
  const campusType: 'main' | 'satellite' =
    normCampus === 'satellite' ||
    normCampus === 'diemle' ||
    normCampus === 'le' ||
    normCampus === 'cosole' ||
    normCampus.startsWith('diemle')
      ? 'satellite'
      : 'main';

  const campusNameRaw = pick('tendiemtruong', 'campusname');
  const campusName =
    campusNameRaw ||
    (campusType === 'satellite'
      ? campusTypeRaw && !['satellite', 'le'].includes(normCampus)
        ? campusTypeRaw
        : 'Điểm lẻ'
      : 'Điểm chính');

  const notes = pick('ghichu', 'notes', 'note');

  return {
    rowNumber,
    code,
    name,
    gradeRaw,
    grade,
    studentCountRaw,
    studentCount,
    homeroomTeacherCode,
    homeroomRoomCode,
    campusTypeRaw,
    campusType,
    campusName,
    notes,
  };
}

export interface NormalizedRoomExcelRow {
  rowNumber: number;
  code: string;
  name: string;
  roomTypeRaw: string;
  roomType: 'homeroom' | 'it' | 'english' | 'music' | 'art' | 'pe' | 'multipurpose' | '';
  capacityRaw: string;
  capacity: number;
  statusRaw: string;
  status: 'active' | 'maintenance';
  notes: string;
}

const ROOM_TYPE_ALIAS_MAP: Record<
  string,
  'homeroom' | 'it' | 'english' | 'music' | 'art' | 'pe' | 'multipurpose'
> = {
  homeroom: 'homeroom',
  phongcuagvcn: 'homeroom',
  phonggvcn: 'homeroom',
  phonghocchinh: 'homeroom',
  phongchinh: 'homeroom',
  phonglop: 'homeroom',
  it: 'it',
  tinhoc: 'it',
  phongtinhoc: 'it',
  english: 'english',
  tienganh: 'english',
  ngoaingu: 'english',
  phongtienganh: 'english',
  phongngoaingu: 'english',
  music: 'music',
  amnhac: 'music',
  phongamnhac: 'music',
  art: 'art',
  mythuat: 'art',
  phongmythuat: 'art',
  pe: 'pe',
  theduc: 'pe',
  gdtc: 'pe',
  santheduc: 'pe',
  santheducdanang: 'pe',
  multipurpose: 'multipurpose',
  danang: 'multipurpose',
  phongdanang: 'multipurpose',
};

export function normalizeRoomRow(
  row: Record<string, string>,
  rowNumber: number
): NormalizedRoomExcelRow {
  const byNorm = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    byNorm.set(normalizeHeaderKey(k), v);
  }
  const pick = (...aliases: string[]) => {
    for (const a of aliases) {
      const val = byNorm.get(a);
      if (val !== undefined && val !== '') return val.trim();
    }
    return '';
  };

  const code = pick('maphong', 'code', 'roomcode').toUpperCase().replace(/\s+/g, '');
  const name = pick('tenphong', 'name', 'roomname');
  const roomTypeRaw = pick('loaiphong', 'roomtype', 'type');
  const normType = normalizeHeaderKey(roomTypeRaw);
  const roomType = roomTypeRaw ? ROOM_TYPE_ALIAS_MAP[normType] || '' : 'homeroom';
  const capacityRaw = pick('succhua', 'capacity');
  const capacity = capacityRaw ? Number(capacityRaw) : 40;
  const statusRaw = pick('trangthai', 'status');
  const normStatus = normalizeHeaderKey(statusRaw);
  const status: 'active' | 'maintenance' =
    normStatus === 'maintenance' || normStatus === 'baotri' || normStatus === 'dangbaotri'
      ? 'maintenance'
      : 'active';
  const notes = pick('ghichu', 'notes', 'note');

  return {
    rowNumber,
    code,
    name,
    roomTypeRaw,
    roomType,
    capacityRaw,
    capacity,
    statusRaw,
    status,
    notes,
  };
}

export async function generateImportErrorReportWorkbook(
  errors: { row: number; column: string; message: string }[]
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BaoCaoLoi');
  const header = ws.addRow(['Dòng Excel', 'Cột dữ liệu', 'Mô tả lỗi cần sửa']);
  styleHeaderRow(header);
  for (const err of errors) {
    const r = ws.addRow([err.row, err.column, err.message]);
    r.eachCell((cell, idx) => styleDataCell(cell, idx === 1 ? 'center' : 'left'));
  }
  ws.getColumn(1).width = 14;
  ws.getColumn(2).width = 22;
  ws.getColumn(3).width = 64;
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function generateSolverErrorReportWorkbook(params: {
  schoolYearName: string;
  runName?: string;
  exportedAt: string;
  issues: {
    code: string;
    severity: 'error' | 'warning';
    category: string;
    message: string;
    solution: string;
  }[];
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ThongBaoLoi_TKB', {
    views: [{ state: 'frozen', ySplit: 5 }],
  });

  ws.mergeCells('A1:F1');
  const titleCell = ws.getCell('A1');
  titleCell.value = 'BÁO CÁO LỖI XẾP THỜI KHÓA BIỂU VÀ GIẢI PHÁP KHẮC PHỤC';
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF1E3A5F' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 28;

  ws.mergeCells('A2:F2');
  const metaCell = ws.getCell('A2');
  metaCell.value = `Năm học: ${params.schoolYearName}${
    params.runName ? `  |  Phương án: ${params.runName}` : ''
  }  |  Xuất lúc: ${params.exportedAt}`;
  metaCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475569' } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 20;

  const errorCount = params.issues.filter((i) => i.severity === 'error').length;
  const warningCount = params.issues.filter((i) => i.severity === 'warning').length;
  ws.mergeCells('A3:F3');
  const summaryCell = ws.getCell('A3');
  summaryCell.value = `Tổng số vấn đề: ${params.issues.length} (Lỗi cứng bắt buộc sửa: ${errorCount}  ·  Cảnh báo: ${warningCount})`;
  summaryCell.font = {
    name: 'Calibri',
    size: 10,
    bold: true,
    color: { argb: errorCount > 0 ? 'FFB91C1C' : 'FF047857' },
  };
  summaryCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(3).height = 22;

  ws.addRow([]);

  const header = ws.addRow([
    'STT',
    'Mức độ',
    'Mã lỗi',
    'Phân mục',
    'Mô tả lỗi phát sinh',
    'Giải pháp sửa lỗi đề xuất',
  ]);
  styleHeaderRow(header);

  if (params.issues.length === 0) {
    const emptyRow = ws.addRow([
      1,
      'Đạt chuẩn',
      'OK',
      'Kiểm tra dữ liệu',
      'Không phát hiện lỗi hoặc cảnh báo nào.',
      'Dữ liệu hợp lệ, sẵn sàng xếp thời khóa biểu.',
    ]);
    emptyRow.eachCell((cell, idx) => styleDataCell(cell, idx <= 3 ? 'center' : 'left'));
  } else {
    params.issues.forEach((iss, index) => {
      const r = ws.addRow([
        index + 1,
        iss.severity === 'error' ? 'Lỗi cứng' : 'Cảnh báo',
        iss.code,
        iss.category,
        iss.message,
        iss.solution,
      ]);
      r.eachCell((cell, idx) => {
        styleDataCell(cell, idx <= 3 ? 'center' : 'left');
        if (idx === 2) {
          cell.font = {
            name: 'Calibri',
            size: 10,
            bold: true,
            color: { argb: iss.severity === 'error' ? 'FFB91C1C' : 'FFB45309' },
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: iss.severity === 'error' ? 'FFFEE2E2' : 'FFFEF3C7' },
          };
        }
        if (idx === 6) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF0FDF4' },
          };
        }
      });
      r.height = Math.max(
        26,
        Math.ceil(Math.max(iss.message.length, iss.solution.length) / 52) * 16 + 10
      );
    });
  }

  ws.getColumn(1).width = 7;
  ws.getColumn(2).width = 14;
  ws.getColumn(3).width = 14;
  ws.getColumn(4).width = 24;
  ws.getColumn(5).width = 50;
  ws.getColumn(6).width = 54;

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
