import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import type { SolverDiagnostics, TeacherDutyReduction } from '../db/schema.ts';
import {
  calculateTeacherQuotaBreakdown,
  PRIMARY_STANDARD_QUOTA,
} from '../lib/quotaRules.ts';
import {
  buildHomeroomTeacherIdSet,
  formatShortTeacherName,
  isNonHomeroomTeacher,
  isSubjectTeacherGVBM,
} from '../lib/teacherFormat.ts';

const DEJAVU_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const DEJAVU_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

export type PdfExportScope =
  | 'school'
  | 'grade'
  | 'class'
  | 'teacher'
  | 'gvbm_teachers'
  | 'non_homeroom_teachers'
  | 'room'
  | 'subject'
  | 'assignments'
  | 'reports_gaps'
  | 'reports_teacher_load'
  | 'reports_class_quota';

export interface PdfExportParams {
  meta: {
    schoolYearName: string;
    runName?: string;
    versionNumber?: number;
    exportedAt: string;
  };
  scope: PdfExportScope;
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
    requiredPeriods?: number;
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
  subjects: { id: number; code: string; name: string; requiredRoomType?: string }[];
  rooms: { id: number; code: string; name: string }[];
  timeSlots: {
    id: number;
    dayOfWeek: number;
    session: string;
    periodNumber: number;
    startTime: string;
    endTime: string;
    isActive: boolean;
  }[];
  entries: {
    classId: number;
    subjectId: number;
    teacherId: number;
    roomId: number | null;
    timeSlotId: number;
    isLocked: boolean;
  }[];
  assignments: {
    teacherCode: string;
    teacherName: string;
    subjectName: string;
    classCode: string;
    periodsPerWeek: number;
    assignmentType: string;
  }[];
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
}

interface TableCellSpec {
  text: string;
  align?: 'left' | 'center' | 'right';
  bg?: string;
  textColor?: string;
  bold?: boolean;
}

function registerVietnameseFonts(doc: PDFKit.PDFDocument) {
  const hasRegular = fs.existsSync(DEJAVU_REGULAR);
  const hasBold = fs.existsSync(DEJAVU_BOLD);
  if (hasRegular) doc.registerFont('VN', DEJAVU_REGULAR);
  if (hasBold) doc.registerFont('VN-Bold', DEJAVU_BOLD);
  return {
    regular: hasRegular ? 'VN' : 'Helvetica',
    bold: hasBold ? 'VN-Bold' : 'Helvetica-Bold',
  };
}

function drawPageBanner(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  title: string,
  subtitle: string,
  margin: number,
  usableWidth: number
): number {
  doc.fillColor('#1E3A5F').font(fonts.bold).fontSize(13).text(title, margin, margin, {
    width: usableWidth,
    align: 'center',
  });
  const afterTitle = doc.y + 2;
  doc.fillColor('#475569').font(fonts.regular).fontSize(8.5).text(subtitle, margin, afterTitle, {
    width: usableWidth,
    align: 'center',
  });
  const lineY = doc.y + 6;
  doc
    .moveTo(margin, lineY)
    .lineTo(margin + usableWidth, lineY)
    .lineWidth(0.75)
    .strokeColor('#CBD5E1')
    .stroke();
  return lineY + 8;
}

function drawPaginatedTable(
  doc: PDFKit.PDFDocument,
  fonts: { regular: string; bold: string },
  opts: {
    title: string;
    subtitle: string;
    headers: string[];
    colWidths: number[];
    rows: TableCellSpec[][];
    margin?: number;
    fontSize?: number;
    headerFontSize?: number;
    cellPaddingX?: number;
    cellPaddingY?: number;
    startFreshPage?: boolean;
  }
) {
  const margin = opts.margin ?? 26;
  const fontSize = opts.fontSize ?? 7.8;
  const headerFontSize = opts.headerFontSize ?? 8;
  const padX = opts.cellPaddingX ?? 4;
  const padY = opts.cellPaddingY ?? 4;
  const usableWidth = doc.page.width - margin * 2;
  const bottomLimit = doc.page.height - margin - 18;

  if (opts.startFreshPage) {
    doc.addPage();
  }

  let y = drawPageBanner(doc, fonts, opts.title, opts.subtitle, margin, usableWidth);

  const measureHeaderHeight = () => {
    doc.font(fonts.bold).fontSize(headerFontSize);
    let maxH = 18;
    for (let i = 0; i < opts.headers.length; i++) {
      const h = doc.heightOfString(opts.headers[i] || '', {
        width: Math.max(12, opts.colWidths[i] - padX * 2),
        align: 'center',
      });
      maxH = Math.max(maxH, h + padY * 2);
    }
    return maxH;
  };

  const drawHeaderRow = (currY: number) => {
    const h = measureHeaderHeight();
    let x = margin;
    for (let i = 0; i < opts.headers.length; i++) {
      const w = opts.colWidths[i];
      doc.rect(x, currY, w, h).fillAndStroke('#1E3A5F', '#CBD5E1');
      doc
        .fillColor('#FFFFFF')
        .font(fonts.bold)
        .fontSize(headerFontSize)
        .text(opts.headers[i] || '', x + padX, currY + padY, {
          width: Math.max(10, w - padX * 2),
          align: 'center',
        });
      x += w;
    }
    return currY + h;
  };

  y = drawHeaderRow(y);

  for (const row of opts.rows) {
    let rowH = 16;
    for (let i = 0; i < row.length; i++) {
      const cell = row[i];
      doc.font(cell.bold ? fonts.bold : fonts.regular).fontSize(fontSize);
      const h = doc.heightOfString(cell.text || '', {
        width: Math.max(10, opts.colWidths[i] - padX * 2),
        align: cell.align || 'center',
      });
      rowH = Math.max(rowH, h + padY * 2);
    }

    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = drawPageBanner(
        doc,
        fonts,
        `${opts.title} (tiếp theo)`,
        opts.subtitle,
        margin,
        usableWidth
      );
      y = drawHeaderRow(y);
    }

    let x = margin;
    for (let i = 0; i < row.length; i++) {
      const cell = row[i];
      const w = opts.colWidths[i];
      if (cell.bg) {
        doc.rect(x, y, w, rowH).fillAndStroke(cell.bg, '#CBD5E1');
      } else {
        doc.rect(x, y, w, rowH).strokeColor('#CBD5E1').lineWidth(0.5).stroke();
      }
      doc
        .fillColor(cell.textColor || '#0F172A')
        .font(cell.bold ? fonts.bold : fonts.regular)
        .fontSize(fontSize)
        .text(cell.text || '', x + padX, y + padY, {
          width: Math.max(10, w - padX * 2),
          align: cell.align || 'center',
        });
      x += w;
    }
    y += rowH;
  }

  doc
    .fillColor('#64748B')
    .font(fonts.regular)
    .fontSize(7)
    .text(
      `TKB Primary Web · Xuất PDF lúc ${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`,
      margin,
      doc.page.height - margin - 10,
      { width: usableWidth, align: 'right' }
    );
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  if (items.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    out.push(items.slice(i, i + chunkSize));
  }
  return out;
}

export async function generateTimetablePdf(params: PdfExportParams): Promise<Buffer> {
  const isLandscape = true;
  const doc = new PDFDocument({
    size: 'A4',
    layout: isLandscape ? 'landscape' : 'portrait',
    margin: 26,
    info: {
      Title: `Thời khóa biểu ${params.meta.schoolYearName}`,
      Author: 'TKB Primary Web',
    },
  });

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const fonts = registerVietnameseFonts(doc);
  const margin = 26;
  const usableWidth = doc.page.width - margin * 2;
  const subtitleBase = `${params.meta.schoolYearName}${
    params.meta.runName ? `  |  Phương án: ${params.meta.runName} (v${params.meta.versionNumber || 1})` : ''
  }  |  Ngày xuất: ${params.meta.exportedAt}`;

  const subjMap = new Map(params.subjects.map((s) => [s.id, s]));
  const teacherMap = new Map(params.teachers.map((t) => [t.id, t]));
  const classMap = new Map(params.classes.map((c) => [c.id, c]));
  const roomMap = new Map(params.rooms.map((r) => [r.id, r]));
  const homeroomTeacherIds = buildHomeroomTeacherIdSet(params.classes, params.teachers);

  const days = [2, 3, 4, 5, 6];
  const morningPeriods = [1, 2, 3, 4];
  const afternoonPeriods = [1, 2, 3];
  const findSlot = (day: number, session: string, period: number) =>
    params.timeSlots.find(
      (s) => s.dayOfWeek === day && s.session === session && s.periodNumber === period
    );

  let hasPrintedPage = false;
  const nextPageFlag = () => {
    const flag = hasPrintedPage;
    hasPrintedPage = true;
    return flag;
  };

  const renderWeeklyGridPage = (opts: {
    title: string;
    subtitle: string;
    getCellText: (day: number, session: 'morning' | 'afternoon', p: number, slot: PdfExportParams['timeSlots'][number] | undefined) => {
      text: string;
      bg?: string;
      textColor?: string;
    };
  }) => {
    const slotW = 76;
    const dayW = (usableWidth - slotW) / 5;
    const rows: TableCellSpec[][] = [];
    for (const sess of ['morning', 'afternoon'] as const) {
      const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
      for (const p of pList) {
        const sampleSl = findSlot(2, sess, p);
        const row: TableCellSpec[] = [
          {
            text: `${sess === 'morning' ? 'Sáng' : 'Chiều'} · T${p}${
              sampleSl ? `\n${sampleSl.startTime}-${sampleSl.endTime}` : ''
            }`,
            bold: true,
            bg: '#F8FAFC',
          },
        ];
        for (const d of days) {
          const sl = findSlot(d, sess, p);
          const cellData = opts.getCellText(d, sess, p, sl);
          row.push({
            text: cellData.text,
            bg: cellData.bg,
            textColor: cellData.textColor,
          });
        }
        rows.push(row);
      }
    }
    drawPaginatedTable(doc, fonts, {
      title: opts.title,
      subtitle: opts.subtitle,
      headers: ['Buổi / Tiết', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6'],
      colWidths: [slotW, dayW, dayW, dayW, dayW, dayW],
      rows,
      fontSize: 7.8,
      headerFontSize: 8.5,
      cellPaddingY: 5,
      startFreshPage: nextPageFlag(),
    });
  };

  const isSatParityPdf = (
    cls?: PdfExportParams['classes'][number],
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

  const getSatParityPdfNote = (
    cls?: PdfExportParams['classes'][number],
    subjCode?: string,
    isFridayPm = false
  ): string => {
    if (!cls || cls.campusType !== 'satellite' || !cls.satelliteRule?.enabled || !subjCode) {
      return '';
    }
    if (subjCode.trim().toUpperCase() !== (cls.satelliteRule.primarySubjectCode || 'TIN').trim().toUpperCase()) {
      return '';
    }
    const consec = cls.satelliteRule.allowDoubleConsecutive
      ? Math.max(2, cls.satelliteRule.consecutivePeriods || 2)
      : 1;
    if (cls.satelliteRule.weekParity === 'even') {
      return isFridayPm
        ? `\n[Dạy ${consec} tiết tuần chẵn · 2t về · Lẻ nghỉ]`
        : consec >= 2
        ? `\n[Dạy ${consec} tiết tuần chẵn · Lẻ nghỉ]`
        : '\n[Dạy tuần chẵn · Lẻ nghỉ]';
    }
    if (cls.satelliteRule.weekParity === 'odd') {
      return isFridayPm
        ? `\n[Dạy ${consec} tiết tuần lẻ · 2t về · Chẵn nghỉ]`
        : consec >= 2
        ? `\n[Dạy ${consec} tiết tuần lẻ · Chẵn nghỉ]`
        : '\n[Dạy tuần lẻ · Chẵn nghỉ]';
    }
    return isFridayPm ? '\n[Chiều T6 · Học 2t rồi về]' : '';
  };

  const renderTeacherPage = (t: PdfExportParams['teachers'][number], labelPrefix: string) => {
    renderWeeklyGridPage({
      title: `${labelPrefix}: ${t.fullName.toUpperCase()} (${t.code})`,
      subtitle: `${t.department} · ${t.position} · Định mức: ${t.quotaPeriods}t · Thực dạy: ${t.assignedPeriods}t  |  ${subtitleBase}`,
      getCellText: (_d, _sess, _p, sl) => {
        if (!sl) return { text: 'Nghỉ', bg: '#F1F5F9', textColor: '#64748B' };
        const e = params.entries.find((en) => en.teacherId === t.id && en.timeSlotId === sl.id);
        if (!sl.isActive && !e) {
          return { text: 'Nghỉ', bg: '#F1F5F9', textColor: '#64748B' };
        }
        if (!e) return { text: '—', textColor: '#94A3B8' };
        const subj = subjMap.get(e.subjectId);
        const cls = classMap.get(e.classId);
        const r = e.roomId ? roomMap.get(e.roomId) : null;
        const isHrFallback = Boolean(
          subj?.requiredRoomType &&
            subj.requiredRoomType !== 'homeroom' &&
            cls?.homeroomRoomId &&
            e.roomId === cls.homeroomRoomId
        );
        const isSatHighlight = isSatParityPdf(cls, subj?.code) || !sl.isActive;
        const satParity = getSatParityPdfNote(cls, subj?.code, !sl.isActive);
        return {
          text: `${cls?.name || ''} – ${subj?.name || ''}${r ? `\nPhòng ${r.code}` : ''}${
            isHrFallback ? ' (Phòng GVCN)' : ''
          }${satParity}`,
          bg: isSatHighlight ? '#DBEAFE' : undefined,
        };
      },
    });
  };

  if (params.scope === 'school' || params.scope === 'grade') {
    const targetClasses =
      params.scope === 'grade' && params.gradeFilter
        ? params.classes.filter((c) => c.grade === params.gradeFilter)
        : params.classes;
    const chunksOfClasses = chunkArray(targetClasses, 9);
    const titleBase =
      params.scope === 'grade' && params.gradeFilter
        ? `THỜI KHÓA BIỂU CHUNG KHỐI ${params.gradeFilter}`
        : 'THỜI KHÓA BIỂU CHUNG TOÀN TRƯỜNG';

    if (chunksOfClasses.length === 0) {
      drawPaginatedTable(doc, fonts, {
        title: titleBase,
        subtitle: subtitleBase,
        headers: ['Thông báo'],
        colWidths: [usableWidth],
        rows: [[{ text: 'Chưa có dữ liệu lớp học để xuất.' }]],
        startFreshPage: nextPageFlag(),
      });
    } else {
      chunksOfClasses.forEach((group, groupIdx) => {
        const slotColW = 78;
        const classColW = (usableWidth - slotColW) / group.length;
        const rows: TableCellSpec[][] = [];
        for (const day of days) {
          for (const sess of ['morning', 'afternoon'] as const) {
            const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
            for (const p of pList) {
              const sl = findSlot(day, sess, p);
              if (!sl) continue;
              const hasAnyEntry = params.entries.some((en) => en.timeSlotId === sl.id);
              if (!sl.isActive && !hasAnyEntry) continue;
              const row: TableCellSpec[] = [
                {
                  text: `T${day} · ${sess === 'morning' ? 'Sáng' : 'Chiều'} T${p}${
                    !sl.isActive ? '\n(Dự phòng)' : ''
                  }`,
                  bold: true,
                  bg: !sl.isActive ? '#FEF3C7' : '#F8FAFC',
                },
              ];
              for (const c of group) {
                const e = params.entries.find(
                  (en) => en.classId === c.id && en.timeSlotId === sl.id
                );
                if (!e) {
                  row.push({ text: '—', textColor: '#94A3B8' });
                } else {
                  const subj = subjMap.get(e.subjectId);
                  const t = teacherMap.get(e.teacherId);
                  const shortName = formatShortTeacherName(t?.fullName);
                  const isHrFallback = Boolean(
                    subj?.requiredRoomType &&
                      subj.requiredRoomType !== 'homeroom' &&
                      c.homeroomRoomId &&
                      e.roomId === c.homeroomRoomId
                  );
                  const isSatHighlight = isSatParityPdf(c, subj?.code) || !sl.isActive;
                  const satNote = getSatParityPdfNote(c, subj?.code, !sl.isActive);
                  row.push({
                    text: `${subj?.name || ''}${shortName ? `\n${shortName}` : ''}${
                      isHrFallback ? '\n[P.GVCN]' : ''
                    }${satNote}`,
                    bg: isSatHighlight ? '#DBEAFE' : undefined,
                  });
                }
              }
              rows.push(row);
            }
          }
        }
        drawPaginatedTable(doc, fonts, {
          title:
            chunksOfClasses.length > 1
              ? `${titleBase} (Nhóm lớp ${groupIdx + 1}/${chunksOfClasses.length}: ${group[0].code}–${group[group.length - 1].code})`
              : titleBase,
          subtitle: subtitleBase,
          headers: ['Thứ / Buổi / Tiết', ...group.map((c) => c.code)],
          colWidths: [slotColW, ...group.map(() => classColW)],
          rows,
          fontSize: 7.2,
          headerFontSize: 8,
          cellPaddingX: 3,
          cellPaddingY: 3,
          startFreshPage: nextPageFlag(),
        });
      });
    }
  } else if (params.scope === 'class') {
    const targetClasses = params.filterId
      ? params.classes.filter((c) => c.id === params.filterId)
      : params.classes;
    for (const cls of targetClasses) {
      renderWeeklyGridPage({
        title: `THỜI KHÓA BIỂU ${cls.name.toUpperCase()} – GVCN: ${cls.homeroomTeacherName}`,
        subtitle: `Phòng học chính: ${cls.homeroomRoomName}  |  ${subtitleBase}`,
        getCellText: (_d, _sess, _p, sl) => {
          if (!sl) return { text: 'Nghỉ', bg: '#F1F5F9', textColor: '#64748B' };
          const e = params.entries.find((en) => en.classId === cls.id && en.timeSlotId === sl.id);
          if (!sl.isActive && !e) {
            return { text: 'Nghỉ', bg: '#F1F5F9', textColor: '#64748B' };
          }
          if (!e) return { text: '—', textColor: '#94A3B8' };
          const subj = subjMap.get(e.subjectId);
          const t = teacherMap.get(e.teacherId);
          const r = e.roomId ? roomMap.get(e.roomId) : null;
          const isHrFallback = Boolean(
            subj?.requiredRoomType &&
              subj.requiredRoomType !== 'homeroom' &&
              cls.homeroomRoomId &&
              e.roomId === cls.homeroomRoomId
          );
          const isSatHighlight = isSatParityPdf(cls, subj?.code) || !sl.isActive;
          const satParity = getSatParityPdfNote(cls, subj?.code, !sl.isActive);
          return {
            text: `${subj?.name || ''}\n${t?.fullName || ''}${r ? ` · ${r.code}` : ''}${
              isHrFallback ? '\n(Phòng GVCN)' : ''
            }${satParity}`,
            bg: isSatHighlight ? '#DBEAFE' : undefined,
          };
        },
      });
    }
  } else if (params.scope === 'teacher') {
    const targetTeachers = params.filterId
      ? params.teachers.filter((t) => t.id === params.filterId)
      : params.teachers;
    for (const t of targetTeachers) {
      renderTeacherPage(t, 'THỜI KHÓA BIỂU GIÁO VIÊN');
    }
  } else if (params.scope === 'gvbm_teachers') {
    const gvbmList = params.teachers.filter((t) => isSubjectTeacherGVBM(t, homeroomTeacherIds));
    const targetTeachers = params.filterId
      ? gvbmList.filter((t) => t.id === params.filterId)
      : gvbmList;
    if (targetTeachers.length === 0) {
      drawPaginatedTable(doc, fonts, {
        title: 'THỜI KHÓA BIỂU RIÊNG TỪNG GIÁO VIÊN BỘ MÔN',
        subtitle: subtitleBase,
        headers: ['Thông báo'],
        colWidths: [usableWidth],
        rows: [[{ text: 'Chưa có giáo viên bộ môn nào trong danh sách năm học này.' }]],
        startFreshPage: nextPageFlag(),
      });
    } else {
      for (const t of targetTeachers) {
        renderTeacherPage(t, 'THỜI KHÓA BIỂU GIÁO VIÊN BỘ MÔN');
      }
    }
  } else if (params.scope === 'non_homeroom_teachers') {
    const nonHomeroomTeachers = params.teachers.filter((t) =>
      isNonHomeroomTeacher(t, homeroomTeacherIds)
    );
    const chunksOfTeachers = chunkArray(nonHomeroomTeachers, 8);
    if (chunksOfTeachers.length === 0) {
      drawPaginatedTable(doc, fonts, {
        title: 'THỜI KHÓA BIỂU CHUNG TOÀN THỂ GIÁO VIÊN (TRỪ GIÁO VIÊN CHỦ NHIỆM)',
        subtitle: subtitleBase,
        headers: ['Thông báo'],
        colWidths: [usableWidth],
        rows: [[{ text: 'Chưa có giáo viên không chủ nhiệm nào trong danh sách.' }]],
        startFreshPage: nextPageFlag(),
      });
    } else {
      chunksOfTeachers.forEach((group, groupIdx) => {
        const slotColW = 78;
        const teacherColW = (usableWidth - slotColW) / group.length;
        const rows: TableCellSpec[][] = [];
        for (const day of days) {
          for (const sess of ['morning', 'afternoon'] as const) {
            const pList = sess === 'morning' ? morningPeriods : afternoonPeriods;
            for (const p of pList) {
              const sl = findSlot(day, sess, p);
              if (!sl) continue;
              const hasAnyEntry = params.entries.some(
                (en) => en.timeSlotId === sl.id && nonHomeroomTeachers.some((t) => t.id === en.teacherId)
              );
              if (!sl.isActive && !hasAnyEntry) continue;
              const row: TableCellSpec[] = [
                {
                  text: `T${day} · ${sess === 'morning' ? 'Sáng' : 'Chiều'} T${p}`,
                  bold: true,
                  bg: !sl.isActive ? '#FEF3C7' : '#F8FAFC',
                },
              ];
              for (const t of group) {
                const e = params.entries.find(
                  (en) => en.teacherId === t.id && en.timeSlotId === sl.id
                );
                if (!e) {
                  row.push({ text: '—', textColor: '#94A3B8' });
                } else {
                  const subj = subjMap.get(e.subjectId);
                  const cls = classMap.get(e.classId);
                  const r = e.roomId ? roomMap.get(e.roomId) : null;
                  const isHrFallback = Boolean(
                    subj?.requiredRoomType &&
                      subj.requiredRoomType !== 'homeroom' &&
                      cls?.homeroomRoomId &&
                      e.roomId === cls.homeroomRoomId
                  );
                  const isSatHighlight = isSatParityPdf(cls, subj?.code) || !sl.isActive;
                  const satNote = getSatParityPdfNote(cls, subj?.code, !sl.isActive);
                  row.push({
                    text: `${cls?.code || ''} · ${subj?.name || ''}${r ? `\n${r.code}` : ''}${
                      isHrFallback ? ' [P.GVCN]' : ''
                    }${satNote}`,
                    bg: isSatHighlight ? '#DBEAFE' : undefined,
                  });
                }
              }
              rows.push(row);
            }
          }
        }
        drawPaginatedTable(doc, fonts, {
          title:
            chunksOfTeachers.length > 1
              ? `TKB CHUNG GIÁO VIÊN (TRỪ GVCN) – Nhóm ${groupIdx + 1}/${chunksOfTeachers.length}`
              : 'THỜI KHÓA BIỂU CHUNG TOÀN THỂ GIÁO VIÊN (TRỪ GIÁO VIÊN CHỦ NHIỆM)',
          subtitle: subtitleBase,
          headers: ['Thứ / Buổi / Tiết', ...group.map((t) => `${t.fullName}\n(${t.position})`)],
          colWidths: [slotColW, ...group.map(() => teacherColW)],
          rows,
          fontSize: 7.1,
          headerFontSize: 7.5,
          cellPaddingX: 3,
          cellPaddingY: 3,
          startFreshPage: nextPageFlag(),
        });
      });
    }
  } else if (params.scope === 'room') {
    const targetRooms = params.filterId
      ? params.rooms.filter((r) => r.id === params.filterId)
      : params.rooms;
    for (const rm of targetRooms) {
      renderWeeklyGridPage({
        title: `LỊCH SỬ DỤNG PHÒNG: ${rm.name.toUpperCase()} (${rm.code})`,
        subtitle: subtitleBase,
        getCellText: (_d, _sess, _p, sl) => {
          if (!sl) return { text: 'Nghỉ', bg: '#F1F5F9', textColor: '#64748B' };
          const cellList = params.entries.filter((en) => en.roomId === rm.id && en.timeSlotId === sl.id);
          if (cellList.length === 0) return { text: 'Trống', textColor: '#94A3B8' };
          return {
            text: cellList
              .map((e) => {
                const cls = classMap.get(e.classId);
                const subj = subjMap.get(e.subjectId);
                const t = teacherMap.get(e.teacherId);
                return `${cls?.code || ''} · ${subj?.name || ''}\n${formatShortTeacherName(t?.fullName)}`;
              })
              .join('\n---\n'),
          };
        },
      });
    }
  } else if (params.scope === 'subject') {
    const targetSubjects = params.filterId
      ? params.subjects.filter((s) => s.id === params.filterId)
      : params.subjects;
    for (const s of targetSubjects) {
      renderWeeklyGridPage({
        title: `THỜI KHÓA BIỂU MÔN HỌC: ${s.name.toUpperCase()} (${s.code})`,
        subtitle: subtitleBase,
        getCellText: (_d, _sess, _p, sl) => {
          if (!sl) return { text: 'Nghỉ', bg: '#F1F5F9', textColor: '#64748B' };
          const cellList = params.entries.filter((en) => en.subjectId === s.id && en.timeSlotId === sl.id);
          if (cellList.length === 0) return { text: '—', textColor: '#94A3B8' };
          return {
            text: cellList
              .map((e) => {
                const cls = classMap.get(e.classId);
                const t = teacherMap.get(e.teacherId);
                return `${cls?.code || ''} · ${formatShortTeacherName(t?.fullName)}`;
              })
              .join('\n'),
          };
        },
      });
    }
  } else if (params.scope === 'assignments') {
    const rows: TableCellSpec[][] = params.assignments.map((a) => [
      { text: a.teacherCode, align: 'center', bold: true },
      { text: a.teacherName, align: 'left' },
      { text: a.subjectName, align: 'left' },
      { text: a.classCode, align: 'center' },
      { text: String(a.periodsPerWeek), align: 'right' },
      { text: a.assignmentType, align: 'center' },
    ]);
    drawPaginatedTable(doc, fonts, {
      title: 'BẢNG PHÂN CÔNG CHUYÊN MÔN TOÀN TRƯỜNG',
      subtitle: subtitleBase,
      headers: ['Mã GV', 'Họ và tên', 'Môn học', 'Lớp', 'Tiết/tuần', 'Loại phân công'],
      colWidths: [70, 200, 190, 75, 80, usableWidth - 615],
      rows,
      startFreshPage: nextPageFlag(),
    });

    const allDuties = params.otherDuties || [];
    const dutyRows: TableCellSpec[][] =
      allDuties.length === 0
        ? [[{ text: '—', align: 'center' }, { text: 'Chưa có phân công nhiệm vụ khác', align: 'left' }, { text: '—', align: 'left' }, { text: '0', align: 'right' }, { text: '—', align: 'left' }]]
        : allDuties.map((d) => [
            { text: d.teacherCode, align: 'center', bold: true },
            { text: d.teacherName, align: 'left' },
            { text: d.dutyName, align: 'left', bold: true },
            { text: `+${d.equivalentPeriods}t`, align: 'right', bold: true },
            { text: d.notes || '—', align: 'left' },
          ]);
    drawPaginatedTable(doc, fonts, {
      title: 'BẢNG PHÂN CÔNG NHIỆM VỤ KHÁC BÙ TIẾT THIẾU',
      subtitle: subtitleBase,
      headers: ['Mã GV', 'Họ và tên', 'Nhiệm vụ khác', 'Tiết QĐ', 'Ghi chú phân công'],
      colWidths: [68, 165, 195, 65, usableWidth - 493],
      rows: dutyRows,
      startFreshPage: nextPageFlag(),
    });
  } else if (params.scope === 'reports_gaps') {
    const gaps = params.diagnostics?.teacherGaps || [];
    const rows: TableCellSpec[][] =
      gaps.length === 0
        ? [[{ text: '—' }, { text: 'Không có tiết trống xen giữa trong phương án này.', align: 'left' }, { text: '0', align: 'right' }, { text: 'Tối ưu', align: 'left' }]]
        : gaps.map((g) => [
            { text: g.teacherCode, align: 'center', bold: true },
            { text: g.teacherName, align: 'left' },
            { text: String(g.gapCount), align: 'right', bold: true },
            { text: g.details.join('; ') || 'Không có tiết trống xen giữa', align: 'left' },
          ]);
    drawPaginatedTable(doc, fonts, {
      title: 'BÁO CÁO THỐNG KÊ TIẾT TRỐNG GIÁO VIÊN',
      subtitle: subtitleBase,
      headers: ['Mã GV', 'Họ và tên', 'Số tiết trống', 'Chi tiết khung giờ trống'],
      colWidths: [80, 200, 95, usableWidth - 375],
      rows,
      startFreshPage: nextPageFlag(),
    });
  } else if (params.scope === 'reports_teacher_load') {
    const dutiesByTeacher = new Map<number, NonNullable<PdfExportParams['otherDuties']>>();
    for (const d of params.otherDuties || []) {
      const list = dutiesByTeacher.get(d.teacherId) || [];
      list.push(d);
      dutiesByTeacher.set(d.teacherId, list);
    }
    const rows: TableCellSpec[][] = params.teachers.map((t) => {
      const breakdown = calculateTeacherQuotaBreakdown({
        roles: t.roles,
        position: t.position,
        baseQuotaPeriods: t.baseQuotaPeriods ?? PRIMARY_STANDARD_QUOTA,
        dutyReductions: t.dutyReductions ?? [],
      });
      const reductionLabels = [
        ...breakdown.statutoryItems.map((i) => `${i.code} -${i.periodsReduced}t`),
        ...breakdown.customItems.map((i) => `${i.title} -${i.periodsReduced}t`),
      ];
      const tDuties = dutiesByTeacher.get(t.id) || [];
      const otherDutyPeriods =
        t.otherDutyPeriods ?? tDuties.reduce((sum, d) => sum + d.equivalentPeriods, 0);
      const totalPeriods = t.assignedPeriods + otherDutyPeriods;
      const dutyTexts = tDuties.map(
        (d) => `${d.dutyName} (+${d.equivalentPeriods}t)${d.notes ? `: ${d.notes}` : ''}`
      );
      const diff = totalPeriods - t.quotaPeriods;
      return [
        { text: t.code, align: 'center', bold: true },
        { text: t.fullName, align: 'left' },
        { text: `${t.department}${reductionLabels.length ? `\nGiảm: ${reductionLabels.join(', ')}` : ''}`, align: 'left' },
        { text: String(t.quotaPeriods), align: 'right' },
        { text: String(t.assignedPeriods), align: 'right', bold: true },
        { text: dutyTexts.length ? dutyTexts.join('\n') : '—', align: 'left' },
        { text: String(totalPeriods), align: 'right', bold: true },
        { text: diff > 0 ? `+${diff} vượt` : diff === 0 ? 'Đủ chuẩn' : `Thiếu ${-diff}t`, align: 'right' },
      ];
    });
    drawPaginatedTable(doc, fonts, {
      title: 'BÁO CÁO ĐỐI CHIẾU TẢI GIẢNG DẠY & NHIỆM VỤ KHÁC GIÁO VIÊN',
      subtitle: subtitleBase,
      headers: ['Mã GV', 'Họ và tên', 'Tổ & Giảm tiết', 'Định mức', 'Dạy', 'Nhiệm vụ khác & Ghi chú', 'Tổng', 'Chênh lệch'],
      colWidths: [55, 130, 145, 55, 45, usableWidth - 545, 45, 70],
      rows,
      startFreshPage: nextPageFlag(),
    });
  } else if (params.scope === 'reports_class_quota') {
    const assignedByClass = new Map<string, number>();
    for (const a of params.assignments) {
      assignedByClass.set(a.classCode, (assignedByClass.get(a.classCode) || 0) + a.periodsPerWeek);
    }
    const rows: TableCellSpec[][] = params.classes.map((c) => {
      const req = c.requiredPeriods || 0;
      const assigned = assignedByClass.get(c.code) || 0;
      const diff = assigned - req;
      return [
        { text: c.name, align: 'center', bold: true },
        { text: `Khối ${c.grade}`, align: 'center' },
        { text: c.homeroomTeacherName, align: 'left' },
        { text: String(req), align: 'right' },
        { text: String(assigned), align: 'right', bold: true },
        {
          text: diff === 0 ? 'Khớp định mức' : diff < 0 ? `Thiếu ${-diff} tiết` : `Thừa ${diff} tiết`,
          align: 'right',
        },
      ];
    });
    drawPaginatedTable(doc, fonts, {
      title: 'BÁO CÁO ĐỐI CHIẾU ĐỊNH MỨC LỚP HỌC',
      subtitle: subtitleBase,
      headers: ['Lớp', 'Khối', 'GV chủ nhiệm', 'Định mức', 'Đã phân công', 'Trạng thái'],
      colWidths: [85, 70, usableWidth - 430, 85, 95, 95],
      rows,
      startFreshPage: nextPageFlag(),
    });
  }

  doc.end();
  return done;
}
