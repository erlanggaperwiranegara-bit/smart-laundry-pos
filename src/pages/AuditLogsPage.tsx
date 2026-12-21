import React, { useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  Calendar,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AUDIT_ACTION_LABELS,
  type AuditLogRow,
} from '@/services/auditLogService';
import {
  BRANCH_DEFINITIONS,
  getBranchCodeByStore,
  getBranchShortNameById,
} from '@/types/laundryPro88';
import { formatDateTimeWIB } from '@/utils/estimatedSession';

function toLocalDateStr(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatAuditDetails(details: Record<string, unknown> | null | undefined): string {
  if (!details || typeof details !== 'object') return '-';
  const parts: string[] = [];
  if (details.order_code) parts.push(`Order: ${String(details.order_code)}`);
  if (details.customer_name) parts.push(`Pelanggan: ${String(details.customer_name)}`);
  if (details.employee_name) parts.push(`Karyawan: ${String(details.employee_name)}`);
  if (details.service_name) parts.push(`Layanan: ${String(details.service_name)}`);
  if (typeof details.new_is_active === 'boolean') {
    parts.push(`Status: ${details.new_is_active ? 'Aktif' : 'Nonaktif'}`);
  }
  if (typeof details.discount_amount === 'number') {
    parts.push(`Diskon: Rp ${Number(details.discount_amount).toLocaleString('id-ID')}`);
  }
  if (typeof details.refund_amount === 'number') {
    parts.push(`Refund: Rp ${Number(details.refund_amount).toLocaleString('id-ID')}`);
  }
  if (typeof details.reprint_count === 'number') {
    parts.push(`Cetak ke-${details.reprint_count}`);
  }
  if (details.from_rack || details.to_rack) {
    parts.push(`Rak: ${String(details.from_rack || '-')} → ${String(details.to_rack || '-')}`);
  }
  if (details.from_staff || details.to_staff) {
    parts.push(`Penyetrika: ${String(details.from_staff || '-')} → ${String(details.to_staff || '-')}`);
  }
  if (details.reason) parts.push(`Alasan: "${String(details.reason)}"`);
  if (details.app_role) parts.push(`Role: ${String(details.app_role)}`);
  if (parts.length > 0) return parts.join(' • ');

  try {
    const raw = JSON.stringify(details);
    return raw === '{}' ? '-' : raw.slice(0, 180);
  } catch {
    return '-';
  }
}

export const AuditLogsPage: React.FC = () => {
  usePageTitle('Log Aktivitas — Laundry Pro 88');
  const { userStores } = useStore();

  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return toLocalDateStr(d);
  });
  const [dateTo, setDateTo] = useState<string>(() => toLocalDateStr(new Date()));
  const [searchQuery, setSearchQuery] = useState<string>('');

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

  const {
    data: logs = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: ['owner-audit-logs', branchFilter, actionFilter, dateFrom, dateTo],
    queryFn: async (): Promise<AuditLogRow[]> => {
      let query = (supabase as any)
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);

      if (branchFilter !== 'ALL') {
        query = query.eq('store_id', branchFilter);
      }
      if (actionFilter !== 'ALL') {
        query = query.eq('action', actionFilter);
      }
      if (dateFrom) {
        query = query.gte('created_at', `${dateFrom}T00:00:00+07:00`);
      }
      if (dateTo) {
        query = query.lte('created_at', `${dateTo}T23:59:59+07:00`);
      }

      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as AuditLogRow[];
    },
  });

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((log) => {
      const actionMeta = AUDIT_ACTION_LABELS[log.action]?.label || log.action;
      const detailsStr = formatAuditDetails(log.details);
      return (
        log.actor_name.toLowerCase().includes(q) ||
        actionMeta.toLowerCase().includes(q) ||
        (log.target_id || '').toLowerCase().includes(q) ||
        detailsStr.toLowerCase().includes(q)
      );
    });
  }, [logs, searchQuery]);

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2">
            <Activity className="h-6 w-6 text-blue-600" />
            Log Aktivitas Sensitif (Khusus Owner)
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 font-medium">
            Rekaman permanen (tidak dapat dihapus) atas pembatalan, refund, diskon manual, cetak ulang struk, pindah rak, status layanan, ganti penyetrika, dan perubahan otoritas.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void refetch()}
          disabled={isRefetching}
          className="h-11 px-4 font-bold rounded-xl"
        >
          <RefreshCw className={`h-4 w-4 mr-2 ${isRefetching ? 'animate-spin' : ''}`} />
          Segarkan
        </Button>
      </div>

      {/* Filters */}
      <Card className="border-slate-200 shadow-sm rounded-2xl">
        <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-600 flex items-center gap-1">
              <Building2 className="h-3.5 w-3.5" /> Cabang
            </Label>
            <Select value={branchFilter} onValueChange={setBranchFilter}>
              <SelectTrigger className="h-10 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Cabang</SelectItem>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name.replace('Laundry Pro 88 - ', '')} ({b.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-600 flex items-center gap-1">
              <ShieldAlert className="h-3.5 w-3.5" /> Jenis Aksi
            </Label>
            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger className="h-10 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Jenis Aksi</SelectItem>
                {Object.entries(AUDIT_ACTION_LABELS).map(([key, meta]) => (
                  <SelectItem key={key} value={key}>
                    {meta.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-600 flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" /> Dari Tanggal
            </Label>
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-10 bg-white"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-600 flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" /> Sampai Tanggal
            </Label>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-10 bg-white"
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-bold text-slate-600 flex items-center gap-1">
              <Search className="h-3.5 w-3.5" /> Cari Pelaku / Order
            </Label>
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Nama, kode order..."
              className="h-10 bg-white"
            />
          </div>
        </CardContent>
      </Card>

      {/* Log List */}
      <Card className="border-slate-200 shadow-sm rounded-2xl">
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-base font-black text-slate-900">
            Riwayat Log ({filteredLogs.length} entri)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-2">
          {isLoading ? (
            <div className="py-12 text-center text-sm text-slate-500">Memuat log aktivitas...</div>
          ) : filteredLogs.length === 0 ? (
            <div className="rounded-xl border border-dashed py-12 text-center text-sm text-slate-500">
              Belum ada aktivitas sensitif pada filter cabang &amp; tanggal ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredLogs.map((log) => {
                const actionMeta = AUDIT_ACTION_LABELS[log.action] || {
                  label: log.action,
                  colorClass: 'bg-slate-100 text-slate-800 border-slate-300',
                };
                const branchLabel = log.store_id
                  ? getBranchShortNameById(log.store_id)
                  : 'Lintas Cabang';
                return (
                  <div
                    key={log.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className={`border text-[11px] font-bold ${actionMeta.colorClass}`}>
                          {actionMeta.label}
                        </Badge>
                        <Badge variant="outline" className="text-[11px] font-bold text-slate-700">
                          {branchLabel}
                        </Badge>
                        <span className="text-xs font-extrabold text-slate-900">
                          {log.actor_name}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 break-words">
                        {formatAuditDetails(log.details)}
                      </p>
                    </div>
                    <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap shrink-0">
                      {formatDateTimeWIB(log.created_at)} WIB
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default AuditLogsPage;
