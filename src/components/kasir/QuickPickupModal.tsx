import React, { useMemo, useState } from 'react';
import { MapPin, PackageCheck, Search, Shirt } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  STATUS_META,
  formatPaymentStatusLabel,
  formatRp,
  getLast4Phone,
  getOrderDisplayCode,
  getOrderFinalPcs,
  getRemainingBalance,
  type LaundryOrder88,
} from '@/types/laundryPro88';

interface QuickPickupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orders: LaundryOrder88[];
  onSelectForHandover: (order: LaundryOrder88) => void;
}

export const QuickPickupModal: React.FC<QuickPickupModalProps> = ({
  open,
  onOpenChange,
  orders,
  onSelectForHandover,
}) => {
  const [query, setQuery] = useState('');

  const matches = useMemo(() => {
    const active = orders.filter(
      (o) => !['completed', 'cancelled'].includes(o.execution_status)
    );
    const q = query.trim().toLowerCase();
    const filtered = !q
      ? active.filter((o) => ['ready_for_pickup', 'out_for_delivery'].includes(o.execution_status))
      : active.filter((o) => {
          const code = getOrderDisplayCode(o).toLowerCase();
          const name = (o.customer_name || '').toLowerCase();
          const phone = (o.customer_phone || '').toLowerCase();
          const last4 = getLast4Phone(o.customer_phone);
          return code.includes(q) || name.includes(q) || phone.includes(q) || last4.includes(q);
        });

    return filtered;
  }, [orders, query]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="text-xl flex items-center gap-2">
            <PackageCheck className="h-6 w-6 text-emerald-600" />
            Pengambilan Laundry — Cari Cepat Anti-Tertukar
          </DialogTitle>
          <DialogDescription>
            Cari berdasarkan <b>Kode Order</b> (PKY-045), <b>Nama Pelanggan</b>, atau{' '}
            <b>4 digit terakhir No. HP</b> (misal: 4821).
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ketik PKY-045, Ibu Sari, atau 4821..."
            className="h-14 pl-11 text-lg font-semibold"
            autoFocus
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 mt-2">
          {matches.length === 0 ? (
            <div className="rounded-xl border border-dashed py-10 text-center text-sm text-slate-500">
              Tidak ditemukan order yang cocok. Coba ketik 4 digit akhir No. HP pelanggan.
            </div>
          ) : (
            matches.map((order) => {
              const code = getOrderDisplayCode(order);
              const last4 = getLast4Phone(order.customer_phone);
              const pcs = getOrderFinalPcs(order);
              const remaining = getRemainingBalance(order);
              const meta = STATUS_META[order.execution_status] || {
                label: order.execution_status,
                colorClass: 'bg-slate-100 text-slate-800',
              };
              const ready = ['ready_for_pickup', 'out_for_delivery'].includes(
                order.execution_status
              );

              return (
                <div
                  key={order.id}
                  className="rounded-xl border-2 border-slate-200 bg-white p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-lg font-black text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                        {code}
                      </span>
                      <span className="text-base font-extrabold text-slate-900">
                        {order.customer_name} • {last4}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="outline" className={`font-bold ${meta.colorClass}`}>
                        {meta.label}
                      </Badge>
                      <Badge variant="secondary" className="gap-1 font-bold">
                        <Shirt className="h-3.5 w-3.5" />
                        {pcs != null ? `${pcs} pcs` : 'Belum dihitung'}
                      </Badge>
                      <Badge className="bg-emerald-700 text-white gap-1 font-bold">
                        <MapPin className="h-3.5 w-3.5" />
                        {order.rack_location || 'Belum di Rak'}
                      </Badge>
                      <Badge variant={remaining > 0 ? 'destructive' : 'default'}>
                        {remaining > 0
                          ? `Sisa Tagihan ${formatRp(remaining)}`
                          : formatPaymentStatusLabel(order.payment_status)}
                      </Badge>
                    </div>
                  </div>

                  <Button
                    type="button"
                    disabled={!ready}
                    onClick={() => {
                      onOpenChange(false);
                      onSelectForHandover(order);
                    }}
                    className="h-12 px-4 font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex-shrink-0"
                  >
                    <PackageCheck className="h-5 w-5 mr-1.5" />
                    {ready ? 'Serahkan ke Pelanggan' : 'Belum di Rak'}
                  </Button>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
