import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Copy,
  Eye,
  EyeOff,
  Globe2,
  KeyRound,
  Lock,
  Mail,
  Phone,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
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
import { Checkbox } from '@/components/ui/checkbox';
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
import {
  ACTION_PERMISSION_BOOL_ITEMS,
  HOME_PERMISSION_ITEMS,
  countCustomOverrides,
  getDefaultActionPermissionsForRole,
  getDefaultHomePermissionsForRole,
  isPureIroningRole,
  resolveActionPermissions,
  resolveHomePermissions,
  sanitizeActionPermissionsForSave,
  sanitizeHomePermissionsForSave,
  type ActionPermissionBoolKey,
  type ActionPermissionNumKey,
  type ActionPermissions88,
  type HomePermissionKey,
  type HomePermissions88,
  type PartialActionPermissions88,
  type PartialHomePermissions88,
} from '@/utils/homePermissions';

interface EmployeeRow {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  role: 'staff' | 'laundry_owner';
  app_role?: AppRole | null;
  store_id: string | null;
  can_iron?: boolean | null;
  all_branches?: boolean | null;
  home_permissions?: PartialHomePermissions88;
  action_permissions?: PartialActionPermissions88;
  is_active: boolean;
  created_at: string;
}

function isManagerRoleValue(role?: string | null): boolean {
  return role === 'manager' || role === 'kepala_cabang';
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
  const [createAllBranches, setCreateAllBranches] = useState(false);
  const [createAssignedStoreIds, setCreateAssignedStoreIds] = useState<string[]>(() => [
    userStores[0]?.store_id || BRANCH_DEFINITIONS[0].id,
  ]);
  const [createCanIron, setCreateCanIron] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Reset password modal state
  const [resetTarget, setResetTarget] = useState<EmployeeRow | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showResetPass, setShowResetPass] = useState(false);

  // Edit role/branch & home permissions modal state
  const [editTarget, setEditTarget] = useState<EmployeeRow | null>(null);
  const [editRole, setEditRole] = useState<ManagedEmployeeRole>('kasir');
  const [editStoreId, setEditStoreId] = useState<string>(BRANCH_DEFINITIONS[0].id);
  const [editAllBranches, setEditAllBranches] = useState<boolean>(false);
  const [editAssignedStoreIds, setEditAssignedStoreIds] = useState<string[]>([]);
  const [editCanIron, setEditCanIron] = useState<boolean>(false);
  const [editHomePermissions, setEditHomePermissions] = useState<HomePermissions88>(() =>
    getDefaultHomePermissionsForRole('kasir')
  );
  const [editUseRoleDefaults, setEditUseRoleDefaults] = useState<boolean>(true);
  const [editActionPermissions, setEditActionPermissions] = useState<ActionPermissions88>(() =>
    getDefaultActionPermissionsForRole('kasir')
  );
  const [editUseActionDefaults, setEditUseActionDefaults] = useState<boolean>(true);
  const [copySourceId, setCopySourceId] = useState<string>('');

  const branches = useMemo(() => {
    const activeOnly = userStores.filter((s) => s.is_active !== false);
    if (activeOnly.length > 0) {
      return activeOnly.map((s) => ({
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
        .select('id, email, full_name, phone, role, app_role, store_id, can_iron, all_branches, home_permissions, action_permissions, is_active, created_at')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as EmployeeRow[];
    },
  });

  const { data: managerAssignmentsMap = {}, refetch: refetchAssignments } = useQuery({
    queryKey: ['manager-store-assignments'],
    queryFn: async (): Promise<Record<string, string[]>> => {
      try {
        const { data, error } = await (supabase as any)
          .from('manager_store_assignments')
          .select('user_id, store_id');
        if (error) return {};
        const map: Record<string, string[]> = {};
        for (const row of (data || []) as Array<{ user_id: string; store_id: string }>) {
          if (!map[row.user_id]) map[row.user_id] = [];
          if (!map[row.user_id].includes(row.store_id)) {
            map[row.user_id].push(row.store_id);
          }
        }
        return map;
      } catch {
        return {};
      }
    },
  });

  const activeBranchIdSet = useMemo(() => new Set(branches.map((b) => b.id)), [branches]);

  const getManagerEffectiveBranchIds = (emp: EmployeeRow): string[] => {
    if (emp.all_branches) return branches.map((b) => b.id);
    const assigned = (managerAssignmentsMap[emp.id] || []).filter((id) =>
      activeBranchIdSet.has(id)
    );
    if (assigned.length > 0) return assigned;
    return emp.store_id && activeBranchIdSet.has(emp.store_id) ? [emp.store_id] : [];
  };

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((emp) => {
      const resolvedRole = emp.app_role || (emp.role === 'laundry_owner' ? 'owner' : 'kasir');
      if (branchFilter !== 'ALL') {
        if (branchFilter === 'OWNER_ALL') {
          if (resolvedRole !== 'owner') return false;
        } else if (isManagerRoleValue(resolvedRole)) {
          if (!emp.all_branches) {
            const assigned = managerAssignmentsMap[emp.id] || [];
            const hasAccess =
              assigned.length > 0
                ? assigned.includes(branchFilter)
                : emp.store_id === branchFilter;
            if (!hasAccess) return false;
          }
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
  }, [employees, branchFilter, search, managerAssignmentsMap]);

  const activeCount = employees.filter((e) => e.is_active).length;
  const inactiveCount = employees.length - activeCount;

  const resetCreateForm = () => {
    const defaultBranchId = branches[0]?.id || BRANCH_DEFINITIONS[0].id;
    setFullName('');
    setEmail('');
    setPhone('');
    setPassword('');
    setShowCreatePass(false);
    setAppRole('kasir');
    setCreateCanIron(false);
    setCreateAllBranches(false);
    setCreateAssignedStoreIds([defaultBranchId]);
    setStoreId(defaultBranchId);
  };

  const handleToggleCreateBranch = (branchId: string, checked: boolean) => {
    setCreateAssignedStoreIds((prev) => {
      const next = checked
        ? Array.from(new Set([...prev, branchId]))
        : prev.filter((id) => id !== branchId);
      if (!checked && storeId === branchId) {
        setStoreId(next[0] || branches[0]?.id || BRANCH_DEFINITIONS[0].id);
      } else if (checked && !next.includes(storeId)) {
        setStoreId(branchId);
      }
      return next;
    });
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || password.length < 6) {
      toast.error('Nama lengkap, email, dan password minimal 6 karakter wajib diisi.');
      return;
    }

    const creatingManager = isManagerRoleValue(appRole);
    if (creatingManager && !createAllBranches && createAssignedStoreIds.length === 0) {
      toast.error('Pilih minimal 1 cabang penempatan untuk Manager (atau aktifkan Semua Cabang Aktif).');
      return;
    }

    const allowedPrimaryIds = creatingManager
      ? createAllBranches
        ? branches.map((b) => b.id)
        : createAssignedStoreIds
      : [storeId];
    const resolvedPrimaryStoreId =
      appRole === 'owner'
        ? null
        : allowedPrimaryIds.includes(storeId)
          ? storeId
          : allowedPrimaryIds[0] || branches[0]?.id || null;

    if (appRole !== 'owner' && !resolvedPrimaryStoreId) {
      toast.error('Pilih cabang penempatan karyawan terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      const effectiveCanIron = isPureIroningRole(appRole) ? true : createCanIron;
      const persistedRole: AppRole = creatingManager ? 'manager' : appRole;
      const created = await authService.manageEmployees<{ user?: { id?: string } }>({
        action: 'create_employee',
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim() || null,
        password,
        app_role: persistedRole,
        store_id: resolvedPrimaryStoreId,
        can_iron: effectiveCanIron,
      });

      if (created?.user?.id) {
        if (effectiveCanIron) {
          await authService.ownerUpdateEmployeeAccess({
            userId: created.user.id,
            appRole: persistedRole,
            storeId: resolvedPrimaryStoreId,
            updateStore: persistedRole !== 'owner',
            canIron: effectiveCanIron,
          });
        }
        if (creatingManager && resolvedPrimaryStoreId) {
          await authService.ownerSyncManagerBranches({
            userId: created.user.id,
            isManager: true,
            allBranches: createAllBranches,
            assignedStoreIds: createAllBranches ? [] : createAssignedStoreIds,
            primaryStoreId: resolvedPrimaryStoreId,
          });
        }
      }

      toast.success(
        `Akun karyawan "${fullName.trim()}" berhasil dibuat! Sesi Owner Anda tetap aktif.`
      );
      resetCreateForm();
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      queryClient.invalidateQueries({ queryKey: ['manager-store-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['ironing-staff-roster'] });
      void refetch();
      void refetchAssignments();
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
    const fallbackBranch = branches[0]?.id || BRANCH_DEFINITIONS[0].id;
    const validPrimary =
      emp.store_id && activeBranchIdSet.has(emp.store_id) ? emp.store_id : fallbackBranch;
    const existingAssigned = (managerAssignmentsMap[emp.id] || []).filter((id) =>
      activeBranchIdSet.has(id)
    );
    const initialAssigned =
      existingAssigned.length > 0 ? existingAssigned : validPrimary ? [validPrimary] : [];

    setEditTarget(emp);
    setEditRole(mapped);
    setEditStoreId(validPrimary);
    setEditAllBranches(isManagerRoleValue(mapped) ? Boolean(emp.all_branches) : false);
    setEditAssignedStoreIds(initialAssigned);
    setEditCanIron(isPureIroningRole(mapped) ? true : Boolean(emp.can_iron));
    setEditHomePermissions(resolveHomePermissions(mapped, emp.home_permissions));
    setEditUseRoleDefaults(!emp.home_permissions);
    setEditActionPermissions(resolveActionPermissions(mapped, emp.action_permissions));
    setEditUseActionDefaults(!emp.action_permissions);
    setCopySourceId('');
  };

  const handleEditRoleChange = (nextRole: ManagedEmployeeRole) => {
    setEditRole(nextRole);
    if (isPureIroningRole(nextRole)) {
      setEditCanIron(true);
    }
    if (!isManagerRoleValue(nextRole)) {
      setEditAllBranches(false);
      if (!editStoreId || !activeBranchIdSet.has(editStoreId)) {
        setEditStoreId(branches[0]?.id || BRANCH_DEFINITIONS[0].id);
      }
    } else if (!editAllBranches && editAssignedStoreIds.length === 0) {
      const initial =
        editStoreId && activeBranchIdSet.has(editStoreId)
          ? editStoreId
          : branches[0]?.id || BRANCH_DEFINITIONS[0].id;
      setEditAssignedStoreIds([initial]);
      setEditStoreId(initial);
    }
    if (editUseRoleDefaults) {
      setEditHomePermissions(getDefaultHomePermissionsForRole(nextRole));
    }
    if (editUseActionDefaults) {
      setEditActionPermissions(getDefaultActionPermissionsForRole(nextRole));
    }
  };

  const handleToggleEditBranch = (branchId: string, checked: boolean) => {
    setEditAssignedStoreIds((prev) => {
      const next = checked
        ? Array.from(new Set([...prev, branchId]))
        : prev.filter((id) => id !== branchId);
      if (!checked && editStoreId === branchId) {
        setEditStoreId(next[0] || branches[0]?.id || BRANCH_DEFINITIONS[0].id);
      } else if (checked && !next.includes(editStoreId)) {
        setEditStoreId(branchId);
      }
      return next;
    });
  };

  const handleToggleHomePerm = (key: HomePermissionKey, checked: boolean) => {
    setEditUseRoleDefaults(false);
    setEditHomePermissions((prev) => ({ ...prev, [key]: checked }));
  };

  const handleToggleActionBool = (key: ActionPermissionBoolKey, checked: boolean) => {
    setEditUseActionDefaults(false);
    setEditActionPermissions((prev) => ({ ...prev, [key]: checked }));
  };

  const handleChangeActionNum = (key: ActionPermissionNumKey, rawVal: string) => {
    setEditUseActionDefaults(false);
    const trimmed = rawVal.trim();
    if (trimmed === '') {
      setEditActionPermissions((prev) => ({ ...prev, [key]: null }));
      return;
    }
    const num = Number(trimmed);
    if (Number.isFinite(num) && num >= 0) {
      setEditActionPermissions((prev) => ({ ...prev, [key]: num }));
    }
  };

  const handleCopyPermissionsFromEmployee = (sourceId: string) => {
    setCopySourceId(sourceId);
    const source = employees.find((e) => e.id === sourceId);
    if (!source) return;
    const srcRole = source.app_role || (source.role === 'laundry_owner' ? 'owner' : 'kasir');
    setEditHomePermissions(resolveHomePermissions(srcRole, source.home_permissions));
    setEditUseRoleDefaults(false);
    setEditActionPermissions(resolveActionPermissions(srcRole, source.action_permissions));
    setEditUseActionDefaults(false);
    if (!isPureIroningRole(editRole)) {
      setEditCanIron(Boolean(source.can_iron));
    }
    toast.success(
      `Otoritas disalin dari ${source.full_name || source.email} (klik Simpan Perubahan untuk menerapkan).`
    );
  };

  const handleRestoreRoleDefaults = () => {
    setEditHomePermissions(getDefaultHomePermissionsForRole(editRole));
    setEditUseRoleDefaults(true);
    setEditActionPermissions(getDefaultActionPermissionsForRole(editRole));
    setEditUseActionDefaults(true);
    setCopySourceId('');
    if (isPureIroningRole(editRole)) {
      setEditCanIron(true);
    }
    toast.info('Seluruh otoritas dikembalikan ke bawaan role (klik Simpan untuk menerapkan).');
  };

  const handleSaveEditAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;

    const editingAsManager = isManagerRoleValue(editRole);
    if (editingAsManager && !editAllBranches && editAssignedStoreIds.length === 0) {
      toast.error('Pilih minimal 1 cabang penempatan untuk Manager (atau aktifkan Semua Cabang Aktif).');
      return;
    }

    const allowedPrimaryIds = editingAsManager
      ? editAllBranches
        ? branches.map((b) => b.id)
        : editAssignedStoreIds
      : [editStoreId];

    const resolvedPrimaryStoreId =
      editRole === 'owner'
        ? null
        : allowedPrimaryIds.includes(editStoreId)
          ? editStoreId
          : allowedPrimaryIds[0] || branches[0]?.id || null;

    if (editRole !== 'owner' && !resolvedPrimaryStoreId) {
      toast.error('Cabang utama / penempatan wajib dipilih.');
      return;
    }

    setSubmitting(true);
    try {
      const effectiveCanIron = isPureIroningRole(editRole) ? true : editCanIron;
      const persistedRole: AppRole = editingAsManager ? 'manager' : editRole;
      const permsPayload =
        persistedRole === 'owner' || editUseRoleDefaults
          ? null
          : sanitizeHomePermissionsForSave(editHomePermissions);
      const actionPermsPayload =
        persistedRole === 'owner' || editUseActionDefaults
          ? null
          : sanitizeActionPermissionsForSave(editActionPermissions);

      await authService.ownerUpdateEmployeeAccess({
        userId: editTarget.id,
        appRole: persistedRole,
        storeId: resolvedPrimaryStoreId,
        updateStore: true,
        canIron: effectiveCanIron,
        homePermissions: permsPayload,
        updatePermissions: true,
        actionPermissions: actionPermsPayload,
        updateActionPermissions: true,
      });

      await authService.ownerSyncManagerBranches({
        userId: editTarget.id,
        isManager: editingAsManager,
        allBranches: editingAsManager ? editAllBranches : false,
        assignedStoreIds: editingAsManager && !editAllBranches ? editAssignedStoreIds : [],
        primaryStoreId: resolvedPrimaryStoreId,
      });

      toast.success(
        `Akses, Penempatan Cabang & Otoritas Beranda ${editTarget.full_name || editTarget.email} diperbarui.`
      );
      setEditTarget(null);
      queryClient.invalidateQueries({ queryKey: ['employees-list'] });
      queryClient.invalidateQueries({ queryKey: ['manager-store-assignments'] });
      queryClient.invalidateQueries({ queryKey: ['ironing-staff-roster'] });
      queryClient.invalidateQueries({ queryKey: ['store-archive-stats'] });
      void refetch();
      void refetchAssignments();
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
                const isMgr = isManagerRoleValue(resolvedRole);
                const mgrBranchIds = isMgr ? getManagerEffectiveBranchIds(emp) : [];
                const branchLabel =
                  resolvedRole === 'owner'
                    ? 'Semua Cabang (Owner)'
                    : isMgr && emp.all_branches
                      ? `Semua Cabang (${branches.length} Aktif)`
                      : isMgr && mgrBranchIds.length > 1
                        ? mgrBranchIds
                            .map((id) => {
                              const b = branches.find((x) => x.id === id);
                              return b ? b.code : getBranchCodeByStore(id);
                            })
                            .join(' • ')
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
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold flex items-center gap-1 ${
                          isMgr && (emp.all_branches || mgrBranchIds.length > 1)
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-bold'
                            : ''
                        }`}
                      >
                        {isMgr && emp.all_branches ? (
                          <Globe2 className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Building2 className="h-3 w-3 text-blue-600" />
                        )}
                        {branchLabel}
                      </Badge>
                      {!isPureIroningRole(resolvedRole) && emp.can_iron && (
                        <Badge className="bg-purple-100 text-purple-900 border border-purple-300 text-xs font-bold gap-1">
                          <Sparkles className="h-3 w-3" />
                          Rangkap Setrika
                        </Badge>
                      )}
                      {(() => {
                        const customCount = countCustomOverrides(
                          resolvedRole,
                          emp.home_permissions,
                          emp.action_permissions
                        );
                        return customCount > 0 ? (
                          <Badge className="bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold gap-1">
                            <SlidersHorizontal className="h-3 w-3" />
                            Otoritas Kustom ({customCount})
                          </Badge>
                        ) : null;
                      })()}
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
                        <SlidersHorizontal className="h-4 w-4 mr-1.5" />
                        Atur Akses & Otoritas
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
                onValueChange={(v) => {
                  const next = v as ManagedEmployeeRole;
                  setAppRole(next);
                  setCreateCanIron(isPureIroningRole(next));
                }}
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

            {appRole !== 'owner' && (
              <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-purple-950 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-purple-600" />
                    Akses Rangkap Setrika
                  </p>
                  <p className="text-[11px] text-purple-900/80">
                    {isPureIroningRole(appRole)
                      ? 'Otomatis aktif & terkunci untuk peran Penyetrika.'
                      : 'Aktifkan jika staf ini juga bertugas menyetrika di cabangnya.'}
                  </p>
                </div>
                <Switch
                  checked={isPureIroningRole(appRole) ? true : createCanIron}
                  disabled={isPureIroningRole(appRole)}
                  onCheckedChange={setCreateCanIron}
                />
              </div>
            )}

            {appRole === 'owner' ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900 font-medium">
                Peran <b>Owner</b> otomatis memiliki akses penuh ke seluruh cabang.
              </div>
            ) : isManagerRoleValue(appRole) ? (
              <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                      <Globe2 className="h-4 w-4 text-emerald-600" />
                      Semua Cabang Aktif
                    </p>
                    <p className="text-[11px] text-emerald-900/80">
                      Otomatis mencakup semua cabang aktif saat ini maupun cabang baru (tetap tanpa akses keuangan global Owner).
                    </p>
                  </div>
                  <Switch
                    checked={createAllBranches}
                    onCheckedChange={(checked) => {
                      setCreateAllBranches(checked);
                      if (!checked && createAssignedStoreIds.length === 0 && branches[0]) {
                        setCreateAssignedStoreIds([branches[0].id]);
                        setStoreId(branches[0].id);
                      }
                    }}
                  />
                </div>

                {!createAllBranches && (
                  <div className="space-y-2 border-t border-emerald-200 pt-2.5">
                    <Label className="text-xs font-extrabold text-slate-800">
                      Pilih Cabang Penugasan (Min. 1 Cabang) *
                    </Label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {branches.map((b) => {
                        const checked = createAssignedStoreIds.includes(b.id);
                        return (
                          <label
                            key={b.id}
                            className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 cursor-pointer text-xs font-bold ${
                              checked
                                ? 'border-emerald-500 bg-white text-emerald-950'
                                : 'border-slate-200 bg-white/70 text-slate-700'
                            }`}
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(v) => handleToggleCreateBranch(b.id, Boolean(v))}
                            />
                            <span className="truncate">
                              {b.name.replace('Laundry Pro 88 - ', '')} ({b.code})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {createAssignedStoreIds.length === 0 && (
                      <p className="text-[11px] font-bold text-rose-700">
                        Wajib memilih minimal 1 cabang sebelum menyimpan.
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 border-t border-emerald-200 pt-2.5">
                  <Label className="text-xs font-extrabold text-slate-800">
                    Cabang Utama (Default Login) *
                  </Label>
                  <Select
                    value={
                      (createAllBranches ? branches : branches.filter((b) => createAssignedStoreIds.includes(b.id))).some(
                        (b) => b.id === storeId
                      )
                        ? storeId
                        : (createAllBranches ? branches[0]?.id : createAssignedStoreIds[0]) || ''
                    }
                    onValueChange={setStoreId}
                    disabled={!createAllBranches && createAssignedStoreIds.length === 0}
                  >
                    <SelectTrigger className="h-11 bg-white">
                      <SelectValue placeholder="Pilih cabang utama..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(createAllBranches
                        ? branches
                        : branches.filter((b) => createAssignedStoreIds.includes(b.id))
                      ).map((b) => (
                        <SelectItem key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : (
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

      {/* Edit Role, Branch, Rangkap Setrika & Otoritas Beranda Modal */}
      <Dialog open={!!editTarget} onOpenChange={(open) => !open && setEditTarget(null)}>
        <DialogContent className="max-w-xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <SlidersHorizontal className="h-5 w-5 text-blue-600" />
              Atur Akses & Otoritas Beranda
            </DialogTitle>
            <DialogDescription>
              <b>{editTarget?.full_name || editTarget?.email}</b> ({editTarget?.email})
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEditAccess} className="space-y-4 py-1">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="font-bold">Peran / Role</Label>
                <Select
                  value={editRole}
                  onValueChange={(v) => handleEditRoleChange(v as ManagedEmployeeRole)}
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

              {/* Warning when demoting from Manager to another non-Owner role */}
              {editTarget &&
                isManagerRoleValue(editTarget.app_role) &&
                !isManagerRoleValue(editRole) &&
                editRole !== 'owner' && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Peran diubah dari <b>Manager</b> ke <b>{ROLE_LABELS[editRole]}</b>: opsi{' '}
                      <b>Semua Cabang</b> otomatis dimatikan dan penugasan multi-cabang lama akan
                      dihapus. Karyawan hanya akan mengakses 1 cabang penempatan di bawah.
                    </span>
                  </div>
                )}

              {editRole !== 'owner' && isManagerRoleValue(editRole) ? (
                <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                        <Globe2 className="h-4 w-4 text-emerald-600" />
                        Semua Cabang Aktif
                      </p>
                      <p className="text-[11px] text-emerald-900/80">
                        Otomatis mencakup semua cabang aktif saat ini maupun cabang baru (kecuali cabang arsip). Tetap tanpa akses Laporan Keuangan global Owner, Karyawan, & Arsip Cabang.
                      </p>
                    </div>
                    <Switch
                      checked={editAllBranches}
                      onCheckedChange={(checked) => {
                        setEditAllBranches(checked);
                        if (!checked && editAssignedStoreIds.length === 0) {
                          const fallback =
                            editStoreId && activeBranchIdSet.has(editStoreId)
                              ? editStoreId
                              : branches[0]?.id || BRANCH_DEFINITIONS[0].id;
                          setEditAssignedStoreIds([fallback]);
                          setEditStoreId(fallback);
                        }
                      }}
                    />
                  </div>

                  {!editAllBranches && (
                    <div className="space-y-2 border-t border-emerald-200 pt-2.5">
                      <Label className="text-xs font-extrabold text-slate-800">
                        Pilih Cabang Penugasan Manager (Min. 1 Cabang) *
                      </Label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {branches.map((b) => {
                          const checked = editAssignedStoreIds.includes(b.id);
                          return (
                            <label
                              key={b.id}
                              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 cursor-pointer text-xs font-bold ${
                                checked
                                  ? 'border-emerald-500 bg-white text-emerald-950'
                                  : 'border-slate-200 bg-white/70 text-slate-700'
                              }`}
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(v) => handleToggleEditBranch(b.id, Boolean(v))}
                              />
                              <span className="truncate">
                                {b.name.replace('Laundry Pro 88 - ', '')} ({b.code})
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      {editAssignedStoreIds.length === 0 && (
                        <p className="text-[11px] font-bold text-rose-700">
                          Wajib memilih minimal 1 cabang sebelum menyimpan.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 border-t border-emerald-200 pt-2.5">
                    <Label className="text-xs font-extrabold text-slate-800">
                      Cabang Utama (Default Login) *
                    </Label>
                    <Select
                      value={
                        (editAllBranches
                          ? branches
                          : branches.filter((b) => editAssignedStoreIds.includes(b.id))
                        ).some((b) => b.id === editStoreId)
                          ? editStoreId
                          : (editAllBranches ? branches[0]?.id : editAssignedStoreIds[0]) || ''
                      }
                      onValueChange={setEditStoreId}
                      disabled={!editAllBranches && editAssignedStoreIds.length === 0}
                    >
                      <SelectTrigger className="h-11 bg-white">
                        <SelectValue placeholder="Pilih cabang utama..." />
                      </SelectTrigger>
                      <SelectContent>
                        {(editAllBranches
                          ? branches
                          : branches.filter((b) => editAssignedStoreIds.includes(b.id))
                        ).map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name} ({b.code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              ) : editRole !== 'owner' ? (
                <div className="space-y-1.5">
                  <Label className="font-bold">Penempatan Cabang *</Label>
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
              ) : null}
            </div>

            {editRole !== 'owner' && (
              <div className="rounded-2xl border-2 border-slate-200 bg-slate-50/70 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                  <div>
                    <h4 className="text-sm font-black text-slate-900">
                      Atur Otoritas Beranda, Aksi Sensitif &amp; Rangkap Setrika
                    </h4>
                    <p className="text-xs text-slate-600">
                      {editUseRoleDefaults && editUseActionDefaults
                        ? 'Saat ini memakai pengaturan bawaan role.'
                        : 'Menggunakan pengaturan otoritas kustom untuk akun ini.'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRestoreRoleDefaults}
                    className="h-9 text-xs font-bold bg-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                    Kembalikan ke Bawaan Role
                  </Button>
                </div>

                {/* Copy permissions from another employee */}
                <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 space-y-1.5">
                  <Label className="text-xs font-extrabold text-blue-950 flex items-center gap-1.5">
                    <Copy className="h-3.5 w-3.5 text-blue-600" />
                    Salin Otoritas dari Karyawan Lain
                  </Label>
                  <Select value={copySourceId} onValueChange={handleCopyPermissionsFromEmployee}>
                    <SelectTrigger className="h-10 bg-white text-xs font-semibold">
                      <SelectValue placeholder="Pilih karyawan acuan untuk menyalin semua saklar & batas..." />
                    </SelectTrigger>
                    <SelectContent>
                      {employees
                        .filter((e) => e.id !== editTarget?.id && e.role !== 'laundry_owner')
                        .map((e) => {
                          const r = e.app_role || 'kasir';
                          return (
                            <SelectItem key={e.id} value={e.id}>
                              {e.full_name || e.email} ({ROLE_LABELS[r] || r} •{' '}
                              {e.store_id ? getBranchShortNameById(e.store_id) : '-'})
                            </SelectItem>
                          );
                        })}
                    </SelectContent>
                  </Select>
                </div>

                {/* Single source of truth: public.users.can_iron */}
                <div className="rounded-xl border border-purple-200 bg-purple-50/80 p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-purple-950 flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-purple-600" />
                      Rangkap Setrika (Menu /setrika)
                      {isPureIroningRole(editRole) && (
                        <Badge className="bg-purple-200 text-purple-950 text-[10px] gap-1">
                          <Lock className="h-2.5 w-2.5" /> Terkunci
                        </Badge>
                      )}
                    </p>
                    <p className="text-[11px] text-purple-900/80 mt-0.5">
                      {isPureIroningRole(editRole)
                        ? 'Role Setrika otomatis selalu memiliki akses Antrean Setrika & Capaian Saya.'
                        : 'Menambah menu Setrika (cabang sendiri) & masuk Rekap Kinerja Setrika tanpa menghapus menu Kasir/Manager.'}
                    </p>
                  </div>
                  <Switch
                    checked={isPureIroningRole(editRole) ? true : editCanIron}
                    disabled={isPureIroningRole(editRole)}
                    onCheckedChange={setEditCanIron}
                  />
                </div>

                {(editRole === 'kasir' || editRole === 'kepala_cabang') && (
                  <>
                    <div className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                        Panel & Aksi Beranda
                      </p>
                      <div className="space-y-2">
                        {HOME_PERMISSION_ITEMS.filter((i) => i.group === 'header_actions').map(
                          (item) => (
                            <div
                              key={item.key}
                              className="rounded-xl border bg-white px-3 py-2.5 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900">{item.label}</p>
                                <p className="text-[11px] text-slate-500">{item.description}</p>
                              </div>
                              <Switch
                                checked={editHomePermissions[item.key]}
                                onCheckedChange={(checked) => handleToggleHomePerm(item.key, checked)}
                              />
                            </div>
                          )
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                        Tab Daftar Kerja Beranda Kasir
                      </p>
                      <div className="space-y-2">
                        {HOME_PERMISSION_ITEMS.filter((i) => i.group === 'home_tabs').map((item) => (
                          <div
                            key={item.key}
                            className="rounded-xl border bg-white px-3 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900">{item.label}</p>
                              <p className="text-[11px] text-slate-500">{item.description}</p>
                            </div>
                            <Switch
                              checked={editHomePermissions[item.key]}
                              onCheckedChange={(checked) => handleToggleHomePerm(item.key, checked)}
                            />
                          </div>
                        ))}
                      </div>
                    </div>

                    {editRole === 'kepala_cabang' && (
                      <p className="text-[11px] text-slate-600 bg-white border rounded-lg px-3 py-2">
                        <b>Catatan Keamanan Manager:</b> Pengaturan ini hanya mengatur tampilan beranda cabang dan tidak membuka akses ke Laporan Keuangan lintas cabang milik Owner maupun Log Aktivitas.
                      </p>
                    )}
                  </>
                )}

                {/* Sensitive Action Permissions (Customizable for every non-owner role) */}
                <div className="space-y-3 border-t border-slate-200 pt-3">
                  <div>
                    <p className="text-xs font-black uppercase tracking-wider text-slate-800">
                      Otoritas Aksi Sensitif (Ditegakkan di UI &amp; RLS Supabase)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Atur izin diskon, harga, pengajuan/batal/refund, batas pengeluaran, sensor nomor WA, cetak ulang, rak, dan ketersediaan layanan.
                    </p>
                  </div>

                  {/* Group 1: Diskon & Harga */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-700">
                      Diskon &amp; Harga
                    </p>
                    {ACTION_PERMISSION_BOOL_ITEMS.filter((i) => i.group === 'discount_price').map(
                      (item) => (
                        <div
                          key={item.key}
                          className="rounded-xl border bg-white px-3 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900">{item.label}</p>
                            <p className="text-[11px] text-slate-500">{item.description}</p>
                          </div>
                          <Switch
                            checked={editActionPermissions[item.key]}
                            onCheckedChange={(checked) => handleToggleActionBool(item.key, checked)}
                          />
                        </div>
                      )
                    )}
                    {editActionPermissions.can_give_discount && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold text-indigo-950">
                            Maks. Diskon Nominal (Rp) — opsional
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            value={editActionPermissions.max_discount_amount ?? ''}
                            onChange={(e) =>
                              handleChangeActionNum('max_discount_amount', e.target.value)
                            }
                            placeholder="Kosong = tanpa batas"
                            className="h-9 bg-white text-xs font-bold"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] font-bold text-indigo-950">
                            Maks. Diskon Persentase (%) — opsional
                          </Label>
                          <Input
                            type="number"
                            min={0}
                            max={100}
                            value={editActionPermissions.max_discount_percent ?? ''}
                            onChange={(e) =>
                              handleChangeActionNum('max_discount_percent', e.target.value)
                            }
                            placeholder="Contoh: 10 (kosong = tanpa batas)"
                            className="h-9 bg-white text-xs font-bold"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Group 2: Pengajuan, Batal & Refund */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700">
                      Pengajuan, Batal &amp; Refund
                    </p>
                    {ACTION_PERMISSION_BOOL_ITEMS.filter((i) => i.group === 'cancel_refund').map(
                      (item) => (
                        <div
                          key={item.key}
                          className="rounded-xl border bg-white px-3 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900">{item.label}</p>
                            <p className="text-[11px] text-slate-500">{item.description}</p>
                          </div>
                          <Switch
                            checked={editActionPermissions[item.key]}
                            onCheckedChange={(checked) => handleToggleActionBool(item.key, checked)}
                          />
                        </div>
                      )
                    )}
                    {editActionPermissions.can_cancel_order && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-3 space-y-1">
                        <Label className="text-[11px] font-bold text-rose-950">
                          Batas Jam Pembatalan Langsung (cancel_window_hours) — opsional
                        </Label>
                        <Input
                          type="number"
                          min={0}
                          value={editActionPermissions.cancel_window_hours ?? ''}
                          onChange={(e) =>
                            handleChangeActionNum('cancel_window_hours', e.target.value)
                          }
                          placeholder="0 = hanya hari/shift berjalan • 1 = maks 1 jam • kosong = tanpa batas"
                          className="h-9 bg-white text-xs font-bold"
                        />
                        <p className="text-[10px] text-rose-800/80">
                          Edit/batal mundur 30 hari tetap eksklusif Owner.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Group 3: Pengeluaran & Kas */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-700">
                      Pengeluaran &amp; Kas
                    </p>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3 space-y-1">
                      <Label className="text-[11px] font-bold text-amber-950">
                        Batas Nominal Pengeluaran Tanpa Foto Nota (Rp) — opsional
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        value={editActionPermissions.max_expense_amount ?? ''}
                        onChange={(e) =>
                          handleChangeActionNum('max_expense_amount', e.target.value)
                        }
                        placeholder="Contoh: 100000 (kosong = foto nota selalu opsional)"
                        className="h-9 bg-white text-xs font-bold"
                      />
                      <p className="text-[10px] text-amber-900/80">
                        Opsi 1: Pengeluaran di atas batas ini wajib melampirkan foto nota (divalidasi di UI &amp; RLS Supabase).
                      </p>
                    </div>
                  </div>

                  {/* Group 4: Data Pelanggan & Laporan */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                      Data Pelanggan &amp; Laporan
                    </p>
                    {ACTION_PERMISSION_BOOL_ITEMS.filter((i) => i.group === 'customer_report').map(
                      (item) => (
                        <div
                          key={item.key}
                          className="rounded-xl border bg-white px-3 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900">{item.label}</p>
                            <p className="text-[11px] text-slate-500">{item.description}</p>
                          </div>
                          <Switch
                            checked={editActionPermissions[item.key]}
                            onCheckedChange={(checked) => handleToggleActionBool(item.key, checked)}
                          />
                        </div>
                      )
                    )}
                    <div className="rounded-xl border bg-white p-3 space-y-1">
                      <Label className="text-[11px] font-bold text-slate-800">
                        Batas Riwayat Order Selesai/Batal (Hari) — opsional
                      </Label>
                      <Input
                        type="number"
                        min={1}
                        value={editActionPermissions.order_history_days ?? ''}
                        onChange={(e) =>
                          handleChangeActionNum('order_history_days', e.target.value)
                        }
                        placeholder="Contoh: 7 atau 30 (kosong = tanpa batas)"
                        className="h-9 bg-white text-xs font-bold"
                      />
                      <p className="text-[10px] text-slate-500">
                        Order antrean aktif tetap selalu tampil agar operasional tidak terganggu.
                      </p>
                    </div>
                  </div>

                  {/* Group 5: Operasional & Cetak */}
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-700">
                      Operasional &amp; Cetak
                    </p>
                    {ACTION_PERMISSION_BOOL_ITEMS.filter(
                      (i) => i.group === 'operations_print'
                    ).map((item) => (
                      <div
                        key={item.key}
                        className="rounded-xl border bg-white px-3 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">{item.label}</p>
                          <p className="text-[11px] text-slate-500">{item.description}</p>
                        </div>
                        <Switch
                          checked={editActionPermissions[item.key]}
                          onCheckedChange={(checked) => handleToggleActionBool(item.key, checked)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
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
