import React from 'react';
import {
  AlertCircle,
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  Globe,
  Loader2,
  Printer,
  Smartphone,
  Unplug,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useThermalPrinter } from '@/contexts/ThermalPrinterContext';
import { useStore } from '@/contexts/StoreContext';
import type { ThermalPaperWidth, ThermalPrintMethod } from '@/utils/thermalEscPos';

interface PrinterSettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const PrinterSettingsModal: React.FC<PrinterSettingsModalProps> = ({
  open,
  onOpenChange,
}) => {
  const { currentStore } = useStore();
  const {
    settings,
    setPaperWidth,
    setPrintMethod,
    connectionStatus,
    connectedDeviceName,
    isConnecting,
    isPrinting,
    isWebBluetoothSupported,
    lastError,
    connect,
    disconnect,
    testPrint,
  } = useThermalPrinter();

  const storeName = currentStore?.store_name || 'Laundry Pro 88';
  const isBleConnected = connectionStatus === 'connected';

  const handlePaperSelect = (width: ThermalPaperWidth) => {
    setPaperWidth(width);
  };

  const handleMethodSelect = (method: ThermalPrintMethod) => {
    setPrintMethod(method);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg sm:text-xl font-black text-slate-900">
            <Printer className="h-5 w-5 text-blue-600" />
            Pengaturan Printer Thermal
          </DialogTitle>
          <DialogDescription>
            Preferensi printer tersimpan khusus di perangkat ini (<b>{storeName}</b>) dan tidak
            mengubah pengaturan cabang atau perangkat kasir lain.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-1">
          {/* 1. Ukuran Kertas */}
          <div className="space-y-2">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              1. Ukuran Kertas Thermal
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  { width: 58 as ThermalPaperWidth, title: '58 mm', subtitle: '32 karakter/baris (Default)' },
                  { width: 80 as ThermalPaperWidth, title: '80 mm', subtitle: '48 karakter/baris (Lebar)' },
                ]
              ).map((opt) => {
                const active = settings.paperWidth === opt.width;
                return (
                  <button
                    key={opt.width}
                    type="button"
                    onClick={() => handlePaperSelect(opt.width)}
                    className={`min-h-[64px] rounded-2xl border-2 p-3 text-left transition-all ${
                      active
                        ? 'border-blue-600 bg-blue-50 text-blue-950 shadow-sm ring-2 ring-blue-200'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-black">{opt.title}</span>
                      {active && <CheckCircle2 className="h-4 w-4 text-blue-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">{opt.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Metode Cetak */}
          <div className="space-y-2.5">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              2. Metode Cetak
            </p>

            {/* Option A: RawBT */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => handleMethodSelect('rawbt')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleMethodSelect('rawbt');
              }}
              className={`rounded-2xl border-2 p-3.5 cursor-pointer transition-all space-y-1.5 ${
                settings.printMethod === 'rawbt'
                  ? 'border-emerald-600 bg-emerald-50/70 ring-2 ring-emerald-200'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-5 w-5 text-emerald-700 shrink-0" />
                  <span className="text-sm font-extrabold text-slate-900">
                    RawBT (Android / Bluetooth Classic)
                  </span>
                </div>
                <Badge className="bg-emerald-600 text-white text-[10px] font-bold">
                  Rekomendasi Android
                </Badge>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Mengirim perintah ESC/POS Base64 langsung ke aplikasi <b>RawBT</b> (<code>rawbt:base64,...</code>) agar cetak ke semua printer thermal Bluetooth Classic di tablet Android langsung keluar tanpa popup browser.
              </p>
            </div>

            {/* Option B: Web Bluetooth (BLE) */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => handleMethodSelect('web_bluetooth')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleMethodSelect('web_bluetooth');
              }}
              className={`rounded-2xl border-2 p-3.5 cursor-pointer transition-all space-y-2.5 ${
                settings.printMethod === 'web_bluetooth'
                  ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-200'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {isBleConnected ? (
                    <BluetoothConnected className="h-5 w-5 text-blue-700 shrink-0" />
                  ) : (
                    <Bluetooth className="h-5 w-5 text-blue-600 shrink-0" />
                  )}
                  <span className="text-sm font-extrabold text-slate-900">
                    Web Bluetooth (Printer BLE)
                  </span>
                </div>
                <Badge
                  className={
                    isBleConnected
                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold'
                      : 'bg-slate-100 text-slate-700 border border-slate-300 text-[11px] font-bold'
                  }
                >
                  {isBleConnected
                    ? `Terhubung: ${connectedDeviceName || 'Printer BLE'}`
                    : 'Belum Terhubung'}
                </Badge>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Koneksi langsung dari Chrome ke printer thermal yang mendukung <b>Bluetooth Low Energy (BLE)</b>.
              </p>

              <div
                className="flex flex-wrap items-center gap-2 pt-1"
                onClick={(e) => e.stopPropagation()}
              >
                {isBleConnected ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void disconnect()}
                    className="h-10 font-bold border-rose-300 text-rose-700 hover:bg-rose-50"
                  >
                    <Unplug className="h-4 w-4 mr-1.5" />
                    Putuskan Printer
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isConnecting}
                    onClick={() => {
                      handleMethodSelect('web_bluetooth');
                      void connect();
                    }}
                    className="h-10 font-bold bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    {isConnecting ? (
                      <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                    ) : (
                      <Bluetooth className="h-4 w-4 mr-1.5" />
                    )}
                    {isConnecting ? 'Menghubungkan...' : 'Hubungkan Printer Bluetooth'}
                  </Button>
                )}

                {!isWebBluetoothSupported && (
                  <span className="text-[11px] text-amber-800 font-semibold">
                    Browser ini tidak mendukung Web Bluetooth — gunakan RawBT atau Cetak Browser.
                  </span>
                )}
              </div>

              {lastError && settings.printMethod === 'web_bluetooth' && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{lastError}</span>
                </div>
              )}
            </div>

            {/* Option C: Standard Browser Print */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => handleMethodSelect('browser')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') handleMethodSelect('browser');
              }}
              className={`rounded-2xl border-2 p-3.5 cursor-pointer transition-all space-y-1.5 ${
                settings.printMethod === 'browser'
                  ? 'border-slate-900 bg-slate-100/80 ring-2 ring-slate-300'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe className="h-5 w-5 text-slate-700 shrink-0" />
                  <span className="text-sm font-extrabold text-slate-900">
                    Cetak Browser Standar ({settings.paperWidth}mm)
                  </span>
                </div>
                {settings.printMethod === 'browser' && (
                  <CheckCircle2 className="h-4 w-4 text-slate-900 shrink-0" />
                )}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Membuka dialog cetak browser (<code>window.print()</code>) dengan layout khusus{' '}
                <b>@media print {settings.paperWidth}mm</b>. Cocok untuk printer USB laptop/PC,
                printer Wi-Fi, atau layanan cetak bawaan Android.
              </p>
            </div>
          </div>

          {/* 3. Test Print */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-extrabold text-slate-900">Uji Coba Printer (Test Print)</p>
              <p className="text-xs text-slate-600">
                Mencetak struk percobaan berisi nama cabang aktif, ukuran {settings.paperWidth}mm, dan jam cetak.
              </p>
            </div>
            <Button
              type="button"
              disabled={isPrinting}
              onClick={() => void testPrint(storeName)}
              className="h-11 px-5 bg-slate-900 hover:bg-slate-800 text-white font-extrabold rounded-xl shrink-0"
            >
              {isPrinting ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Printer className="h-4 w-4 mr-2" />
              )}
              {isPrinting ? 'Mencetak...' : 'Test Print'}
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-11 px-5 font-bold"
          >
            Selesai & Tutup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
