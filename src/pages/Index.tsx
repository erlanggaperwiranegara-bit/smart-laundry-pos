import { LaundryPro88POS } from '@/components/pos/LaundryPro88POS';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { History } from 'lucide-react';

const Index = () => {
  usePageTitle('Kasir & Order Baru - Laundry Pro 88');
  const navigate = useNavigate();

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
