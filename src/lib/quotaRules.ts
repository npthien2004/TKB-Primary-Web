export interface TeacherDutyReduction {
  title: string;
  periodsReduced: number;
}

export interface StatutoryReductionItem {
  code: 'GVCN' | 'TT' | 'TP';
  label: string;
  periodsReduced: number;
}

export interface TeacherQuotaBreakdown {
  baseQuota: number;
  statutoryItems: StatutoryReductionItem[];
  statutoryReduction: number;
  customItems: TeacherDutyReduction[];
  customReduction: number;
  totalReduction: number;
  effectiveQuota: number;
  isSpecialLeadership: boolean;
}

/**
 * Quy định định mức tiết dạy mới nhất của Bộ GD&ĐT đối với giáo viên tiểu học:
 * - Định mức chuẩn: 24 tiết/tuần
 * - Giáo viên chủ nhiệm lớp: giảm 4 tiết/tuần
 * - Tổ trưởng chuyên môn: giảm 3 tiết/tuần
 * - Tổ phó chuyên môn: giảm 1 tiết/tuần
 * - Nhiệm vụ kiêm nhiệm khác của trường: số tiết giảm do Ban giám hiệu quy định
 */
export const PRIMARY_STANDARD_QUOTA = 24;
export const STATUTORY_REDUCTION_GVCN = 4;
export const STATUTORY_REDUCTION_TEAM_LEADER = 3;
export const STATUTORY_REDUCTION_DEPUTY_LEADER = 1;

/**
 * Giới hạn số tiết giảng dạy tối đa trong ngày của mỗi giáo viên:
 * - Tối đa 4 tiết buổi sáng
 * - Tối đa 3 tiết buổi chiều
 * - Tổng tối đa 7 tiết/ngày
 */
export const TEACHER_MAX_MORNING_PERIODS = 4;
export const TEACHER_MAX_AFTERNOON_PERIODS = 3;
export const TEACHER_MAX_PERIODS_PER_DAY =
  TEACHER_MAX_MORNING_PERIODS + TEACHER_MAX_AFTERNOON_PERIODS;

function normText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function isPrincipalRole(roles: string[], position = ''): boolean {
  const pos = normText(position);
  if (pos === 'hieu truong' || (pos.includes('hieu truong') && !pos.includes('pho'))) {
    return true;
  }
  return roles.some((r) => {
    const n = normText(r);
    return n === 'ht' || n === 'hieu truong';
  });
}

export function isVicePrincipalRole(roles: string[], position = ''): boolean {
  const pos = normText(position);
  if (pos.includes('pho hieu truong') || pos.includes('hieu pho')) {
    return true;
  }
  return roles.some((r) => {
    const n = normText(r);
    return n === 'hp' || n === 'pht' || n === 'hieu pho' || n === 'pho hieu truong';
  });
}

export function isTeamYouthLeaderRole(roles: string[], position = ''): boolean {
  const pos = normText(position);
  if (pos.includes('tong phu trach')) {
    return true;
  }
  return roles.some((r) => {
    const n = normText(r);
    return n === 'tpt' || n.includes('tong phu trach');
  });
}

export function isSpecialLeadershipRole(roles: string[], position = ''): boolean {
  return (
    isPrincipalRole(roles, position) ||
    isVicePrincipalRole(roles, position) ||
    isTeamYouthLeaderRole(roles, position)
  );
}

export function hasHomeroomRole(roles: string[]): boolean {
  return roles.some((r) => {
    const n = normText(r);
    return n === 'gvcn' || n.includes('chu nhiem');
  });
}

export function hasTeamLeaderRole(roles: string[], position = ''): boolean {
  const pos = normText(position);
  if (pos.includes('to truong')) return true;
  return roles.some((r) => {
    const n = normText(r);
    return n === 'tt' || n === 'ttcm' || n.includes('to truong');
  });
}

export function hasDeputyLeaderRole(roles: string[], position = ''): boolean {
  const pos = normText(position);
  if (pos.includes('to pho')) return true;
  return roles.some((r) => {
    const n = normText(r);
    return n === 'tp' || n === 'tpcm' || n.includes('to pho');
  });
}

export function normalizeDutyReductions(raw: unknown): TeacherDutyReduction[] {
  if (!Array.isArray(raw)) return [];
  const result: TeacherDutyReduction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { title?: unknown; periodsReduced?: unknown };
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const periodsReduced = Number(obj.periodsReduced);
    if (title && Number.isFinite(periodsReduced) && periodsReduced > 0) {
      result.push({
        title: title.slice(0, 160),
        periodsReduced: Math.min(24, Math.max(1, Math.round(periodsReduced))),
      });
    }
  }
  return result;
}

export function calculateTeacherQuotaBreakdown(params: {
  roles: string[];
  position?: string;
  baseQuotaPeriods?: number | null;
  dutyReductions?: TeacherDutyReduction[] | null;
}): TeacherQuotaBreakdown {
  const roles = Array.isArray(params.roles) ? params.roles : [];
  const position = params.position || '';
  const isSpecial = isSpecialLeadershipRole(roles, position);

  const baseQuota =
    typeof params.baseQuotaPeriods === 'number' && Number.isFinite(params.baseQuotaPeriods)
      ? Math.max(0, Math.round(params.baseQuotaPeriods))
      : PRIMARY_STANDARD_QUOTA;

  const statutoryItems: StatutoryReductionItem[] = [];
  if (hasHomeroomRole(roles)) {
    statutoryItems.push({
      code: 'GVCN',
      label: 'Giáo viên chủ nhiệm lớp',
      periodsReduced: STATUTORY_REDUCTION_GVCN,
    });
  }
  if (hasTeamLeaderRole(roles, position)) {
    statutoryItems.push({
      code: 'TT',
      label: 'Tổ trưởng chuyên môn',
      periodsReduced: STATUTORY_REDUCTION_TEAM_LEADER,
    });
  } else if (hasDeputyLeaderRole(roles, position)) {
    statutoryItems.push({
      code: 'TP',
      label: 'Tổ phó chuyên môn',
      periodsReduced: STATUTORY_REDUCTION_DEPUTY_LEADER,
    });
  }

  const customItems = normalizeDutyReductions(params.dutyReductions);
  const statutoryReduction = statutoryItems.reduce((sum, item) => sum + item.periodsReduced, 0);
  const customReduction = customItems.reduce((sum, item) => sum + item.periodsReduced, 0);
  const totalReduction = statutoryReduction + customReduction;
  const effectiveQuota = Math.max(0, baseQuota - totalReduction);

  return {
    baseQuota,
    statutoryItems,
    statutoryReduction,
    customItems,
    customReduction,
    totalReduction,
    effectiveQuota,
    isSpecialLeadership: isSpecial,
  };
}

export function getSuggestedBaseAndQuota(params: {
  roles: string[];
  position?: string;
  dutyReductions?: TeacherDutyReduction[] | null;
}): { baseQuotaPeriods: number; quotaPeriods: number } {
  const roles = Array.isArray(params.roles) ? params.roles : [];
  const position = params.position || '';
  const customItems = normalizeDutyReductions(params.dutyReductions);
  const customReduction = customItems.reduce((sum, i) => sum + i.periodsReduced, 0);

  if (isPrincipalRole(roles, position)) {
    return { baseQuotaPeriods: 2, quotaPeriods: Math.max(0, 2 - customReduction) };
  }
  if (isVicePrincipalRole(roles, position)) {
    return { baseQuotaPeriods: 4, quotaPeriods: Math.max(0, 4 - customReduction) };
  }
  if (isTeamYouthLeaderRole(roles, position)) {
    return { baseQuotaPeriods: 10, quotaPeriods: Math.max(0, 10 - customReduction) };
  }
  const breakdown = calculateTeacherQuotaBreakdown({
    roles,
    position,
    baseQuotaPeriods: PRIMARY_STANDARD_QUOTA,
    dutyReductions: customItems,
  });
  return {
    baseQuotaPeriods: PRIMARY_STANDARD_QUOTA,
    quotaPeriods: breakdown.effectiveQuota,
  };
}
