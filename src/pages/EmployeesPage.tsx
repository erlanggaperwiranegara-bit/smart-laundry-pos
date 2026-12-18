import React, { useMemo, useState } from 'react';
import {
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Phone,
  Search,
  ShieldCheck,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { authService } from '@/services/authService';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  BRANCH_DEFINITIONS,
  ROLE_LABELS,
  getBranchCodeByStore,
  getBranchShortNameById,
  type AppRole,
  type ManagedEmployeeRole,
} from '@/types/laundryPro88';

interface EmployeeRow {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  role: 'staff' | 'laundry_owner';
  app_role?: AppRole | null;
  store_id: string | null;
  is_active: boolean;
  created_at: string;
}

const ROLE_OPTIONS: Array<{ value: ManagedEmployeeRole; label: string; desc: string }> = [
  { value: 'kasir', label: 'Kasir', desc: 'POS, pembayaran, pengeluaran kasir & pengambilan (cabang sendiri)' },
  { value: 'setrika', label: 'Penyetrika (Setrika)', desc: 'Tampilan HP antrean setrika cabang sendiri, klaim/selesai setrika & capaian kg/pcs pribadi' },
  { value: 'delivery', label: 'Delivery / Kurir', desc: 'Pengantaran paket ke pelanggan & pelunasan di tempat (cabang sendiri)' },
  { value: 'kepala_cabang', label: 'Manager', desc: 'Pantau operasional cabang, kinerja setrika (volume), layanan, gudang & approval' },
  { value: 'owner', label: 'Owner', desc: 'Akses penuh seluruh 4 cabang, laporan keuangan 5 tahun, kinerja setrika & kelola akun' },
];

function getRoleBadgeStyle(role: string): string {
  switch (role) {
    case 'owner':
      return 'bg-slate-900 text-white';
    case 'kepala_cabang':
    case 'manager':
      return 'bg-emerald-100 text-emerald-900 border border-emerald-300';
    case 'kasir':
      return 'bg-blue-100 text-blue-900 border border-blue-300';
    case 'operator':
    case 'setrika':
      return 'bg-purple-100 text-purple-900 border border-purple-300';
    case 'delivery':
      return 'bg-orange-100 text-orange-900 border border-orange-300';
    default:
      return 'bg-slate-100 text-slate-800';
  }
}

export const EmployeesPage: React.FC = () => {
  usePageTitle('Karyawan & Akses — Laundry Pro 88');
  const { user: currentUser } = useAuth();
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  // Create employee modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showCreatePass, setShowCreatePass] = useState(false);
  const [appRole, setAppRole] = useState<ManagedEmployeeRole>('kasir');
  const [storeId, setStoreId] = useState<string>(
    userStores[0]?.store_id || BRANCH_DEFINITIONS[0].id
  );
  const [submitting, setSubmitting] = useState(false);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<EmployeeRow | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showResetPass, setShowResetPass] = useState(false);

  // Edit role/branch modal state
  const [editTarget, setEditTarget] = useState<EmployeeRow | null>(null);
  const [editRole, setEditRole] = useState<ManagedEmployeeRole>('kasir');
  const [editStoreId, setEditStoreId] = useState<string>(BRANCH_DEFINITIONS[0].id);

  const branches = useMemo(() => {
    if (userStores.length > 0) {
      return userStores.map((s) => ({
        id: s.store_id,
        name: s.store_name,
        code: getBranchCodeByStore(s.store_id, s.store_name),
      }));
    }
    return BRANCH_DEFINITIONS.map((b) => ({ id: b.id, name: b.name, code: b.code }));
  }, [userStores]);

  const { data: employees = [], isLoading, refetch } = useQuery({
    queryKey: ['employees-list'],
    queryFn: async (): Promise<EmployeeRow[]> => {
      const { data, error } = await supabase
        .from('users')
        .select('id, email, full_name, phone, role, app_role, store_id, is_active, created_at')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as EmployeeRow[];
    },
  });

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((emp) => {
      const resolvedRole = emp.app_role || (emp.role === 'laundry_owner' ? 'owner' : 'kasir');
      if (branchFilter !== 'ALL') {
        if (branchFilter === 'OWNER_ALL') {
          if (resolvedRole !== 'owner') return false;
        } else if (emp.store_id !== branchFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        (emp.full_name || '').toLowerCase().includes(q) ||
        emp.email.toLowerCase().includes(q) ||
        (emp.phone || '').toLowerCase().includes(q)
      );
    });
  }, [employees, branchFilter, search]);

  const activeCount = employees.filter((e) => e.is_active).length;
  const inactiveCount = employees.length - activeCount;

  const resetCreateForm = () => {
    setFullName('');
    setEmail('');
    setPhone('');
    setPassword('');
    setShowCreatePass(false);
    setAppRole('kasir');
    setStoreId(branches[0]?.id || BRANCH_DEFINITIONS[0].id);
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || password.length < 6) {
      toast.error('Nama lengkap, email, dan password minimal 6 karakter wajib diisi.');
      return;
    }
    if (appRole !== 'owner' && !storeId) {
      toast.error('Pilih cabang penempatan karyawan terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      await authService.manageEmployees({
        action: 'create_employee',
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim() || null,
        password,
        app_role: appRole,
        store_id: appRole === 'owner' ? null : storeId,
      });

      toast.success(
        `Akun karyawan "${fullName.trim()}" berhasil dibuat! Sesi Owner Anda tetap aktif.`
      );
      resetCreateForm();
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membuat akun karyawan');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (emp: EmployeeRow, nextActive: boolean) => {
    if (emp.id === currentUser?.id) {
      toast.error('Anda tidak dapat menonaktifkan akun Owner yang sedang digunakan.');
      return;
    }
    try {
      await authService.manageEmployees({
        action: 'update_employee',
        user_id: emp.id,
        is_active: nextActive,
      });
      toast.success(
        nextActive
          ? `Akun ${emp.full_name || emp.email} diaktifkan kembali.`
          : `Akun ${emp.full_name || emp.email} dinonaktifkan (tidak bisa login).`
      );
      queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah status akun');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 6) {
      toast.error('Password baru minimal 6 karakter.');
      return;
    }
    setSubmitting(true);
    try {
      await authService.manageEmployees({
        action: 'reset_password',
        user_id: resetTarget.id,
        new_password: newPassword,
      });
      toast.success(
        `Password untuk ${resetTarget.full_name || resetTarget.email} berhasil direset!`
      );
      setResetTarget(null);
      setNewPassword('');
      setShowResetPass(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mereset password');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditAccess = (emp: EmployeeRow) => {
    const resolved = emp.app_role || (emp.role === 'laundry_owner' ? 'owner' : 'kasir');
    const mapped: ManagedEmployeeRole =
      resolved === 'owner'
        ? 'owner'
        : resolved === 'kepala_cabang' || resolved === 'manager'
          ? 'kepala_cabang'
          : resolved === 'operator' || resolved === 'setrika'
            ? 'setrika'
            : resolved === 'delivery'
              ? 'delivery'
              : 'kasir';
    setEditTarget(emp);
    setEditRole(mapped);
    setEditStoreId(emp.store_id || branches[0]?.id || BRANCH_DEFINITIONS[0].id);
  };

  const handleSaveEditAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSubmitting(true);
    try {
      await authService.manageEmployees({
        action: 'update_employee',
        user_id: editTarget.id,
        app_role: editRole,
        store_id: editRole === 'owner' ? null : editStoreId,
      });
      toast.success(`Akses & penempatan cabang ${editTarget.full_name || editTarget.email} diperbarui.`);
      setEditTarget(null);
      queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui akses karyawan');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <UserCog className="h-6 w-6 text-blue-600" />
            Karyawan & Akses (RBAC)
          </h1>
          <p className="text-sm text-slate-600">
            Kelola akun staf, penempatan cabang, status aktif, dan reset password tanpa mengganggu sesi Owner.
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            resetCreateForm();
            setCreateOpen(true);
          }}
          className="h-12 px-5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-xl"
        >
          <UserPlus className="h-5 w-5 mr-2" />
          Tambah Karyawan Baru
        </Button>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <Card className="border-slate-200">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-slate-500">Total Akun Terdaftar</p>
              <p className="text-2xl font-black text-slate-900 mt-0.5">{employees.length}</p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <ShieldCheck className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/40">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-emerald-700">Akun Aktif</p>
              <p className="text-2xl font-black text-emerald-900 mt-0.5">{activeCount}</p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <UserCheck className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-rose-200 bg-rose-50/40">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-rose-700">Akun Nonaktif</p>
              <p className="text-2xl font-black text-rose-900 mt-0.5">{inactiveCount}</p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
              <UserX className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter & Search Bar */}
      <Card className="border-slate-200">
        <CardHeader className="pb-3 border-b bg-slate-50/70">
          <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={branchFilter === 'ALL' ? 'default' : 'outline'}
                onClick={() => setBranchFilter('ALL')}
                className="h-10 font-bold"
              >
                Semua ({employees.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant={branchFilter === 'OWNER_ALL' ? 'default' : 'outline'}
                onClick={() => setBranchFilter('OWNER_ALL')}
                className="h-10 font-bold"
              >
                Owner
              </Button>
              {branches.map((b) => (
                <Button
                  key={b.id}
                  type="button"
                  size="sm"
                  variant={branchFilter === b.id ? 'default' : 'outline'}
                  onClick={() => setBranchFilter(b.id)}
                  className="h-10 font-bold"
                >
                  {b.code}
                </Button>
              ))}
            </div>
            <div className="relative w-full md:w-72">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, email, no. HP..."
                className="pl-9 h-10 bg-white"
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4">
          {isLoading ? (
            <p className="text-center py-8 text-sm text-slate-500">Memuat daftar karyawan...</p>
          ) : filteredEmployees.length === 0 ? (
            <p className="text-center py-8 text-sm text-slate-500">
              Tidak ada akun karyawan yang cocok dengan filter.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredEmployees.map((emp) => {
                const resolvedRole: AppRole =
                  (emp.app_role as AppRole) || (emp.role === 'laundry_owner' ? 'owner' : 'kasir');
                const isSelf = emp.id === currentUser?.id;
                const branchLabel =
                  resolvedRole === 'owner'
                    ? 'Semua 4 Cabang'
                    : emp.store_id
                      ? `${getBranchShortNameById(emp.store_id)} (${getBranchCodeByStore(emp.store_id)})`
                      : 'Belum ditempatkan';

                return (
                  <div
                    key={emp.id}
                    className={`rounded-2xl border-2 p-4 space-y-3 transition-all ${
                      emp.is_active
                        ? 'border-slate-200 bg-white'
                        : 'border-rose-200 bg-rose-50/40 opacity-85'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-extrabold text-slate-900 text-base truncate">
                            {emp.full_name || emp.email}
                          </h3>
                          {isSelf && (
                            <Badge variant="outline" className="text-[11px] font-bold">
                              Anda
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 flex items-center gap-1.5 mt-1 truncate">
                          <Mail className="h-3.5 w-3.5 shrink-0" />
                          {emp.email}
                        </p>
                        {emp.phone && (
                          <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                            <Phone className="h-3.5 w-3.5 shrink-0" />
                            {emp.phone}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold text-slate-600">
                          {emp.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                        <Switch
                          checked={emp.is_active}
                          disabled={isSelf}
                          onCheckedChange={(checked) => void handleToggleActive(emp, checked)}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Badge className={`font-bold text-xs ${getRoleBadgeStyle(resolvedRole)}`}>
                        {ROLE_LABELS[resolvedRole] || resolvedRole}
                      </Badge>
                      <Badge variant="outline" className="text-xs font-semibold flex items-center gap-1">
                        <Building2 className="h-3 w-3 text-blue-600" />
                        {branchLabel}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2 border-t">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSelf}
                        onClick={() => openEditAccess(emp)}
                        className="h-10 font-bold flex-1"
                      >
                        <Building2 className="h-4 w-4 mr-1.5" />
                        Ubah Role / Cabang
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setResetTarget(emp);
                          setNewPassword('');
                          setShowResetPass(false);
                        }}
                        className="h-10 font-bold border-amber-300 text-amber-900 hover:bg-amber-50 flex-1"
                      >
                        <KeyRound className="h-4 w-4 mr-1.5" />
                        Reset Password
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create Employee Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl">
              <UserPlus className="h-5 w-5 text-blue-600" />
              Tambah Akun Karyawan Baru
            </DialogTitle>
            <DialogDescription>
              Password terenkripsi aman dan sesi login Owner Anda tetap aktif setelah akun dibuat.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateEmployee} className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="emp-name" className="font-bold">Nama Lengkap *</Label>
              <Input
                id="emp-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Contoh: Dewi Lestari"
                className="h-11"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="emp-email" className="font-bold">Email Login *</Label>
                <Input
                  id="emp-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="dewi.kasir@laundrypro88.id"
                  className="h-11"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="emp-phone" className="font-bold">No. HP / WhatsApp</Label>
                <Input
                  id="emp-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0812xxxxxxxx"
                  className="h-11"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="emp-password" className="font-bold">Password Awal (min. 6 karakter) *</Label>
              <div className="relative">
                <Input
                  id="emp-password"
                  type={showCreatePass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  className="h-11 pr-10"
                  minLength={6}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500"
                >
                  {showCreatePass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="font-bold">Peran / Role Akses *</Label>
              <Select
                value={appRole}
                onValueChange={(v) => setAppRole(v as ManagedEmployeeRole)}
              >
                <SelectTrigger className="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <span className="font-bold">{opt.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-slate-500">
                {ROLE_OPTIONS.find((r) => r.value === appRole)?.desc}
              </p>
            </div>

            {appRole !== 'owner' ? (
              <div className="space-y-1.5">
                <Label className="font-bold">Penempatan Cabang *</Label>
                <Select value={storeId} onValueChange={setStoreId}>
                  <SelectTrigger className="h-11">
                    <SelectValue placeholder="Pilih cabang penempatan..." />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 font-medium">
                Peran <b>Owner</b> otomatis memiliki akses penuh ke seluruh 4 cabang.
              </div>
            )}

            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" className="h-11" onClick={() => setCreateOpen(false)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="h-11 px-5 bg-blue-600 hover:bg-blue-700 text-white font-bold"
              >
                {submitting ? 'Membuat Akun...' : 'Buat Akun Karyawan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Modal */}
      <Dialog open={!!resetTarget} onOpenChange={(open) => !open && setResetTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-amber-600" />
              Reset Password Karyawan
            </DialogTitle>
            <DialogDescription>
              Masukkan password baru untuk <b>{resetTarget?.full_name || resetTarget?.email}</b>.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleResetPassword} className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="reset-pass" className="font-bold">Password Baru (min. 6 karakter) *</Label>
              <div className="relative">
                <Input
                  id="reset-pass"
                  type={showResetPass ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Ketik password baru..."
                  className="h-11 pr-10"
                  minLength={6}
                  required
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowResetPass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500"
                >
                  {showResetPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" className="h-11" onClick={() => setResetTarget(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={submitting || newPassword.length < 6}
                className="h-11 bg-amber-600 hover:bg-amber-700 text-white font-bold"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Password Baru'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Role & Branch Modal */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Ubah Role & Penempatan Cabang</DialogTitle>
            <DialogDescription>
              {editTarget?.full_name || editTarget?.email}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEditAccess} className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label className="font-bold">Peran / Role</Label>
              <Select
                value={editRole}
                onValueChange={(v) => setEditRole(v as ManagedEmployeeRole)}
              >
                <SelectTrigger className="h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {editRole !== 'owner' && (
              <div className="space-y-1.5">
                <Label className="font-bold">Penempatan Cabang</Label>
                <Select value={editStoreId} onValueChange={setEditStoreId}>
                  <SelectTrigger className="h-11">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} ({b.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" className="h-11" onClick={() => setEditTarget(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={submitting}
                className="h-11 bg-blue-600 hover:bg-blue-700 text-white font-bold"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default EmployeesPage;
