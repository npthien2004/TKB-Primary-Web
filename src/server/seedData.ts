import { db } from '../db/index.ts';
import {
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
} from '../db/schema.ts';
import { eq } from 'drizzle-orm';

export const DEFAULT_CONSTRAINTS = [
  { code: 'HC01', name: 'Không trùng giáo viên cùng tiết', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Một giáo viên không dạy hai lớp cùng một tiết.' },
  { code: 'HC02', name: 'Không trùng lớp cùng tiết', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Một lớp không học hai môn cùng một tiết.' },
  { code: 'HC03', name: 'Không trùng phòng học cùng thời điểm', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Một phòng không phục vụ hai lớp cùng một thời điểm.' },
  { code: 'HC04', name: 'Đủ số tiết từng môn/lớp theo phân công', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Đảm bảo xếp đủ 100% số tiết theo kế hoạch và phân công chuyên môn.' },
  { code: 'HC05', name: 'Đúng giáo viên, môn và lớp được phân công', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Không tự ý thay đổi giáo viên, môn hoặc lớp phân công.' },
  { code: 'HC06', name: 'Tối đa 4 tiết mỗi buổi sáng', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Mỗi lớp và mỗi giáo viên không xếp quá 4 tiết trong một buổi sáng.' },
  { code: 'HC07', name: 'Tối đa 3 tiết buổi chiều (tối đa 7 tiết/ngày)', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Mỗi lớp và mỗi giáo viên không xếp quá 3 tiết buổi chiều; mỗi giáo viên dạy tối đa 7 tiết/ngày (4 tiết sáng + 3 tiết chiều).' },
  { code: 'HC08', name: 'Chỉ xếp trong khung giờ đã cấu hình', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Chỉ sử dụng các buổi/tiết đang kích hoạt trong khung thời gian.' },
  { code: 'HC09', name: 'GVCN dạy môn không chuyên tại lớp mình', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Giáo viên chủ nhiệm giảng dạy các môn văn hóa tại lớp chủ nhiệm theo phân công.' },
  { code: 'HC10', name: 'Giữ nguyên toàn bộ tiết khóa cứng', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Thuật toán tuyệt đối không di chuyển hoặc thay đổi các tiết khóa cứng.' },
  { code: 'HC11', name: 'Đúng phòng của GVCN / phòng chuyên biệt', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Sử dụng phòng của GVCN theo lớp, trừ môn yêu cầu phòng chức năng riêng.' },
  { code: 'HC12', name: 'Đảm bảo sức chứa phòng học', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Không xếp lớp vào phòng đang bảo trì hoặc không đủ sức chứa.' },
  { code: 'HC13', name: 'Tuân thủ giới hạn tiết liên tiếp bắt buộc', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Không vượt quá giới hạn tiết liên tiếp tối đa của môn hoặc giáo viên.' },
  { code: 'HC14', name: 'Không tạo tiết thừa ngoài phân công', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Tổng tiết được xếp bằng chính xác tổng tiết đã phân công.' },
  { code: 'HC15', name: 'Không trùng lịch giữa các vai trò kiêm nhiệm', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Giáo viên có một mã duy nhất; không trùng tiết giữa GVCN, GVBM, Tổng phụ trách, BGH.' },
  { code: 'HC16', name: 'Kiểm soát quyền sửa dữ liệu & TKB đã duyệt', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Chỉ tài khoản có thẩm quyền mới được chỉnh sửa dữ liệu hoặc TKB đã duyệt.' },
  { code: 'HC17', name: 'Quy tắc lớp điểm lẻ ra điểm chính học Tin học', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Lớp điểm lẻ đến điểm chính học Tin học phải học liên tục 2 tiết (Tiết 1–2) rồi mới học môn kèm theo (GDTC, HĐTN...); tuần chẵn học, tuần lẻ nghỉ; Chiều Thứ 6 chỉ học 2 tiết Tin học rồi về.' },
  { code: 'HC18', name: 'Giới hạn số tiết/ngày và buổi nghỉ riêng GV', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Tuân thủ ngày nghỉ, buổi nghỉ và số tiết tối đa mỗi ngày theo cấu hình riêng của từng giáo viên.' },
  { code: 'HC19', name: 'Đủ 4 tiết sáng, 3 tiết chiều cho mỗi lớp (GVCN + GVBM)', constraintType: 'hard', weight: 100, isEnabled: true, description: 'Mỗi lớp của GVCN phải học liên tục đủ 4 tiết buổi sáng và 3 tiết buổi chiều (tính cả GVCN và GVBM, không trống tiết giữa buổi); riêng Chiều Thứ 6 nếu học Tin học thì chỉ học 2 tiết (Tiết 1–2) rồi về, không học môn khác.' },
  { code: 'SC01', name: 'Giảm tiết trống xen giữa của giáo viên', constraintType: 'soft', weight: 95, isEnabled: true, description: 'Ưu tiên rất cao: tối thiểu khoảng trống giữa tiết đầu và tiết cuối trong cùng một buổi của giáo viên.' },
  { code: 'SC02', name: 'Ưu tiên môn Toán vào buổi sáng', constraintType: 'soft', weight: 90, isEnabled: true, description: 'Ưu tiên rất cao: xếp tiết Toán vào buổi sáng, chỉ chuyển chiều khi thật cần thiết.' },
  { code: 'SC03', name: 'Ưu tiên môn Tiếng Việt vào buổi sáng', constraintType: 'soft', weight: 90, isEnabled: true, description: 'Ưu tiên rất cao: xếp tiết Tiếng Việt vào buổi sáng và báo cáo nếu có tiết buổi chiều.' },
  { code: 'SC04', name: 'Phân bố môn học hợp lý trong tuần', constraintType: 'soft', weight: 75, isEnabled: true, description: 'Ưu tiên cao: dàn đều các môn trong tuần, tránh dồn vào một vài ngày.' },
  { code: 'SC05', name: 'Hạn chế 3 tiết liên tiếp không cần thiết', constraintType: 'soft', weight: 70, isEnabled: true, description: 'Ưu tiên cao: giảm số lượt dạy 3 tiết liên tiếp khi có thể bố trí hợp lý hơn.' },
  { code: 'SC06', name: 'Tôn trọng nguyện vọng giáo viên', constraintType: 'soft', weight: 55, isEnabled: true, description: 'Ưu tiên trung bình: hạn chế xếp vào các khung giờ giáo viên đăng ký nguyện vọng.' },
  { code: 'SC07', name: 'Hạn chế dồn nhiều tiết cùng môn trong ngày', constraintType: 'soft', weight: 65, isEnabled: true, description: 'Tránh xếp quá nhiều tiết cùng một môn trong một ngày cho cùng một lớp.' },
  { code: 'SC08', name: 'Tránh tiết cuối buổi với môn chỉ định', constraintType: 'soft', weight: 45, isEnabled: true, description: 'Hạn chế xếp các môn cần tập trung cao vào tiết cuối buổi học.' },
  { code: 'SC09', name: 'Phân bố tiết dạy tương đối đều trong tuần', constraintType: 'soft', weight: 50, isEnabled: true, description: 'Cân bằng số tiết giảng dạy theo các ngày trong tuần cho từng giáo viên.' },
];

export function buildDefaultTimeSlots(schoolYearId: number) {
  const morningTimes = [
    { p: 1, start: '07:00', end: '07:35' },
    { p: 2, start: '07:35', end: '08:10' },
    { p: 3, start: '08:10', end: '08:45' },
    { p: 4, start: '09:05', end: '09:40' },
  ];
  const afternoonTimes = [
    { p: 1, start: '14:20', end: '14:55' },
    { p: 2, start: '15:15', end: '15:50' },
    { p: 3, start: '15:50', end: '16:25' },
  ];

  const rows: {
    schoolYearId: number;
    dayOfWeek: number;
    session: string;
    periodNumber: number;
    startTime: string;
    endTime: string;
    isActive: boolean;
    label: string;
  }[] = [];

  for (let day = 2; day <= 6; day++) {
    for (const m of morningTimes) {
      rows.push({
        schoolYearId,
        dayOfWeek: day,
        session: 'morning',
        periodNumber: m.p,
        startTime: m.start,
        endTime: m.end,
        isActive: true,
        label: `Thứ ${day} – Sáng Tiết ${m.p}`,
      });
    }
    for (const a of afternoonTimes) {
      // Cấu hình mặc định 4 buổi chiều hoạt động (Thứ 2, 3, 4, 5) – người dùng có thể bật/tắt bất kỳ buổi nào
      rows.push({
        schoolYearId,
        dayOfWeek: day,
        session: 'afternoon',
        periodNumber: a.p,
        startTime: a.start,
        endTime: a.end,
        isActive: day !== 6,
        label: `Thứ ${day} – Chiều Tiết ${a.p}`,
      });
    }
  }
  return rows;
}

export async function initializeEmptySchoolYearDefaults(schoolYearId: number) {
  await db.insert(timeSlots).values(buildDefaultTimeSlots(schoolYearId)).onConflictDoNothing();
  await db
    .insert(constraintsConfig)
    .values(DEFAULT_CONSTRAINTS.map((c) => ({ ...c, schoolYearId })))
    .onConflictDoNothing();
}

/**
 * Tạo bộ dữ liệu mẫu hoàn chỉnh đúng quy mô đặc tả mục 2.2 & 12.4:
 * - 28 giáo viên thực tế (GV01..GV28, mỗi người 1 mã duy nhất)
 * - 16 giáo viên chủ nhiệm (16 lớp từ Khối 1 đến Khối 5)
 * - 19 lượt đảm nhiệm môn chuyên có kiêm nhiệm
 * - Tổng phụ trách Đội (GV27) có tiết giảng dạy & tiết hoạt động Đội khóa cứng
 * - Phó Hiệu trưởng (GV28) dạy môn Đạo đức
 * - 16 phòng học chính + 8 phòng chức năng
 * - 9 buổi/tuần (tối đa 32 tiết/tuần; lớp học 28-31 tiết thực tế)
 */
export async function seedSampleSchoolYear(customCode?: string, customName?: string) {
  const code = customCode || '2025-2026';
  const name = customName || 'Năm học 2025 – 2026 (Dữ liệu mẫu 28 GV / 16 lớp)';

  const existing = await db.select().from(schoolYears).where(eq(schoolYears.code, code)).limit(1);
  if (existing.length > 0) {
    return existing[0];
  }

  const [sy] = await db
    .insert(schoolYears)
    .values({
      code,
      name,
      startDate: '2025-09-05',
      endDate: '2026-05-31',
      status: 'active',
      isSample: true,
      notes: 'Bộ dữ liệu mẫu thử nghiệm theo đúng quy mô đặc tả: 28 GV, 16 GVCN, 19 lượt chuyên có kiêm nhiệm, TPT Đội và Phó Hiệu trưởng.',
    })
    .returning();

  const schoolYearId = sy.id;

  // 1. Time slots & Constraints
  const insertedSlots = await db
    .insert(timeSlots)
    .values(buildDefaultTimeSlots(schoolYearId))
    .returning();

  await db
    .insert(constraintsConfig)
    .values(DEFAULT_CONSTRAINTS.map((c) => ({ ...c, schoolYearId })));

  // 2. Subjects (13 môn chuẩn GDPT 2018 Tiểu học)
  const subjectDefs = [
    { code: 'TV', name: 'Tiếng Việt', subjectType: 'core', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'morning', maxPerDay: 2, allowConsecutive: true, maxConsecutive: 2, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#DBEAFE' },
    { code: 'TOAN', name: 'Toán', subjectType: 'core', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'morning', maxPerDay: 2, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: true, colorHex: '#E0E7FF' },
    { code: 'TA', name: 'Tiếng Anh', subjectType: 'specialist', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'none', maxPerDay: 2, allowConsecutive: true, maxConsecutive: 2, requiredRoomType: 'english', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#FEF3C7' },
    { code: 'TIN', name: 'Tin học', subjectType: 'specialist', applicableGrades: [3, 4, 5], allowedSession: 'both', preferredSession: 'none', maxPerDay: 2, allowConsecutive: true, maxConsecutive: 2, requiredRoomType: 'it', allowHomeroomFallback: false, avoidLastPeriod: false, colorHex: '#CCFBF1' },
    { code: 'GDTC', name: 'Giáo dục thể chất', subjectType: 'specialist', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'afternoon', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'pe', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#DCFCE7' },
    { code: 'AN', name: 'Âm nhạc', subjectType: 'specialist', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'afternoon', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'music', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#FCE7F3' },
    { code: 'MT', name: 'Mỹ thuật', subjectType: 'specialist', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'afternoon', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'art', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#FFEDD5' },
    { code: 'DD', name: 'Đạo đức', subjectType: 'core', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'none', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#F3E8FF' },
    { code: 'TNXH', name: 'Tự nhiên và Xã hội', subjectType: 'core', applicableGrades: [1, 2, 3], allowedSession: 'both', preferredSession: 'none', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#ECFCCB' },
    { code: 'KH', name: 'Khoa học', subjectType: 'core', applicableGrades: [4, 5], allowedSession: 'both', preferredSession: 'none', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#E0F2FE' },
    { code: 'LSDL', name: 'Lịch sử và Địa lý', subjectType: 'core', applicableGrades: [4, 5], allowedSession: 'both', preferredSession: 'none', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#FEF9C3' },
    { code: 'CN', name: 'Công nghệ', subjectType: 'specialist', applicableGrades: [3, 4, 5], allowedSession: 'both', preferredSession: 'afternoon', maxPerDay: 1, allowConsecutive: false, maxConsecutive: 1, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#F1F5F9' },
    { code: 'HDTN', name: 'Hoạt động trải nghiệm', subjectType: 'activity', applicableGrades: [1, 2, 3, 4, 5], allowedSession: 'both', preferredSession: 'afternoon', maxPerDay: 2, allowConsecutive: true, maxConsecutive: 2, requiredRoomType: 'homeroom', allowHomeroomFallback: true, avoidLastPeriod: false, colorHex: '#E2E8F0' },
  ];

  const insertedSubjects = await db
    .insert(subjects)
    .values(subjectDefs.map((s) => ({ ...s, schoolYearId })))
    .returning();
  const subjByCode = new Map(insertedSubjects.map((s) => [s.code, s]));

  // 3. Subject Requirements by grade (Khối 1: 28 tiết, Khối 2: 28 tiết, Khối 3: 29 tiết, Khối 4: 31 tiết, Khối 5: 31 tiết)
  const reqMatrix: Record<number, Record<string, number>> = {
    1: { TV: 10, TOAN: 5, TA: 2, GDTC: 2, AN: 1, MT: 1, DD: 1, TNXH: 2, HDTN: 3, TIN: 0, KH: 0, LSDL: 0, CN: 0 }, // 27 tiết
    2: { TV: 10, TOAN: 5, TA: 2, GDTC: 2, AN: 1, MT: 1, DD: 1, TNXH: 2, HDTN: 3, TIN: 0, KH: 0, LSDL: 0, CN: 0 }, // 27 tiết
    3: { TV: 7, TOAN: 5, TA: 4, TIN: 1, GDTC: 2, AN: 1, MT: 1, DD: 1, TNXH: 2, CN: 1, HDTN: 3, KH: 0, LSDL: 0 }, // 28 tiết
    4: { TV: 7, TOAN: 5, TA: 4, TIN: 1, GDTC: 2, AN: 1, MT: 1, DD: 1, KH: 2, LSDL: 2, CN: 1, HDTN: 3, TNXH: 0 }, // 30 tiết
    5: { TV: 7, TOAN: 5, TA: 4, TIN: 1, GDTC: 2, AN: 1, MT: 1, DD: 1, KH: 2, LSDL: 2, CN: 1, HDTN: 3, TNXH: 0 }, // 30 tiết
  };

  const reqRows: { schoolYearId: number; grade: number; subjectId: number; periodsPerWeek: number }[] = [];
  for (const [gradeStr, map] of Object.entries(reqMatrix)) {
    const grade = Number(gradeStr);
    for (const [subCode, periods] of Object.entries(map)) {
      const s = subjByCode.get(subCode);
      if (s && periods > 0) {
        reqRows.push({ schoolYearId, grade, subjectId: s.id, periodsPerWeek: periods });
      }
    }
  }
  await db.insert(subjectRequirements).values(reqRows);

  // 4. Rooms: 16 phòng học chính + 8 phòng chức năng
  const roomDefs = [
    // Phòng chính khối 1-5
    { code: 'P101', name: 'Phòng 101 (Tầng 1)', roomType: 'homeroom', capacity: 38, notes: 'Phòng chính lớp 1A' },
    { code: 'P102', name: 'Phòng 102 (Tầng 1)', roomType: 'homeroom', capacity: 38, notes: 'Phòng chính lớp 1B' },
    { code: 'P103', name: 'Phòng 103 (Tầng 1)', roomType: 'homeroom', capacity: 38, notes: 'Phòng chính lớp 1C' },
    { code: 'P104', name: 'Phòng 104 (Tầng 1)', roomType: 'homeroom', capacity: 38, notes: 'Phòng chính lớp 2A' },
    { code: 'P105', name: 'Phòng 105 (Tầng 1)', roomType: 'homeroom', capacity: 38, notes: 'Phòng chính lớp 2B' },
    { code: 'P106', name: 'Phòng 106 (Tầng 1)', roomType: 'homeroom', capacity: 38, notes: 'Phòng chính lớp 2C' },
    { code: 'P201', name: 'Phòng 201 (Tầng 2)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 3A' },
    { code: 'P202', name: 'Phòng 202 (Tầng 2)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 3B' },
    { code: 'P203', name: 'Phòng 203 (Tầng 2)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 3C' },
    { code: 'P204', name: 'Phòng 204 (Tầng 2)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 3D' },
    { code: 'P205', name: 'Phòng 205 (Tầng 2)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 4A' },
    { code: 'P206', name: 'Phòng 206 (Tầng 2)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 4B' },
    { code: 'P301', name: 'Phòng 301 (Tầng 3)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 4C' },
    { code: 'P302', name: 'Phòng 302 (Tầng 3)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 5A' },
    { code: 'P303', name: 'Phòng 303 (Tầng 3)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 5B' },
    { code: 'P304', name: 'Phòng 304 (Tầng 3)', roomType: 'homeroom', capacity: 40, notes: 'Phòng chính lớp 5C' },
    // Phòng chức năng
    { code: 'P-TIN1', name: 'Phòng Tin học 1', roomType: 'it', capacity: 40, notes: '38 máy tính học sinh' },
    { code: 'P-TIN2', name: 'Phòng Tin học 2', roomType: 'it', capacity: 40, notes: '36 máy tính học sinh' },
    { code: 'P-ANH1', name: 'Phòng Ngoại ngữ 1', roomType: 'english', capacity: 40, notes: 'Bảng tương tác thông minh' },
    { code: 'P-ANH2', name: 'Phòng Ngoại ngữ 2', roomType: 'english', capacity: 40, notes: 'Phòng nghe nhìn Tiếng Anh' },
    { code: 'P-ANH3', name: 'Phòng Ngoại ngữ 3', roomType: 'english', capacity: 40, notes: 'Phòng học Tiếng Anh tăng cường' },
    { code: 'P-NHAC', name: 'Phòng Âm nhạc', roomType: 'music', capacity: 40, notes: 'Nhạc cụ và đàn organ' },
    { code: 'P-MT', name: 'Phòng Mỹ thuật', roomType: 'art', capacity: 40, notes: 'Bàn vẽ chuyên dụng' },
    { code: 'SAN-TD1', name: 'Sân Thể dục khu A', roomType: 'pe', capacity: 45, notes: 'Khu vực ngoài trời có mái che' },
    { code: 'SAN-TD2', name: 'Sân Thể dục khu B', roomType: 'pe', capacity: 45, notes: 'Nhà đa năng thể chất' },
  ];

  const insertedRooms = await db
    .insert(rooms)
    .values(roomDefs.map((r) => ({ ...r, schoolYearId, status: 'active' })))
    .returning();
  const roomByCode = new Map(insertedRooms.map((r) => [r.code, r]));

  // 5. 28 Giáo viên thực tế (GV01..GV28 – 16 GVCN + 10 GV chuyên có kiêm nhiệm + 1 TPT Đội + 1 Phó Hiệu trưởng)
  // Định mức chuẩn Bộ GD&ĐT tiểu học: 24 tiết/tuần; GVCN giảm 4 tiết; Tổ trưởng giảm 3 tiết; Tổ phó giảm 1 tiết; nhiệm vụ khác do BGH quy định.
  const teacherDefs = [
    // 16 GVCN (GV01..GV16)
    { code: 'GV01', fullName: 'Nguyễn Thị Mai Hoa', department: 'Tổ Khối 1', position: 'Tổ trưởng', roles: ['GVCN', 'Tổ trưởng'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 17, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV02', fullName: 'Trần Thị Thu Hằng', department: 'Tổ Khối 1', position: 'Tổ phó', roles: ['GVCN', 'Tổ phó'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 19, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV03', fullName: 'Lê Thị Minh Ngọc', department: 'Tổ Khối 1', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV04', fullName: 'Phạm Thị Lan Anh', department: 'Tổ Khối 2', position: 'Tổ trưởng', roles: ['GVCN', 'Tổ trưởng'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 17, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV05', fullName: 'Hoàng Thị Thanh Tâm', department: 'Tổ Khối 2', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV06', fullName: 'Vũ Thị Kim Dung', department: 'Tổ Khối 2', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV07', fullName: 'Đặng Thị Hồng Nhung', department: 'Tổ Khối 3', position: 'Tổ trưởng', roles: ['GVCN', 'Tổ trưởng'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 17, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV08', fullName: 'Bùi Thị Bích Phượng', department: 'Tổ Khối 3', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV09', fullName: 'Đỗ Thị Quỳnh Trang', department: 'Tổ Khối 3', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV10', fullName: 'Ngô Thị Phương Thảo', department: 'Tổ Khối 3', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'TNXH', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV11', fullName: 'Nguyễn Văn Hùng', department: 'Tổ Khối 4', position: 'Tổ trưởng', roles: ['GVCN', 'Tổ trưởng'], capableSubjects: ['TV', 'TOAN', 'DD', 'KH', 'LSDL', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 17, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV12', fullName: 'Lý Thị Thanh Huyền', department: 'Tổ Khối 4', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'KH', 'LSDL', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV13', fullName: 'Trương Thị Thu Hà', department: 'Tổ Khối 4', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'KH', 'LSDL', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV14', fullName: 'Phan Thị Mỹ Linh', department: 'Tổ Khối 5', position: 'Tổ trưởng', roles: ['GVCN', 'Tổ trưởng'], capableSubjects: ['TV', 'TOAN', 'DD', 'KH', 'LSDL', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 17, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV15', fullName: 'Võ Minh Quân', department: 'Tổ Khối 5', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'KH', 'LSDL', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV16', fullName: 'Dương Thị Kim Oanh', department: 'Tổ Khối 5', position: 'Giáo viên', roles: ['GVCN'], capableSubjects: ['TV', 'TOAN', 'DD', 'KH', 'LSDL', 'CN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 20, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    // 10 GV Chuyên biệt có kiêm nhiệm (19 lượt vai trò chuyên tính cùng GV27 & GV28)
    { code: 'GV17', fullName: 'Nguyễn Thị Hải Yến', department: 'Tổ Chuyên biệt', position: 'Tổ trưởng', roles: ['GVBM', 'Kiêm nhiệm', 'Tổ trưởng'], capableSubjects: ['TA', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 21, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV18', fullName: 'Trần Minh Đức', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM'], capableSubjects: ['TA'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV19', fullName: 'Lê Hoàng Bảo Trâm', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['TA', 'TIN'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV20', fullName: 'Phạm Quốc Bảo', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['TIN', 'CN'], baseQuotaPeriods: 24, quotaPeriods: 22, dutyReductions: [{ title: 'Quản lý phần mềm hồ sơ cán bộ công chức', periodsReduced: 2 }], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV21', fullName: 'Huỳnh Tấn Phát', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM'], capableSubjects: ['GDTC'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV22', fullName: 'Nguyễn Thanh Tùng', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['GDTC', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV23', fullName: 'Đinh Văn Khoa', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['GDTC', 'AN'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV24', fullName: 'Tô Thị Khánh Ly', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['AN', 'HDTN'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV25', fullName: 'Lâm Thị Thảo Vy', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['MT', 'CN'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    { code: 'GV26', fullName: 'Mai Xuân Trường', department: 'Tổ Chuyên biệt', position: 'Giáo viên', roles: ['GVBM', 'Kiêm nhiệm'], capableSubjects: ['MT', 'TIN'], baseQuotaPeriods: 24, quotaPeriods: 24, dutyReductions: [], maxConsecutive: 3, unavailableSlotKeys: [] },
    // Tổng phụ trách Đội (trong tổng 28 người)
    { code: 'GV27', fullName: 'Nguyễn Hoàng Nam', department: 'Tổ Chuyên biệt', position: 'Tổng phụ trách Đội', roles: ['Tổng phụ trách', 'GVBM'], capableSubjects: ['HDTN', 'DD'], baseQuotaPeriods: 10, quotaPeriods: 10, dutyReductions: [], maxConsecutive: 2, unavailableSlotKeys: [], preferences: 'Phụ trách sinh hoạt Đội cố định sáng Thứ 2 Tiết 1 tại lớp 5A' },
    // Phó Hiệu trưởng dạy Đạo đức (trong tổng 28 người)
    { code: 'GV28', fullName: 'Lê Thị Bích Ngọc', department: 'Ban giám hiệu', position: 'Phó Hiệu trưởng', roles: ['BGH', 'Hiệu phó', 'GVBM'], capableSubjects: ['DD'], baseQuotaPeriods: 4, quotaPeriods: 4, dutyReductions: [], maxConsecutive: 2, unavailableSlotKeys: [], preferences: 'Phó Hiệu trưởng giảng dạy Đạo đức khối 5 và lớp 4C' },
  ];

  const insertedTeachers = await db
    .insert(teachers)
    .values(
      teacherDefs.map((t) => ({
        ...t,
        schoolYearId,
        preferences: t.preferences || '',
        status: 'active',
      }))
    )
    .returning();
  const teacherByCode = new Map(insertedTeachers.map((t) => [t.code, t]));

  // 6. 16 Classes (Khối 1..5), mỗi lớp 1 GVCN và 1 Phòng học chính
  const classDefs = [
    { code: '1A', name: 'Lớp 1A', grade: 1, studentCount: 34, hrTeacher: 'GV01', hrRoom: 'P101' },
    { code: '1B', name: 'Lớp 1B', grade: 1, studentCount: 35, hrTeacher: 'GV02', hrRoom: 'P102' },
    { code: '1C', name: 'Lớp 1C', grade: 1, studentCount: 33, hrTeacher: 'GV03', hrRoom: 'P103' },
    { code: '2A', name: 'Lớp 2A', grade: 2, studentCount: 36, hrTeacher: 'GV04', hrRoom: 'P104' },
    { code: '2B', name: 'Lớp 2B', grade: 2, studentCount: 35, hrTeacher: 'GV05', hrRoom: 'P105' },
    { code: '2C', name: 'Lớp 2C', grade: 2, studentCount: 34, hrTeacher: 'GV06', hrRoom: 'P106' },
    { code: '3A', name: 'Lớp 3A', grade: 3, studentCount: 37, hrTeacher: 'GV07', hrRoom: 'P201' },
    { code: '3B', name: 'Lớp 3B', grade: 3, studentCount: 36, hrTeacher: 'GV08', hrRoom: 'P202' },
    { code: '3C', name: 'Lớp 3C', grade: 3, studentCount: 38, hrTeacher: 'GV09', hrRoom: 'P203' },
    { code: '3D', name: 'Lớp 3D', grade: 3, studentCount: 35, hrTeacher: 'GV10', hrRoom: 'P204' },
    { code: '4A', name: 'Lớp 4A', grade: 4, studentCount: 38, hrTeacher: 'GV11', hrRoom: 'P205' },
    { code: '4B', name: 'Lớp 4B', grade: 4, studentCount: 37, hrTeacher: 'GV12', hrRoom: 'P206' },
    { code: '4C', name: 'Lớp 4C', grade: 4, studentCount: 36, hrTeacher: 'GV13', hrRoom: 'P301' },
    { code: '5A', name: 'Lớp 5A', grade: 5, studentCount: 39, hrTeacher: 'GV14', hrRoom: 'P302' },
    { code: '5B', name: 'Lớp 5B', grade: 5, studentCount: 38, hrTeacher: 'GV15', hrRoom: 'P303' },
    { code: '5C', name: 'Lớp 5C', grade: 5, studentCount: 37, hrTeacher: 'GV16', hrRoom: 'P304' },
  ];

  const insertedClasses = await db
    .insert(classes)
    .values(
      classDefs.map((c) => ({
        schoolYearId,
        code: c.code,
        name: c.name,
        grade: c.grade,
        studentCount: c.studentCount,
        homeroomTeacherId: teacherByCode.get(c.hrTeacher)!.id,
        homeroomRoomId: roomByCode.get(c.hrRoom)!.id,
      }))
    )
    .returning();
  const classByCode = new Map(insertedClasses.map((c) => [c.code, c]));

  // 7. Teaching Assignments (phân công chuyên môn khớp định mức từng khối)
  const assignments: {
    schoolYearId: number;
    teacherId: number;
    subjectId: number;
    classId: number;
    periodsPerWeek: number;
    assignmentType: string;
    notes: string;
  }[] = [];

  const addAssign = (
    teacherCode: string,
    subjectCode: string,
    classCode: string,
    periodsPerWeek: number,
    assignmentType: string,
    notes = ''
  ) => {
    const t = teacherByCode.get(teacherCode);
    const s = subjByCode.get(subjectCode);
    const c = classByCode.get(classCode);
    if (!t || !s || !c || periodsPerWeek <= 0) return;
    assignments.push({
      schoolYearId,
      teacherId: t.id,
      subjectId: s.id,
      classId: c.id,
      periodsPerWeek,
      assignmentType,
      notes,
    });
  };

  // Môn chuyên phân bổ cân đối cho 16 lớp:
  // Tiếng Anh: tổng 52 tiết (K1: 6, K2: 6, K3: 16, K4: 12, K5: 12) -> GV17 (18t), GV18 (20t), GV19 (14t)
  const taMap: Record<string, string> = {
    '1A': 'GV17', '1B': 'GV17', '1C': 'GV17', '4A': 'GV17', '4B': 'GV17', '4C': 'GV17', // 2+2+2+4+4+4 = 18
    '3A': 'GV18', '3B': 'GV18', '3C': 'GV18', '3D': 'GV18', '2A': 'GV18', '2B': 'GV18', // 4+4+4+4+2+2 = 20
    '2C': 'GV19', '5A': 'GV19', '5B': 'GV19', '5C': 'GV19', // 2+4+4+4 = 14
  };
  // Tin học (K3-K5: 10 lớp x 1 tiết = 10 tiết): GV20 (6 lớp), GV19 kiêm (2 lớp), GV26 kiêm (2 lớp)
  const tinMap: Record<string, string> = {
    '3A': 'GV20', '3B': 'GV20', '3C': 'GV20', '3D': 'GV20', '4A': 'GV20', '4B': 'GV20',
    '4C': 'GV19', '5A': 'GV19',
    '5B': 'GV26', '5C': 'GV26',
  };
  // GDTC (16 lớp x 2 tiết = 32 tiết): GV21 (12t), GV22 (10t), GV23 (10t)
  const gdtcMap: Record<string, string> = {
    '1A': 'GV21', '1B': 'GV21', '1C': 'GV21', '2A': 'GV21', '2B': 'GV21', '2C': 'GV21',
    '3A': 'GV22', '3B': 'GV22', '3C': 'GV22', '3D': 'GV22', '4A': 'GV22',
    '4B': 'GV23', '4C': 'GV23', '5A': 'GV23', '5B': 'GV23', '5C': 'GV23',
  };
  // Âm nhạc (16 lớp x 1 tiết = 16 tiết): GV24 (12t), GV23 kiêm (4t)
  const anMap: Record<string, string> = {
    '1A': 'GV24', '1B': 'GV24', '1C': 'GV24', '2A': 'GV24', '2B': 'GV24', '2C': 'GV24',
    '3A': 'GV24', '3B': 'GV24', '3C': 'GV24', '3D': 'GV24', '4A': 'GV24', '4B': 'GV24',
    '4C': 'GV23', '5A': 'GV23', '5B': 'GV23', '5C': 'GV23',
  };
  // Mỹ thuật (16 lớp x 1 tiết = 16 tiết): GV25 (10t), GV26 (6t)
  const mtMap: Record<string, string> = {
    '1A': 'GV25', '1B': 'GV25', '1C': 'GV25', '2A': 'GV25', '2B': 'GV25',
    '2C': 'GV25', '3A': 'GV25', '3B': 'GV25', '3C': 'GV25', '3D': 'GV25',
    '4A': 'GV26', '4B': 'GV26', '4C': 'GV26', '5A': 'GV26', '5B': 'GV26', '5C': 'GV26',
  };
  // Công nghệ (K3-K5: 10 lớp x 1 tiết): GV20 kiêm (5 lớp), GV25 kiêm (5 lớp)
  const cnMap: Record<string, string> = {
    '3A': 'GV20', '3B': 'GV20', '3C': 'GV20', '3D': 'GV20', '4A': 'GV20',
    '4B': 'GV25', '4C': 'GV25', '5A': 'GV25', '5B': 'GV25', '5C': 'GV25',
  };

  for (const cDef of classDefs) {
    const gReq = reqMatrix[cDef.grade];
    // GVCN dạy TV, TOAN, TNXH/KH/LSDL
    addAssign(cDef.hrTeacher, 'TV', cDef.code, gReq.TV, 'homeroom');
    addAssign(cDef.hrTeacher, 'TOAN', cDef.code, gReq.TOAN, 'homeroom');
    if (gReq.TNXH) addAssign(cDef.hrTeacher, 'TNXH', cDef.code, gReq.TNXH, 'homeroom');
    if (gReq.KH) addAssign(cDef.hrTeacher, 'KH', cDef.code, gReq.KH, 'homeroom');
    if (gReq.LSDL) addAssign(cDef.hrTeacher, 'LSDL', cDef.code, gReq.LSDL, 'homeroom');

    // Đạo đức: Phó Hiệu trưởng (GV28) dạy 4C, 5A, 5B, 5C; Tổng phụ trách (GV27) dạy 4A, 4B; còn lại GVCN dạy
    if (['4C', '5A', '5B', '5C'].includes(cDef.code)) {
      addAssign('GV28', 'DD', cDef.code, gReq.DD, 'vice_principal', 'Phó Hiệu trưởng giảng dạy Đạo đức');
    } else if (['4A', '4B'].includes(cDef.code)) {
      addAssign('GV27', 'DD', cDef.code, gReq.DD, 'team_leader', 'Tổng phụ trách Đội giảng dạy Đạo đức');
    } else {
      addAssign(cDef.hrTeacher, 'DD', cDef.code, gReq.DD, 'homeroom');
    }

    // Hoạt động trải nghiệm (3 tiết/tuần):
    // GV27 (Tổng phụ trách Đội) dạy 1 tiết HĐTN (Sinh hoạt Đội) tại 5A, 5B, 5C, 4A, 4B, 4C (6 tiết); GVCN dạy 2 tiết còn lại
    // Các lớp K1-K3: GVCN dạy 2 tiết, GV chuyên kiêm (GV17/GV22/GV24) hoặc GVCN dạy 1 tiết để tổng tiết GVCN <= 21
    if (cDef.grade >= 4) {
      addAssign(cDef.hrTeacher, 'HDTN', cDef.code, 2, 'homeroom');
      addAssign('GV27', 'HDTN', cDef.code, 1, 'team_leader', 'Tiết hoạt động Đội – Tổng phụ trách');
    } else {
      addAssign(cDef.hrTeacher, 'HDTN', cDef.code, 3, 'homeroom');
    }

    // Các môn chuyên
    addAssign(taMap[cDef.code], 'TA', cDef.code, gReq.TA, taMap[cDef.code] === 'GV19' ? 'concurrent' : 'specialist');
    if (gReq.TIN) {
      addAssign(tinMap[cDef.code], 'TIN', cDef.code, gReq.TIN, tinMap[cDef.code] === 'GV20' ? 'specialist' : 'concurrent');
    }
    addAssign(gdtcMap[cDef.code], 'GDTC', cDef.code, gReq.GDTC, 'specialist');
    addAssign(anMap[cDef.code], 'AN', cDef.code, gReq.AN, anMap[cDef.code] === 'GV23' ? 'concurrent' : 'specialist');
    addAssign(mtMap[cDef.code], 'MT', cDef.code, gReq.MT, 'specialist');
    if (gReq.CN) {
      addAssign(cnMap[cDef.code], 'CN', cDef.code, gReq.CN, 'concurrent', 'Giáo viên chuyên kiêm nhiệm Công nghệ');
    }
  }

  await db.insert(teachingAssignments).values(assignments);

  // 8. Sample Hard-Locked Slots (Tiết khóa cứng: Sinh hoạt đầu tuần & Sinh hoạt Đội của Tổng phụ trách)
  const monMorning1 = insertedSlots.find(
    (s) => s.dayOfWeek === 2 && s.session === 'morning' && s.periodNumber === 1
  );
  const monMorning2 = insertedSlots.find(
    (s) => s.dayOfWeek === 2 && s.session === 'morning' && s.periodNumber === 2
  );
  const hdtnSubject = subjByCode.get('HDTN');

  if (monMorning1 && monMorning2 && hdtnSubject) {
    const class5A = classByCode.get('5A')!;
    const class5B = classByCode.get('5B')!;
    const class1A = classByCode.get('1A')!;
    const gv27 = teacherByCode.get('GV27')!;
    const gv01 = teacherByCode.get('GV01')!;

    await db.insert(lockedSlots).values([
      {
        schoolYearId,
        classId: class5A.id,
        subjectId: hdtnSubject.id,
        teacherId: gv27.id,
        roomId: class5A.homeroomRoomId,
        timeSlotId: monMorning1.id,
        lockLevel: 'hard',
        reason: 'Tiết Sinh hoạt Đội cố định của Tổng phụ trách Đội (Lớp 5A)',
        lockedByEmail: 'system@tkb-primary.edu.vn',
      },
      {
        schoolYearId,
        classId: class5B.id,
        subjectId: hdtnSubject.id,
        teacherId: gv27.id,
        roomId: class5B.homeroomRoomId,
        timeSlotId: monMorning2.id,
        lockLevel: 'hard',
        reason: 'Tiết Sinh hoạt Đội cố định của Tổng phụ trách Đội (Lớp 5B)',
        lockedByEmail: 'system@tkb-primary.edu.vn',
      },
      {
        schoolYearId,
        classId: class1A.id,
        subjectId: hdtnSubject.id,
        teacherId: gv01.id,
        roomId: class1A.homeroomRoomId,
        timeSlotId: monMorning1.id,
        lockLevel: 'hard',
        reason: 'Sinh hoạt dưới cờ / Chào cờ đầu tuần cố định lớp 1A',
        lockedByEmail: 'system@tkb-primary.edu.vn',
      },
    ]);
  }

  return sy;
}

export async function copySchoolYearData(sourceYearId: number, targetYearId: number) {
  const [srcTeachers, srcRooms, srcSubjects, srcSlots, srcConstraints] = await Promise.all([
    db.select().from(teachers).where(eq(teachers.schoolYearId, sourceYearId)),
    db.select().from(rooms).where(eq(rooms.schoolYearId, sourceYearId)),
    db.select().from(subjects).where(eq(subjects.schoolYearId, sourceYearId)),
    db.select().from(timeSlots).where(eq(timeSlots.schoolYearId, sourceYearId)),
    db.select().from(constraintsConfig).where(eq(constraintsConfig.schoolYearId, sourceYearId)),
  ]);

  const teacherIdMap = new Map<number, number>();
  for (const t of srcTeachers) {
    const [nt] = await db
      .insert(teachers)
      .values({
        schoolYearId: targetYearId,
        code: t.code,
        fullName: t.fullName,
        department: t.department,
        position: t.position,
        roles: t.roles,
        capableSubjects: t.capableSubjects,
        baseQuotaPeriods: t.baseQuotaPeriods,
        quotaPeriods: t.quotaPeriods,
        dutyReductions: t.dutyReductions,
        maxConsecutive: t.maxConsecutive,
        unavailableSlotKeys: t.unavailableSlotKeys,
        teacherConstraints: t.teacherConstraints,
        preferences: t.preferences,
        status: t.status,
      })
      .returning();
    teacherIdMap.set(t.id, nt.id);
  }

  const roomIdMap = new Map<number, number>();
  for (const r of srcRooms) {
    const [nr] = await db
      .insert(rooms)
      .values({
        schoolYearId: targetYearId,
        code: r.code,
        name: r.name,
        roomType: r.roomType,
        capacity: r.capacity,
        status: r.status,
        notes: r.notes,
      })
      .returning();
    roomIdMap.set(r.id, nr.id);
  }

  const subjectIdMap = new Map<number, number>();
  for (const s of srcSubjects) {
    const [ns] = await db
      .insert(subjects)
      .values({
        schoolYearId: targetYearId,
        code: s.code,
        name: s.name,
        subjectType: s.subjectType,
        applicableGrades: s.applicableGrades,
        allowedSession: s.allowedSession,
        preferredSession: s.preferredSession,
        maxPerDay: s.maxPerDay,
        allowConsecutive: s.allowConsecutive,
        maxConsecutive: s.maxConsecutive,
        requiredRoomType: s.requiredRoomType,
        allowHomeroomFallback: s.allowHomeroomFallback,
        avoidLastPeriod: s.avoidLastPeriod,
        colorHex: s.colorHex,
      })
      .returning();
    subjectIdMap.set(s.id, ns.id);
  }

  if (srcSlots.length > 0) {
    await db.insert(timeSlots).values(
      srcSlots.map((sl) => ({
        schoolYearId: targetYearId,
        dayOfWeek: sl.dayOfWeek,
        session: sl.session,
        periodNumber: sl.periodNumber,
        startTime: sl.startTime,
        endTime: sl.endTime,
        isActive: sl.isActive,
        label: sl.label,
      }))
    );
  } else {
    await db.insert(timeSlots).values(buildDefaultTimeSlots(targetYearId));
  }

  if (srcConstraints.length > 0) {
    await db.insert(constraintsConfig).values(
      srcConstraints.map((c) => ({
        schoolYearId: targetYearId,
        code: c.code,
        name: c.name,
        constraintType: c.constraintType,
        weight: c.weight,
        isEnabled: c.isEnabled,
        description: c.description,
      }))
    );
  } else {
    await db
      .insert(constraintsConfig)
      .values(DEFAULT_CONSTRAINTS.map((c) => ({ ...c, schoolYearId: targetYearId })));
  }

  const srcClasses = await db.select().from(classes).where(eq(classes.schoolYearId, sourceYearId));
  const classIdMap = new Map<number, number>();
  for (const c of srcClasses) {
    const [nc] = await db
      .insert(classes)
      .values({
        schoolYearId: targetYearId,
        code: c.code,
        name: c.name,
        grade: c.grade,
        studentCount: c.studentCount,
        homeroomTeacherId: c.homeroomTeacherId ? teacherIdMap.get(c.homeroomTeacherId) ?? null : null,
        homeroomRoomId: c.homeroomRoomId ? roomIdMap.get(c.homeroomRoomId) ?? null : null,
        campusType: c.campusType,
        campusName: c.campusName,
        satelliteRule: c.satelliteRule,
        notes: c.notes,
      })
      .returning();
    classIdMap.set(c.id, nc.id);
  }

  const srcReqs = await db
    .select()
    .from(subjectRequirements)
    .where(eq(subjectRequirements.schoolYearId, sourceYearId));
  if (srcReqs.length > 0) {
    await db.insert(subjectRequirements).values(
      srcReqs
        .filter((r) => subjectIdMap.has(r.subjectId))
        .map((r) => ({
          schoolYearId: targetYearId,
          grade: r.grade,
          subjectId: subjectIdMap.get(r.subjectId)!,
          periodsPerWeek: r.periodsPerWeek,
        }))
    );
  }

  const srcAssignments = await db
    .select()
    .from(teachingAssignments)
    .where(eq(teachingAssignments.schoolYearId, sourceYearId));
  if (srcAssignments.length > 0) {
    await db.insert(teachingAssignments).values(
      srcAssignments
        .filter(
          (a) =>
            teacherIdMap.has(a.teacherId) &&
            subjectIdMap.has(a.subjectId) &&
            classIdMap.has(a.classId)
        )
        .map((a) => ({
          schoolYearId: targetYearId,
          teacherId: teacherIdMap.get(a.teacherId)!,
          subjectId: subjectIdMap.get(a.subjectId)!,
          classId: classIdMap.get(a.classId)!,
          periodsPerWeek: a.periodsPerWeek,
          assignmentType: a.assignmentType,
          notes: a.notes,
        }))
    );
  }

  const srcOtherDuties = await db
    .select()
    .from(teacherOtherDuties)
    .where(eq(teacherOtherDuties.schoolYearId, sourceYearId));
  if (srcOtherDuties.length > 0) {
    await db.insert(teacherOtherDuties).values(
      srcOtherDuties
        .filter((d) => teacherIdMap.has(d.teacherId))
        .map((d) => ({
          schoolYearId: targetYearId,
          teacherId: teacherIdMap.get(d.teacherId)!,
          dutyName: d.dutyName,
          equivalentPeriods: d.equivalentPeriods,
          notes: d.notes,
        }))
    );
  }
}
