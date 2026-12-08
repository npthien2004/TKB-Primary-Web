export interface TeacherRoleLike {
  id: number;
  code?: string;
  fullName?: string | null;
  roles?: string[] | null;
  assignedPeriods?: number;
}

/**
 * Rút gọn họ tên giáo viên cho bảng TKB toàn trường theo quy ước:
 * - "Huỳnh Thị Mỹ Chăm" -> "M.Chăm"
 * - "Huỳnh Ninh Chương" -> "N.Chương"
 * - Tên có 1 từ ("An") -> "An"
 * Không hiển thị mã giáo viên (GV04, GV17...).
 */
export function formatShortTeacherName(fullName?: string | null): string {
  const normalized = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!normalized) return '';
  const parts = normalized.split(' ');
  if (parts.length === 1) return parts[0];
  const givenName = parts[parts.length - 1];
  const middleWord = parts[parts.length - 2];
  const middleInitial = middleWord.charAt(0).toUpperCase();
  return `${middleInitial}.${givenName}`;
}

/**
 * Xây dựng tập ID các giáo viên đang làm công tác chủ nhiệm (GVCN)
 * dựa trên danh sách lớp (homeroomTeacherId) và vai trò 'GVCN'.
 */
export function buildHomeroomTeacherIdSet(
  classes: { homeroomTeacherId?: number | null }[],
  teachers: TeacherRoleLike[]
): Set<number> {
  const set = new Set<number>();
  for (const c of classes) {
    if (c.homeroomTeacherId) set.add(c.homeroomTeacherId);
  }
  for (const t of teachers) {
    const roles = t.roles || [];
    if (roles.some((r) => r.trim().toUpperCase() === 'GVCN')) {
      set.add(t.id);
    }
  }
  return set;
}

export function isHomeroomTeacher(
  teacher: TeacherRoleLike,
  homeroomTeacherIds: Set<number>
): boolean {
  if (homeroomTeacherIds.has(teacher.id)) return true;
  const roles = teacher.roles || [];
  return roles.some((r) => r.trim().toUpperCase() === 'GVCN');
}

/**
 * Toàn thể giáo viên trừ giáo viên chủ nhiệm.
 */
export function isNonHomeroomTeacher(
  teacher: TeacherRoleLike,
  homeroomTeacherIds: Set<number>
): boolean {
  return !isHomeroomTeacher(teacher, homeroomTeacherIds);
}

/**
 * Giáo viên bộ môn (GVBM): có vai trò GVBM hoặc là giáo viên không phải GVCN
 * (không bao gồm GVCN thuần túy).
 */
export function isSubjectTeacherGVBM(
  teacher: TeacherRoleLike,
  homeroomTeacherIds: Set<number>
): boolean {
  const roles = teacher.roles || [];
  const hasGvbmRole = roles.some((r) => r.trim().toUpperCase() === 'GVBM');
  if (hasGvbmRole && !isHomeroomTeacher(teacher, homeroomTeacherIds)) return true;
  return !isHomeroomTeacher(teacher, homeroomTeacherIds);
}
