import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User as FirebaseUser } from 'firebase/auth';
import {
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CalendarRange,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Play,
  Plus,
  School,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { auth, googleAuthProvider } from './lib/firebase';
import { apiDownloadFile, apiRequest } from './lib/api';
import {
  AppUser,
  canApprove,
  canEditData,
  NavScreenId,
  ROLE_LABELS,
  SchoolYear,
  YearBundle,
} from './types/tkb';
import { DashboardView, SchoolYearsView } from './components/views/DashboardAndYears';
import {
  AssignmentsView,
  ClassesView,
  RoomsView,
  SubjectsView,
  TeachersView,
} from './components/views/MasterDataViews';
import {
  ConstraintsView,
  LockedSlotsView,
  SolverView,
  TimeSlotsView,
  ValidationView,
} from './components/views/ConfigAndSolverViews';
import { TimetableEditorView } from './components/views/TimetableEditorView';
import {
  ApprovalsView,
  AuditLogsView,
  DataExchangeView,
  ReportsView,
  UsersView,
} from './components/views/ApprovalReportsSystemViews';
import { AdminBackupRestorePanel } from './components/AdminBackupRestorePanel';

interface NavGroup {
  label: string;
  items: {
    id: NavScreenId;
    label: string;
    icon: React.FC<{ className?: string }>;
    minRole?: 'approver' | 'editor';
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Tổng quan',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'school_years', label: 'Năm học', icon: CalendarRange },
    ],
  },
  {
    label: 'Dữ liệu nền',
    items: [
      { id: 'teachers', label: 'Giáo viên', icon: Users },
      { id: 'classes', label: 'Lớp và GVCN', icon: School },
      { id: 'subjects', label: 'Môn học & Định mức', icon: BookOpen },
      { id: 'assignments', label: 'Phân công chuyên môn', icon: ClipboardList },
      { id: 'rooms', label: 'Phòng học', icon: Building2 },
    ],
  },
  {
    label: 'Cấu hình & Xếp TKB',
    items: [
      { id: 'time_slots', label: 'Khung thời gian', icon: Clock },
      { id: 'constraints', label: 'Ràng buộc', icon: SlidersHorizontal },
      { id: 'locked_slots', label: 'Tiết khóa', icon: Lock },
      { id: 'validation', label: 'Kiểm tra dữ liệu', icon: ClipboardCheck },
      { id: 'solver', label: 'Tự động xếp TKB', icon: Play },
    ],
  },
  {
    label: 'Thời khóa biểu & Hệ thống',
    items: [
      { id: 'timetable', label: 'Xem & Chỉnh sửa TKB', icon: Calendar },
      { id: 'approvals', label: 'Phê duyệt', icon: FileCheck2 },
      { id: 'reports', label: 'Báo cáo & Thống kê', icon: BarChart3 },
      { id: 'data_exchange', label: 'Xuất & Nhập dữ liệu', icon: FileSpreadsheet },
      { id: 'users', label: 'Tài khoản & Phân quyền', icon: ShieldCheck, minRole: 'approver' },
      { id: 'audit_logs', label: 'Nhật ký hệ thống', icon: History, minRole: 'editor' },
    ],
  },
];

const SCREEN_TITLES: Record<NavScreenId, string> = {
  dashboard: 'Tổng quan điều hành',
  school_years: 'Quản lý Năm học',
  teachers: 'Giáo viên',
  classes: 'Lớp và GVCN',
  subjects: 'Môn học & Định mức',
  assignments: 'Phân công chuyên môn',
  rooms: 'Phòng học',
  time_slots: 'Khung thời gian',
  constraints: 'Ràng buộc cứng & mềm',
  locked_slots: 'Tiết khóa cố định',
  validation: 'Kiểm tra dữ liệu',
  solver: 'Tự động xếp TKB',
  timetable: 'Xem & Chỉnh sửa TKB',
  approvals: 'Phê duyệt TKB',
  reports: 'Báo cáo & Thống kê',
  data_exchange: 'Xuất & Nhập dữ liệu',
  users: 'Tài khoản & Phân quyền',
  audit_logs: 'Nhật ký hệ thống',
};

export default function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string>('');
  const [signingIn, setSigningIn] = useState(false);

  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [schoolYears, setSchoolYears] = useState<SchoolYear[]>([]);
  const [activeYearId, setActiveYearId] = useState<number | null>(null);
  const [bundle, setBundle] = useState<YearBundle | null>(null);
  const [bundleLoading, setBundleLoading] = useState(false);
  const [bundleError, setBundleError] = useState<string>('');
  const [openCreateYearModal, setOpenCreateYearModal] = useState(false);

  const [activeScreen, setActiveScreen] = useState<NavScreenId>('dashboard');
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthReady(true);
      if (!u) {
        setAppUser(null);
        setSessionLoaded(false);
        setSchoolYears([]);
        setActiveYearId(null);
        setBundle(null);
        setBundleError('');
      }
    });
    return () => unsub();
  }, []);

  // Load user profile & school years upon login
  const loadSessionAndYears = useCallback(async () => {
    if (!fbUser) return;
    setBundleError('');
    try {
      const data = await apiRequest<{ user: AppUser; schoolYears: SchoolYear[] }>('/api/me');
      setAppUser(data.user);
      setSchoolYears(data.schoolYears);
      if (data.schoolYears.length === 0) {
        setActiveYearId(null);
        setBundle(null);
      } else {
        setActiveYearId((prev) => {
          if (prev && data.schoolYears.some((y) => y.id === prev)) return prev;
          const active = data.schoolYears.find((y) => y.status === 'active') || data.schoolYears[0];
          return active ? active.id : null;
        });
      }
    } catch (err: unknown) {
      setBundleError((err as Error).message);
    } finally {
      setSessionLoaded(true);
    }
  }, [fbUser]);

  useEffect(() => {
    if (fbUser) {
      loadSessionAndYears();
    }
  }, [fbUser, loadSessionAndYears]);

  // Load full YearBundle whenever activeYearId changes
  const loadBundle = useCallback(async () => {
    if (!fbUser || !activeYearId) return;
    setBundleLoading(true);
    setBundleError('');
    try {
      const data = await apiRequest<YearBundle>(`/api/school-years/${activeYearId}/bundle`);
      setBundle(data);
    } catch (err: unknown) {
      setBundleError((err as Error).message);
    } finally {
      setBundleLoading(false);
    }
  }, [fbUser, activeYearId]);

  useEffect(() => {
    if (fbUser && activeYearId) {
      loadBundle();
    }
  }, [fbUser, activeYearId, loadBundle]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Đăng nhập Google thất bại.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  // Loading auth state
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Đang khởi tạo phiên làm việc...
      </div>
    );
  }

  // Unauthenticated Sign-In Screen
  if (!fbUser) {
    return (
      <div className="flex min-h-screen flex-col bg-slate-50">
        <header className="border-b border-slate-200 bg-white px-8 py-4">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-8">
            <span className="font-display text-lg font-bold tracking-tight text-[#1E3A5F] whitespace-nowrap shrink-0">
              TKB Primary Web
            </span>
            <span className="text-xs text-slate-500 whitespace-nowrap">
              Hệ thống Quản lý & Xếp Thời khóa biểu Tiểu học
            </span>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-12">
          <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
            <div className="flex flex-col justify-center lg:col-span-7">
              <p className="text-xs font-semibold text-[#1E3A5F]">
                Mô hình dạy học 2 buổi/ngày · 5 buổi sáng · 4 buổi chiều
              </p>
              <h1
                className="mt-2 font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl"
                style={{ textWrap: 'balance' }}
              >
                Quản lý dữ liệu năm học và tự động xếp thời khóa biểu toàn trường
              </h1>
              <p className="mt-4 text-sm leading-relaxed text-slate-600">
                Thiết kế riêng cho trường tiểu học: quản lý nhiều năm học độc lập, hồ sơ giáo viên một mã duy nhất cho mọi vai trò kiêm nhiệm, tự động giải đồng thời toàn trường nhằm giảm thiểu tiết trống giáo viên, ưu tiên Toán và Tiếng Việt buổi sáng, kiểm soát phân quyền phê duyệt và xuất tệp Excel/In ấn chuẩn tiếng Việt.
              </p>

              <div className="mt-8 grid grid-cols-3 gap-4 border-t border-slate-200 pt-6">
                <div>
                  <div className="font-mono-num text-xl font-bold text-slate-900">9 buổi</div>
                  <div className="mt-0.5 text-xs text-slate-500">Tối đa 32 tiết/tuần</div>
                </div>
                <div>
                  <div className="font-mono-num text-xl font-bold text-slate-900">HC01–HC16</div>
                  <div className="mt-0.5 text-xs text-slate-500">Bảo toàn ràng buộc cứng</div>
                </div>
                <div>
                  <div className="font-mono-num text-xl font-bold text-slate-900">6 vai trò</div>
                  <div className="mt-0.5 text-xs text-slate-500">Phân quyền RBAC & Nhật ký</div>
                </div>
              </div>
            </div>

            <div className="flex items-center lg:col-span-5">
              <div className="w-full rounded-lg border border-slate-200 bg-white p-8">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Đăng nhập hệ thống
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                  Sử dụng tài khoản Google được nhà trường cấp quyền để truy cập cơ sở dữ liệu PostgreSQL bảo mật.
                </p>

                {authError && (
                  <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                    {authError}
                  </div>
                )}

                <button
                  type="button"
                  disabled={signingIn}
                  onClick={handleGoogleSignIn}
                  className="mt-6 flex w-full items-center justify-center gap-3 rounded-md bg-[#1E3A5F] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#162d4a] disabled:opacity-50"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.92 2.29-1.96 2.99v2.48h3.17c1.86-1.71 2.93-4.23 2.93-7.21 0-.42-.04-.84-.11-1.24z"
                    />
                    <path
                      fill="currentColor"
                      d="M12.17 21c2.65 0 4.88-.88 6.51-2.38l-3.17-2.48c-.88.59-2 1-3.34 1-2.57 0-4.74-1.73-5.52-4.06H3.38v2.56C5 18.88 8.33 21 12.17 21z"
                    />
                    <path
                      fill="currentColor"
                      d="M6.65 13.08A5.99 5.99 0 0 1 6.33 11.1c0-.68.12-1.35.32-1.98V6.56H3.38A9.87 9.87 0 0 0 2.33 11.1c0 1.6.38 3.11 1.05 4.54l3.27-2.56z"
                    />
                    <path
                      fill="currentColor"
                      d="M12.17 5.06c1.44 0 2.74.5 3.76 1.47l2.82-2.82C17.04 2.13 14.82 1.2 12.17 1.2 8.33 1.2 5 3.32 3.38 6.56l3.27 2.56c.78-2.33 2.95-4.06 5.52-4.06z"
                    />
                  </svg>
                  {signingIn ? 'Đang xác thực...' : 'Đăng nhập với Google'}
                </button>

                <div className="mt-6 border-t border-slate-100 pt-4 text-[11px] leading-relaxed text-slate-500">
                  Mọi phiên làm việc được xác thực mã hóa và ghi nhận nhật ký thao tác theo vai trò người dùng.
                </div>

                <div className="mt-4 rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs">
                  <div className="font-semibold text-amber-900">
                    Chẩn đoán tạm thời (Firebase Authorized Domain)
                  </div>
                  <table className="mt-2 w-full border-collapse text-[11px]">
                    <tbody>
                      <tr className="border-t border-amber-200/80">
                        <td className="py-1.5 pr-2 font-medium text-amber-900 whitespace-nowrap align-top">
                          hostname
                        </td>
                        <td className="py-1.5 font-mono text-slate-900 break-all select-all">
                          {typeof window !== 'undefined' ? window.location.hostname : ''}
                        </td>
                      </tr>
                      <tr className="border-t border-amber-200/80">
                        <td className="py-1.5 pr-2 font-medium text-amber-900 whitespace-nowrap align-top">
                          origin
                        </td>
                        <td className="py-1.5 font-mono text-slate-900 break-all select-all">
                          {typeof window !== 'undefined' ? window.location.origin : ''}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Authenticated Workspace Shell
  const SidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200">
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5">
        <span className="font-display text-base font-bold tracking-tight text-[#1E3A5F] whitespace-nowrap">
          TKB Primary Web
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded p-1 text-slate-500 hover:bg-slate-100 lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => {
            if (item.minRole === 'approver') return canApprove(appUser?.role);
            if (item.minRole === 'editor') return canEditData(appUser?.role);
            return true;
          });
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.label}>
              <div className="px-2.5 text-[11px] font-semibold text-slate-400">
                {group.label}
              </div>
              <div className="mt-1.5 space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeScreen === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveScreen(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#1E3A5F] text-white'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Account footer */}
      <div className="border-t border-slate-200 p-3.5">
        <div className="text-xs font-semibold text-slate-900 truncate">
          {appUser?.fullName || fbUser.displayName || fbUser.email}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 truncate">
          {appUser ? ROLE_LABELS[appUser.role] : 'Đang xác định quyền'}
        </div>
        <button
          type="button"
          onClick={async () => {
            try {
              await apiDownloadFile(
                '/api/guides/workflow-docx',
                'Quy_Trinh_Su_Dung_TKB_Primary.docx'
              );
              notify('Đã tải xuống tệp Word quy trình sử dụng (.docx).');
            } catch (err: unknown) {
              notify((err as Error).message, 'error');
            }
          }}
          className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#1E3A5F]/25 bg-[#1E3A5F]/5 px-3 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10 whitespace-nowrap"
        >
          <FileText className="h-3.5 w-3.5 shrink-0" /> Tải quy trình (.docx)
        </button>
        <button
          type="button"
          onClick={handleSignOut}
          className="mt-1.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          <LogOut className="h-3.5 w-3.5" /> Đăng xuất
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop fixed sidebar */}
      <aside className="no-print hidden w-64 shrink-0 lg:block">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 shrink-0">{SidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-medium text-slate-400 hidden sm:inline">TKB Primary Web</span>
              <span className="hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {SCREEN_TITLES[activeScreen]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <select
              aria-label="Chọn năm học"
              disabled={schoolYears.length === 0}
              value={activeYearId || ''}
              onChange={(e) => {
                setActiveYearId(Number(e.target.value));
                setSelectedRunId(null);
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 max-w-[240px] disabled:bg-slate-50 disabled:text-slate-400"
            >
              {schoolYears.length === 0 ? (
                <option value="">Chưa có năm học</option>
              ) : (
                schoolYears.map((sy) => (
                  <option key={sy.id} value={sy.id}>
                    {sy.code} {sy.isSample ? '(Mẫu)' : ''} {sy.status === 'locked' ? '[Khóa]' : ''}
                  </option>
                ))
              )}
            </select>
          </div>
        </header>

        {/* Toast banner */}
        {toast && (
          <div className="no-print fixed bottom-5 right-5 z-50 max-w-md rounded-md border px-4 py-3 text-xs font-medium shadow-lg bg-white border-slate-200 text-slate-900 flex items-center gap-2.5">
            {toast.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <X className="h-4 w-4 text-red-600 shrink-0" />
            )}
            <span className="whitespace-pre-line">{toast.msg}</span>
          </div>
        )}

        {/* Viewport content */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 p-6">
          {bundleError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-800">
              <div className="font-semibold">Không thể tải dữ liệu năm học</div>
              <p className="mt-1 text-xs">{bundleError}</p>
              <button
                type="button"
                onClick={() => (activeYearId ? loadBundle() : loadSessionAndYears())}
                className="mt-3 rounded-md bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800"
              >
                Thử tải lại
              </button>
            </div>
          ) : !sessionLoaded || !appUser ? (
            <div className="rounded-lg border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Đang tải thông tin tài khoản và danh sách năm học...
            </div>
          ) : activeScreen === 'users' && canApprove(appUser.role) ? (
            <UsersView user={appUser} onNotify={notify} />
          ) : schoolYears.length === 0 ? (
            activeScreen === 'school_years' ? (
              <SchoolYearsView
                schoolYears={schoolYears}
                activeYearId={activeYearId}
                user={appUser}
                initialOpenCreate={openCreateYearModal}
                onSelectYear={(id) => {
                  setOpenCreateYearModal(false);
                  setActiveYearId(id);
                  setActiveScreen('dashboard');
                }}
                onRefreshYears={loadSessionAndYears}
                onNotify={notify}
              />
            ) : activeScreen === 'data_exchange' && appUser.role === 'admin' ? (
              <AdminBackupRestorePanel onNotify={notify} onRefresh={loadSessionAndYears} />
            ) : (
              <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-8">
                <div className="flex items-start gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#1E3A5F]/10 text-[#1E3A5F]">
                    <CalendarRange className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h1 className="font-display text-lg font-bold text-slate-900">
                      Chưa có năm học nào trong hệ thống
                    </h1>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                      Cơ sở dữ liệu hiện đang sạch và không tự động khởi tạo dữ liệu mẫu. Hãy tạo năm học đầu tiên để bắt đầu quản lý dữ liệu trường tiểu học và xếp thời khóa biểu.
                    </p>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-1 gap-3 border-y border-slate-100 py-5 sm:grid-cols-3">
                  <div className="rounded-md bg-slate-50 p-3.5">
                    <div className="text-xs font-semibold text-[#1E3A5F]">Bước 1 · Khởi tạo năm học</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Tạo năm học chính thức (ví dụ 2026–2027) với khung thời gian và ràng buộc mặc định.
                    </p>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3.5">
                    <div className="text-xs font-semibold text-[#1E3A5F]">Bước 2 · Thiết lập dữ liệu nền</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Nhập danh sách Giáo viên, Lớp học, Phòng học, Môn học và Phân công chuyên môn.
                    </p>
                  </div>
                  <div className="rounded-md bg-slate-50 p-3.5">
                    <div className="text-xs font-semibold text-[#1E3A5F]">Bước 3 · Tự động xếp TKB</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Kiểm tra tính hợp lệ, chạy thuật toán xếp toàn trường, phê duyệt và xuất Excel/PDF.
                    </p>
                  </div>
                </div>

                {canEditData(appUser.role) ? (
                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenCreateYearModal(true);
                        setActiveScreen('school_years');
                      }}
                      className="inline-flex items-center gap-2 rounded-md bg-[#1E3A5F] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162d4a]"
                    >
                      <Plus className="h-4 w-4" />
                      Tạo năm học mới
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenCreateYearModal(false);
                        setActiveScreen('school_years');
                      }}
                      className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Mở quản lý năm học
                    </button>
                    {appUser.role === 'admin' && (
                      <button
                        type="button"
                        onClick={() => setActiveScreen('data_exchange')}
                        className="inline-flex items-center gap-2 rounded-md border border-[#1E3A5F]/30 bg-[#1E3A5F]/5 px-4 py-2 text-sm font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10"
                      >
                        Sao lưu &amp; Khôi phục hệ thống
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="mt-6 rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-relaxed text-slate-600">
                    Tài khoản của bạn hiện có vai trò <span className="font-semibold text-slate-900">{ROLE_LABELS[appUser.role]}</span> (chỉ xem). Vui lòng liên hệ Quản trị hệ thống hoặc Ban Giám hiệu để khởi tạo năm học đầu tiên.
                  </div>
                )}
              </div>
            )
          ) : !bundle || (bundleLoading && !bundle) ? (
            <div className="rounded-lg border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Đang tải dữ liệu cơ sở dữ liệu năm học...
            </div>
          ) : (
            <>
              {activeScreen === 'dashboard' && (
                <DashboardView
                  bundle={bundle}
                  user={appUser}
                  onNavigate={setActiveScreen}
                  onSelectRun={(id) => setSelectedRunId(id)}
                />
              )}
              {activeScreen === 'school_years' && (
                <SchoolYearsView
                  schoolYears={schoolYears}
                  activeYearId={bundle.schoolYear.id}
                  user={appUser}
                  onSelectYear={(id) => setActiveYearId(id)}
                  onRefreshYears={loadSessionAndYears}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'teachers' && (
                <TeachersView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'classes' && (
                <ClassesView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'subjects' && (
                <SubjectsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'assignments' && (
                <AssignmentsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'rooms' && (
                <RoomsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'time_slots' && (
                <TimeSlotsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'constraints' && (
                <ConstraintsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'locked_slots' && (
                <LockedSlotsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'validation' && (
                <ValidationView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                  onNavigate={setActiveScreen}
                />
              )}
              {activeScreen === 'solver' && (
                <SolverView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                  onOpenRun={(id) => {
                    setSelectedRunId(id);
                    setActiveScreen('timetable');
                  }}
                />
              )}
              {activeScreen === 'timetable' && (
                <TimetableEditorView
                  bundle={bundle}
                  user={appUser}
                  selectedRunId={selectedRunId}
                  onSelectRun={(id) => setSelectedRunId(id)}
                  onRefreshBundle={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'approvals' && (
                <ApprovalsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                  onOpenRun={(id) => {
                    setSelectedRunId(id);
                    setActiveScreen('timetable');
                  }}
                />
              )}
              {activeScreen === 'reports' && (
                <ReportsView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'data_exchange' && (
                <DataExchangeView
                  bundle={bundle}
                  user={appUser}
                  onRefresh={loadBundle}
                  onNotify={notify}
                />
              )}
              {activeScreen === 'users' && (
                <UsersView user={appUser} onNotify={notify} />
              )}
              {activeScreen === 'audit_logs' && (
                <AuditLogsView yearId={bundle.schoolYear.id} onNotify={notify} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
