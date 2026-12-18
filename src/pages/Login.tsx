import React, { useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  Briefcase,
  Building2,
  Calculator,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Truck,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { authService } from '@/services/authService';
import { isDemoMode, supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { PageLoading } from '@/components/ui/loading-spinner';
import { usePageTitle } from '@/hooks/usePageTitle';
import {
  BRANCH_DEFINITIONS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  formatTodayDateID,
  getBranchCodeByStore,
  type AppRole,
} from '@/types/laundryPro88';

interface StaffOption {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  app_role?: AppRole | null;
  store_id: string | null;
  is_active: boolean;
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 30;

const ROLE_CARDS: Array<{
  role: AppRole;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
  demoPassHint: string;
}> = [
  {
    role: 'kasir',
    icon: Calculator,
    accent: 'border-blue-500 bg-blue-50 text-blue-900',
    demoPassHint: isDemoMode ? 'kasir123' : '',
  },
  {
    role: 'setrika',
    icon: Sparkles,
    accent: 'border-purple-500 bg-purple-50 text-purple-900',
    demoPassHint: isDemoMode ? 'setrika123' : '',
  },
  {
    role: 'delivery',
    icon: Truck,
    accent: 'border-orange-500 bg-orange-50 text-orange-900',
    demoPassHint: isDemoMode ? 'delivery123' : '',
  },
  {
    role: 'manager',
    icon: Briefcase,
    accent: 'border-emerald-500 bg-emerald-50 text-emerald-900',
    demoPassHint: isDemoMode ? 'manager123' : '',
  },
  {
    role: 'owner',
    icon: ShieldCheck,
    accent: 'border-slate-900 bg-slate-900 text-white',
    demoPassHint: isDemoMode ? 'owner123' : '',
  },
];

function normalizeAccountRole(acc: StaffOption): AppRole {
  const raw = acc.app_role || (acc.role === 'laundry_owner' ? 'owner' : 'kasir');
  if (raw === 'kepala_cabang') return 'manager';
  if (raw === 'operator') return 'setrika';
  return raw;
}

export const Login: React.FC = () => {
  const { user, loading, signIn } = useAuth();
  const location = useLocation();
  usePageTitle('Masuk Shift — Laundry Pro 88');

  // 3-step familiar tablet flow (Role -> Branch -> Nama Petugas + Kata Sandi)
  const [selectedRole, setSelectedRole] = useState<AppRole>('kasir');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(BRANCH_DEFINITIONS[0].id);
  const [staffAccounts, setStaffAccounts] = useState<StaffOption[]>([]);
  const [selectedAccountEmail, setSelectedAccountEmail] = useState<string>('');
  const [manualEmailMode, setManualEmailMode] = useState<boolean>(!isDemoMode);
  const [manualEmail, setManualEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutSecondsLeft, setLockoutSecondsLeft] = useState(0);

  const [nowClock, setNowClock] = useState<string>(() =>
    new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  );

  // Load active accounts for name-based picker in demo mode (reflects new employees added by Owner)
  const loadDemoAccounts = async () => {
    if (!isDemoMode) return;
    const { data } = await supabase
      .from('users')
      .select('id, email, full_name, role, app_role, store_id, is_active')
      .eq('is_active', true);
    setStaffAccounts((data || []) as unknown as StaffOption[]);
  };

  useEffect(() => {
    void loadDemoAccounts();
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      setNowClock(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }));
    }, 15000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (lockoutSecondsLeft <= 0) return;
    const t = setInterval(() => {
      setLockoutSecondsLeft((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [lockoutSecondsLeft]);

  // Accounts matching chosen role (prioritizing chosen branch first)
  const matchingAccounts = useMemo(() => {
    const byRole = staffAccounts.filter((acc) => normalizeAccountRole(acc) === selectedRole);
    if (selectedRole === 'owner') return byRole;

    const exactBranch = byRole.filter((acc) => acc.store_id === selectedBranchId);
    return exactBranch.length > 0 ? exactBranch : byRole;
  }, [staffAccounts, selectedRole, selectedBranchId]);

  // Keep selectedAccountEmail synced whenever role or branch changes
  useEffect(() => {
    if (matchingAccounts.length > 0) {
      const stillValid = matchingAccounts.some((a) => a.email === selectedAccountEmail);
      if (!stillValid) {
        setSelectedAccountEmail(matchingAccounts[0].email);
      }
    } else {
      setSelectedAccountEmail('');
    }
  }, [matchingAccounts, selectedAccountEmail]);

  if (user) {
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
    return <Navigate to={from && from !== '/' ? from : '/home'} replace />;
  }

  if (loading) {
    return <PageLoading text="Menyiapkan shift..." />;
  }

  const isLockedOut = lockoutSecondsLeft > 0;
  const isMultiBranchRole = selectedRole === 'owner';
  const activeBranch =
    BRANCH_DEFINITIONS.find((b) => b.id === selectedBranchId) || BRANCH_DEFINITIONS[0];
  const selectedAccount =
    matchingAccounts.find((a) => a.email === selectedAccountEmail) || matchingAccounts[0] || null;
  const activeRoleCard = ROLE_CARDS.find((r) => r.role === selectedRole) || ROLE_CARDS[0];

  const handleSelectRole = (role: AppRole) => {
    setSelectedRole(role);
    setPassword('');
    setErrorMsg(null);
  };

  const handleSelectBranch = (branchId: string) => {
    setSelectedBranchId(branchId);
    setPassword('');
    setErrorMsg(null);
  };

  const handleSubmitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut) return;

    const targetEmail = (manualEmailMode ? manualEmail : selectedAccount?.email || '').trim();
    if (!targetEmail) {
      setErrorMsg('Pilih nama petugas atau masukkan email akun terlebih dahulu.');
      return;
    }
    if (!password) {
      setErrorMsg('Kata sandi wajib diisi untuk verifikasi keamanan.');
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      await signIn(targetEmail, password);
      setFailedAttempts(0);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Kata sandi salah. Silakan periksa kembali.';
      const nextAttempts = failedAttempts + 1;
      setFailedAttempts(nextAttempts);

      if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
        setLockoutSecondsLeft(LOCKOUT_SECONDS);
        setFailedAttempts(0);
        setErrorMsg(
          `Terlalu banyak salah kata sandi (${MAX_FAILED_ATTEMPTS}x). Form dikunci sementara ${LOCKOUT_SECONDS} detik.`
        );
      } else {
        setErrorMsg(`${msg} (Gagal ${nextAttempts}/${MAX_FAILED_ATTEMPTS})`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetDemo = () => {
    authService.resetDemoData();
    void loadDemoAccounts();
    setPassword('');
    setErrorMsg(null);
    setFailedAttempts(0);
    setLockoutSecondsLeft(0);
    toast.success('Data contoh 4 cabang & akun berhasil direset ke kondisi awal!');
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-blue-50/40 to-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl space-y-5">
        {/* Clean Brand Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="h-14 w-14 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md font-black text-2xl tracking-tight">
              88
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                Laundry Pro 88
              </h1>
              <p className="text-sm text-slate-600 font-medium">
                Sistem Kasir & Operasional Multi-Cabang • {formatTodayDateID()}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="bg-white text-slate-800 border border-slate-200 px-3 py-1.5 text-sm font-mono font-bold shadow-sm">
              <Clock className="h-4 w-4 mr-1.5 text-blue-600" />
              {nowClock} WIB
            </Badge>
            {isDemoMode && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 bg-white text-xs font-bold"
                onClick={handleResetDemo}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                Reset Demo
              </Button>
            )}
          </div>
        </div>

        {/* Main Card */}
        <Card className="border-slate-200 shadow-xl rounded-2xl overflow-hidden bg-white">
          <CardContent className="p-5 sm:p-7 space-y-6">
            {isDemoMode && !manualEmailMode ? (
              <form onSubmit={handleSubmitLogin} className="space-y-6">
                {/* STEP 1: PILIH PERAN (5 PERAN) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-sm font-extrabold uppercase tracking-wide text-slate-700">
                      1. Pilih Peran Tugas Anda
                    </Label>
                    <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold">
                      <Lock className="h-3 w-3 mr-1" />
                      Wajib Kata Sandi
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {ROLE_CARDS.map(({ role, icon: Icon, accent }) => {
                      const active = selectedRole === role;
                      return (
                        <button
                          key={role}
                          type="button"
                          onClick={() => handleSelectRole(role)}
                          className={`min-h-[76px] rounded-xl border-2 p-3 flex flex-col items-center justify-center gap-1.5 text-center transition-all active:scale-[0.98] ${
                            active
                              ? `${accent} shadow-md ring-2 ring-blue-300/60`
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <Icon className="h-6 w-6" />
                          <span className="text-sm sm:text-base font-extrabold leading-tight">
                            {ROLE_LABELS[role]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-sm text-slate-600 bg-slate-50 border rounded-xl px-3.5 py-2.5">
                    <b>{ROLE_LABELS[selectedRole]}:</b> {ROLE_DESCRIPTIONS[selectedRole]}
                  </p>
                </div>

                {/* STEP 2: PILIH CABANG (4 CABANG) */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-sm font-extrabold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                      <Building2 className="h-4 w-4 text-blue-600" />
                      2. Pilih Cabang Bertugas
                    </Label>
                    {isMultiBranchRole && (
                      <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-semibold">
                        Akses Semua 4 Cabang Aktif
                      </Badge>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {BRANCH_DEFINITIONS.map((branch) => {
                      const active = selectedBranchId === branch.id;
                      return (
                        <button
                          key={branch.id}
                          type="button"
                          onClick={() => handleSelectBranch(branch.id)}
                          className={`min-h-[72px] rounded-xl border-2 p-3 text-left transition-all active:scale-[0.98] ${
                            active
                              ? 'border-blue-600 bg-blue-50 shadow-sm'
                              : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-base font-extrabold text-slate-900">
                              {branch.shortName}
                            </span>
                            <Badge
                              className={
                                active
                                  ? 'bg-blue-600 text-white font-mono'
                                  : 'bg-slate-100 text-slate-700 font-mono'
                              }
                            >
                              {branch.code}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                            {branch.address}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* STEP 3: NAMA PETUGAS + KATA SANDI (ABSEN MASUK SHIFT) */}
                <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/50 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <UserCheck className="h-5 w-5 text-blue-700" />
                      <span className="text-sm font-extrabold uppercase tracking-wide text-blue-950">
                        3. Nama Petugas & Kata Sandi (Absen Masuk)
                      </span>
                    </div>
                    <span className="text-xs font-semibold text-blue-800">
                      {isMultiBranchRole
                        ? `Semua 4 Cabang • Jam ${nowClock} WIB`
                        : `Cabang: ${activeBranch.shortName} (${activeBranch.code}) • Jam ${nowClock} WIB`}
                    </span>
                  </div>

                  {errorMsg && (
                    <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 flex items-start gap-2 text-xs sm:text-sm text-rose-900 font-semibold">
                      <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    {/* Nama Petugas (Terdaftar di Karyawan & Akses) */}
                    <div className="sm:col-span-6 space-y-1.5">
                      <Label htmlFor="staff-select" className="text-xs font-bold text-slate-700">
                        Nama Petugas Bertugas
                      </Label>
                      <Select
                        value={selectedAccount?.email || ''}
                        onValueChange={(val) => {
                          setSelectedAccountEmail(val);
                          setPassword('');
                          setErrorMsg(null);
                        }}
                      >
                        <SelectTrigger
                          id="staff-select"
                          className="h-12 text-base font-bold bg-white"
                        >
                          <SelectValue placeholder="Pilih nama petugas..." />
                        </SelectTrigger>
                        <SelectContent>
                          {matchingAccounts.map((acc) => {
                            const accCode = acc.store_id
                              ? getBranchCodeByStore(acc.store_id)
                              : 'ALL';
                            return (
                              <SelectItem key={acc.id} value={acc.email}>
                                <span className="font-bold">
                                  {acc.full_name || acc.email}
                                </span>{' '}
                                <span className="text-xs text-slate-500">
                                  ({accCode})
                                </span>
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Kata Sandi Wajib */}
                    <div className="sm:col-span-6 space-y-1.5">
                      <Label htmlFor="shift-password" className="text-xs font-bold text-slate-700">
                        Kata Sandi Petugas *
                      </Label>
                      <div className="relative">
                        <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <Input
                          id="shift-password"
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            if (errorMsg) setErrorMsg(null);
                          }}
                          placeholder="Ketik kata sandi..."
                          className="h-12 pl-10 pr-11 text-base font-semibold bg-white"
                          disabled={submitting || isLockedOut}
                          required
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 p-1"
                        >
                          {showPassword ? (
                            <EyeOff className="h-5 w-5" />
                          ) : (
                            <Eye className="h-5 w-5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Submit Button */}
                    <div className="sm:col-span-12 pt-1">
                      <Button
                        type="submit"
                        disabled={submitting || isLockedOut || !selectedAccount}
                        className="w-full h-14 text-base sm:text-lg font-extrabold bg-blue-600 hover:bg-blue-700 text-white shadow-md rounded-xl"
                      >
                        {submitting ? (
                          <Loader2 className="h-5 w-5 mr-2 animate-spin" />
                        ) : isLockedOut ? (
                          <Lock className="h-5 w-5 mr-2" />
                        ) : (
                          <UserCheck className="h-5 w-5 mr-2" />
                        )}
                        {isLockedOut
                          ? `Terkunci Sementara (${lockoutSecondsLeft} dtk)`
                          : `Absen Masuk sebagai ${selectedAccount?.full_name || ROLE_LABELS[selectedRole]}`}
                      </Button>
                    </div>
                  </div>

                  {/* Subtle Demo Hint + Accountability */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1">
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 text-blue-600" />
                      Lupa kata sandi? Minta <b>Owner</b> reset di menu <b>Karyawan & Akses</b>.
                    </span>
                    <Badge variant="outline" className="bg-white font-mono text-[11px] text-slate-700">
                      Sandi demo {ROLE_LABELS[selectedRole]}: <b>{activeRoleCard.demoPassHint}</b>
                    </Badge>
                  </div>
                </div>

                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setManualEmailMode(true);
                      setErrorMsg(null);
                      setPassword('');
                    }}
                    className="text-xs text-slate-500 hover:text-slate-800 underline"
                  >
                    Masuk manual pakai Email & Kata Sandi (Akun Karyawan / Supabase)
                  </button>
                </div>
              </form>
            ) : (
              /* Standard Email & Password Login (Production Supabase or Manual Email Entry) */
              <div className="max-w-md mx-auto space-y-5 py-2">
                <div className="text-center space-y-1">
                  <h2 className="text-xl font-bold text-slate-900">Masuk dengan Email & Kata Sandi</h2>
                  <p className="text-sm text-slate-500">
                    Masukkan email dan kata sandi akun Laundry Pro 88 Anda
                  </p>
                </div>

                {errorMsg && (
                  <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 flex items-start gap-2 text-xs sm:text-sm text-rose-900 font-semibold">
                    <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <form onSubmit={handleSubmitLogin} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="manual-email" className="font-bold">
                      Email
                    </Label>
                    <div className="relative">
                      <Mail className="h-5 w-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <Input
                        id="manual-email"
                        type="email"
                        value={manualEmail}
                        onChange={(e) => {
                          setManualEmail(e.target.value);
                          if (errorMsg) setErrorMsg(null);
                        }}
                        className="h-12 pl-11 text-base"
                        placeholder="nama@laundrypro88.id"
                        disabled={submitting || isLockedOut}
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="manual-password" className="font-bold">
                      Kata Sandi
                    </Label>
                    <div className="relative">
                      <Lock className="h-5 w-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <Input
                        id="manual-password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (errorMsg) setErrorMsg(null);
                        }}
                        className="h-12 pl-11 pr-11 text-base"
                        placeholder="Masukkan kata sandi"
                        disabled={submitting || isLockedOut}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 p-1"
                      >
                        {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                      </button>
                    </div>
                  </div>
                  <Button
                    type="submit"
                    disabled={submitting || isLockedOut}
                    className="w-full h-12 text-base font-bold bg-blue-600 hover:bg-blue-700 rounded-xl"
                  >
                    {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    {isLockedOut ? `Terkunci (${lockoutSecondsLeft} dtk)` : 'Masuk & Catat Absen Shift'}
                  </Button>
                </form>

                {isDemoMode && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setManualEmailMode(false);
                        setErrorMsg(null);
                        setPassword('');
                      }}
                      className="text-sm font-semibold text-blue-700 hover:underline"
                    >
                      ← Kembali ke Pilihan Peran, Cabang & Nama Petugas
                    </button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
