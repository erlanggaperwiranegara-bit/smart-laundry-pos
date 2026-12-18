import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { authService, type StoreArchiveStats88 } from '@/services/authService';
import { useStore } from '@/contexts/StoreContext';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatDateTimeID } from '@/types/laundryPro88';
import type { StoreWithOwnershipInfo } from '@/types/multi-tenant';

interface StoreArchiveDeleteCardProps {
  store: StoreWithOwnershipInfo;
  onStoreChanged: () => void;
}

export const StoreArchiveDeleteCard: React.FC<StoreArchiveDeleteCardProps> = ({
  store,
  onStoreChanged,
}) => {
  const { refreshStores } = useStore();
  const queryClient = useQueryClient();

  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [ackActiveOrders, setAckActiveOrders] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [busy, setBusy] = useState(false);

  const {
    data: stats,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['store-archive-stats', store.store_id],
    enabled: !!store.store_id,
    queryFn: async (): Promise<StoreArchiveStats88> => {
      return authService.getStoreArchiveStats(store.store_id);
    },
  });

  const isArchived = stats ? !stats.is_active : store.is_active === false;
  const activeOrdersCount = stats?.active_orders_count ?? 0;
  const activeUsersCount = stats?.active_users_count ?? 0;
  const canArchive = stats ? stats.can_archive : false;
  const canHardDelete = stats ? stats.can_hard_delete : false;

  const historyReasons: string[] = [];
  if (stats) {
    if (stats.orders_count > 0) historyReasons.push(`${stats.orders_count} pesanan`);
    if (stats.payment_events_count > 0) historyReasons.push(`${stats.payment_events_count} pembayaran`);
    if (stats.refunds_count > 0) historyReasons.push(`${stats.refunds_count} refund`);
    if (stats.shifts_count > 0) historyReasons.push(`${stats.shifts_count} tutup shift`);
    if (stats.expenses_count > 0) historyReasons.push(`${stats.expenses_count} pengeluaran`);
    if (stats.services_count > 0) historyReasons.push(`${stats.services_count} layanan`);
    if (stats.users_count > 0) historyReasons.push(`${stats.users_count} karyawan`);
    if ((stats.manager_assignments_count || 0) > 0) {
      historyReasons.push(`${stats.manager_assignments_count} penugasan manager`);
    }
    if (stats.customers_count > 0) historyReasons.push(`${stats.customers_count} pelanggan`);
    if (stats.ironing_logs_count > 0) historyReasons.push(`${stats.ironing_logs_count} log setrika`);
    if (stats.warehouse_tx_count > 0) historyReasons.push(`${stats.warehouse_tx_count} transaksi gudang`);
    if (stats.points_count > 0) historyReasons.push(`${stats.points_count} data poin`);
  }

  const syncAllAfterChange = async () => {
    await refreshStores();
    queryClient.invalidateQueries({ queryKey: ['store-archive-stats'] });
    queryClient.invalidateQueries({ queryKey: ['financial-report'] });
    onStoreChanged();
  };

  const handleArchive = async () => {
    if (activeOrdersCount > 0 && !ackActiveOrders) {
      toast.error('Centang konfirmasi pesanan aktif terlebih dahulu.');
      return;
    }
    setBusy(true);
    try {
      await authService.archiveStore(store.store_id);
      toast.success(
        `Cabang "${store.store_name}" berhasil dinonaktifkan (diarsipkan). Riwayat laporan tetap aman.`
      );
      setArchiveModalOpen(false);
      setAckActiveOrders(false);
      await syncAllAfterChange();
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menonaktifkan cabang');
    } finally {
      setBusy(false);
    }
  };

  const handleReactivate = async () => {
    setBusy(true);
    try {
      await authService.reactivateStore(store.store_id);
      toast.success(`Cabang "${store.store_name}" berhasil diaktifkan kembali!`);
      await syncAllAfterChange();
      void refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengaktifkan kembali cabang');
    } finally {
      setBusy(false);
    }
  };

  const handleHardDelete = async () => {
    if (confirmName.trim() !== store.store_name.trim()) {
      toast.error('Nama cabang yang diketik tidak persis sama.');
      return;
    }
    setBusy(true);
    try {
      await authService.hardDeleteStoreSafe(store.store_id, confirmName.trim());
      toast.success(`Cabang "${store.store_name}" berhasil dihapus secara permanen.`);
      setDeleteModalOpen(false);
      setConfirmName('');
      await syncAllAfterChange();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus cabang secara permanen');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="border-slate-200 rounded-2xl">
      <CardHeader className="pb-3 border-b bg-slate-50/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base sm:text-lg font-black flex items-center gap-2">
              <Archive className="h-5 w-5 text-slate-700" />
              Status Operasional, Arsip & Hapus Cabang (Khusus Owner)
            </CardTitle>
            <CardDescription>
              Kelola status aktif cabang <b>{store.store_name}</b> dengan pengaman data riwayat otomatis.
            </CardDescription>
          </div>
          <Badge
            className={
              isArchived
                ? 'bg-amber-100 text-amber-900 border border-amber-300 font-bold'
                : 'bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold'
            }
          >
            {isArchived ? 'Diarsipkan (Nonaktif)' : 'Aktif Operasional'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="p-4 sm:p-5 space-y-5">
        {/* Live DB dependency summary */}
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500 py-4">
            <Loader2 className="h-4 w-4 animate-spin" />
            Memeriksa data terkait cabang di database...
          </div>
        ) : stats ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {[
              { label: 'Total Pesanan', value: stats.orders_count, sub: `${stats.active_orders_count} aktif` },
              { label: 'Bayar / Refund', value: stats.payment_events_count + stats.refunds_count, sub: `${stats.refunds_count} refund` },
              { label: 'Shift / Pengeluaran', value: stats.shifts_count + stats.expenses_count, sub: `${stats.expenses_count} pengeluaran` },
              { label: 'Karyawan / Pelanggan', value: stats.users_count + stats.customers_count, sub: `${stats.active_users_count} staf • ${stats.customers_count} pel.` },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border bg-slate-50/80 p-3">
                <p className="text-[11px] font-bold uppercase text-slate-500">{item.label}</p>
                <p className="text-xl font-black text-slate-900 mt-0.5">{item.value}</p>
                <p className="text-[11px] text-slate-600">{item.sub}</p>
              </div>
            ))}
          </div>
        ) : null}

        {/* Action 1: Archive or Reactivate */}
        <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/50 p-4 space-y-3">
          {isArchived ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-amber-950 flex items-center gap-1.5">
                  <Archive className="h-4 w-4 text-amber-700" />
                  Cabang Ini Sedang Diarsipkan (Nonaktif)
                </p>
                <p className="text-xs text-amber-900/90">
                  {stats?.archived_at
                    ? `Diarsipkan pada ${formatDateTimeID(stats.archived_at)}. `
                    : ''}
                  Cabang tersembunyi dari operasional harian & login staf, tetapi seluruh data riwayat tetap aman dan dapat dilihat di Laporan Owner.
                </p>
              </div>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleReactivate()}
                className="h-11 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl shrink-0"
              >
                <ArchiveRestore className="h-4 w-4 mr-2" />
                {busy ? 'Memproses...' : 'Aktifkan Kembali'}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-amber-950 flex items-center gap-1.5">
                  <Archive className="h-4 w-4 text-amber-700" />
                  Nonaktifkan / Arsipkan Cabang
                </p>
                <p className="text-xs text-amber-900/90">
                  Menyembunyikan cabang dari layar login & operasional harian tanpa menghapus data transaksi, pelanggan, maupun laporan riwayat Owner. Dapat diaktifkan kembali kapan saja.
                </p>
                {stats && !canArchive && (
                  <p className="text-xs font-bold text-rose-700">
                    Tidak dapat dinonaktifkan karena ini adalah satu-satunya cabang yang masih aktif.
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={isLoading || !canArchive || busy}
                onClick={() => {
                  setAckActiveOrders(false);
                  setArchiveModalOpen(true);
                }}
                className="h-11 px-4 border-amber-400 text-amber-950 bg-white hover:bg-amber-100 font-extrabold rounded-xl shrink-0"
              >
                <Archive className="h-4 w-4 mr-2" />
                Nonaktifkan / Arsipkan Cabang
              </Button>
            </div>
          )}
        </div>

        {/* Action 2: Safe Permanent Delete */}
        <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/40 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-extrabold text-rose-950 flex items-center gap-1.5">
                <Trash2 className="h-4 w-4 text-rose-700" />
                Hapus Permanen Cabang
              </p>
              {!isLoading && !canHardDelete ? (
                <div className="space-y-1">
                  <p className="text-xs font-extrabold text-rose-800 flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    Gunakan Nonaktifkan Cabang karena cabang memiliki data riwayat
                  </p>
                  {historyReasons.length > 0 && (
                    <p className="text-[11px] text-rose-900/80">
                      Data terdeteksi: {historyReasons.join(', ')}.
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-rose-900/90">
                  Cabang ini benar-benar kosong (0 pesanan, 0 pembayaran/refund, 0 shift, 0 pengeluaran, 0 layanan, 0 karyawan, 0 pelanggan) sehingga aman dihapus permanen.
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="destructive"
              disabled={isLoading || !canHardDelete || busy}
              onClick={() => {
                setConfirmName('');
                setDeleteModalOpen(true);
              }}
              className="h-11 px-4 font-extrabold rounded-xl shrink-0"
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Hapus Permanen
            </Button>
          </div>
        </div>
      </CardContent>

      {/* Modal Konfirmasi Arsip / Nonaktifkan Cabang */}
      <Dialog open={archiveModalOpen} onOpenChange={setArchiveModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-900">
              <AlertTriangle className="h-5 w-5 text-amber-600" />
              Konfirmasi Nonaktifkan Cabang
            </DialogTitle>
            <DialogDescription>
              Cabang <b>{store.store_name}</b> akan diarsipkan dan disembunyikan dari operasional harian.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs space-y-1.5 text-amber-950">
              <p className="font-extrabold">Dampak Penonaktifan Cabang:</p>
              <ul className="list-disc pl-4 space-y-1">
                <li>
                  Karyawan aktif di cabang ini: <b>{activeUsersCount} orang</b> (akan melihat pemberitahuan cabang dinonaktifkan dan tidak bisa transaksi baru).
                </li>
                <li>
                  Pesanan aktif yang sedang berjalan: <b>{activeOrdersCount} pesanan</b>.
                </li>
                <li>
                  Semua riwayat omzet, pengeluaran, dan laporan tetap tersimpan aman di <b>Arsip / Laporan Owner</b> dan cabang bisa diaktifkan kembali kapan saja.
                </li>
              </ul>
            </div>

            {activeOrdersCount > 0 && (
              <label className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-3 cursor-pointer">
                <Checkbox
                  checked={ackActiveOrders}
                  onCheckedChange={(v) => setAckActiveOrders(Boolean(v))}
                  className="mt-0.5"
                />
                <span className="text-xs font-bold text-rose-900">
                  Saya paham masih ada {activeOrdersCount} pesanan aktif berjalan di cabang ini dan tetap ingin mengarsipkannya.
                </span>
              </label>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={() => setArchiveModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="button"
              disabled={busy || (activeOrdersCount > 0 && !ackActiveOrders)}
              onClick={() => void handleArchive()}
              className="h-11 bg-amber-600 hover:bg-amber-700 text-white font-extrabold"
            >
              <Archive className="h-4 w-4 mr-1.5" />
              {busy ? 'Mengarsipkan...' : 'Ya, Nonaktifkan Cabang'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Konfirmasi Hapus Permanen (Ketik Ulang Nama Cabang Persis) */}
      <Dialog open={deleteModalOpen} onOpenChange={setDeleteModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-800">
              <Trash2 className="h-5 w-5 text-rose-600" />
              Konfirmasi Hapus Permanen Cabang
            </DialogTitle>
            <DialogDescription>
              Tindakan ini tidak dapat dibatalkan. Cabang <b>{store.store_name}</b> telah diverifikasi memiliki 0 data terkait.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950 flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>Terverifikasi: 0 pesanan, 0 pembayaran/refund, 0 shift, 0 pengeluaran, 0 layanan, 0 karyawan, 0 pelanggan.</span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirm-delete-store-name" className="text-xs font-bold text-slate-800">
                Ketik ulang nama cabang persis seperti ini untuk melanjutkan:{' '}
                <code className="bg-slate-100 px-1.5 py-0.5 rounded font-black text-rose-700">
                  {store.store_name}
                </code>
              </Label>
              <Input
                id="confirm-delete-store-name"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={store.store_name}
                className="h-11 font-semibold"
                autoFocus
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={() => setDeleteModalOpen(false)}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || confirmName.trim() !== store.store_name.trim()}
              onClick={() => void handleHardDelete()}
              className="h-11 font-extrabold"
            >
              <Trash2 className="h-4 w-4 mr-1.5" />
              {busy ? 'Menghapus...' : 'Hapus Permanen Sekarang'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
};
