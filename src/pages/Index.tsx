import { LaundryPro88POS } from '@/components/pos/LaundryPro88POS';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { History, ShieldAlert } from 'lucide-react';

const Index = () => {
  usePageTitle('Kasir & Order Baru - Laundry Pro 88');
  const navigate = useNavigate();
  const { appRole, homePermissions } = useAuth();

  if (appRole !== 'owner' && !homePermissions.can_create_order) {
    return (
      <Card className="max-w-lg mx-auto mt-8 border-amber-300 bg-amber-50/70 rounded-2xl">
        <CardContent className="p-6 text-center space-y-3">
          <ShieldAlert className="h-10 w-10 text-amber-600 mx-auto" />
          <h2 className="text-lg font-black text-slate-900">Akses Input Pesanan Dinonaktifkan</h2>
          <p className="text-sm text-slate-600">
            Owner menonaktifkan otoritas <b>Tambah Pesanan Baru</b> untuk akun Anda. Silakan kembali ke Beranda.
          </p>
          <Button type="button" onClick={() => navigate('/home')} className="h-11 font-bold">
            Kembali ke Beranda
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold sm:text-2xl">
            Kasir — Input Pesanan Baru
          </h1>
          <p className="hidden text-muted-foreground text-sm sm:block">
            SOP Laundry Pro 88: Pelanggan → Layanan & Parfum → Diskon → Pembayaran → WA / Thermal / Stiker
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => navigate('/order-history')}
          className="flex-shrink-0 gap-2"
          size="sm"
        >
          <History className="h-4 w-4" />
          <span>Produksi & Daftar Order</span>
        </Button>
      </div>

      <LaundryPro88POS />
    </div>
  );
};

export default Index;
