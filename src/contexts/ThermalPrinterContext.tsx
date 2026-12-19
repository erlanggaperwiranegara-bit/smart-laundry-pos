import React, { createContext, useContext, useState, useCallback, useRef, ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import { toast } from 'sonner';
import {
  connectThermalPrinter,
  disconnectThermalPrinter,
  ThermalPrinterConnection,
} from '@/lib/printUtils';
import { openPrintHtmlWindow } from '@/types/laundryPro88';
import {
  PRINT_METHOD_LABELS,
  buildTestPrintEscPosBytes,
  buildTestPrintHtml,
  loadPrinterSettings,
  savePrinterSettings,
  sendEscPosToRawBt,
  type ThermalPaperWidth,
  type ThermalPrintMethod,
  type ThermalPrinterSettings,
} from '@/utils/thermalEscPos';

const WEB_BLUETOOTH_OPTIONAL_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000fee0-0000-1000-8000-00805f9b34fb',
  '0000fee1-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];

interface WebBleConnection {
  device: any;
  characteristic: any;
  useWithoutResponse: boolean;
  deviceName: string;
}

interface ThermalPrinterContextType {
  printerConnection: ThermalPrinterConnection | null;
  connectionStatus: 'disconnected' | 'connected' | 'error';
  connectedDeviceName: string | null;
  isConnecting: boolean;
  isPrinting: boolean;
  isWebBluetoothSupported: boolean;
  lastError: string | null;
  settings: ThermalPrinterSettings;
  setPaperWidth: (width: ThermalPaperWidth) => void;
  setPrintMethod: (method: ThermalPrintMethod) => void;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  clearError: () => void;
  printEscPos: (
    escPosBytes: Uint8Array,
    fallbackHtml: string,
    jobLabel?: string
  ) => Promise<boolean>;
  testPrint: (storeName: string) => Promise<boolean>;
}

const ThermalPrinterContext = createContext<ThermalPrinterContextType | undefined>(undefined);

interface ThermalPrinterProviderProps {
  children: ReactNode;
}

export const ThermalPrinterProvider: React.FC<ThermalPrinterProviderProps> = ({ children }) => {
  const [settings, setSettings] = useState<ThermalPrinterSettings>(() => loadPrinterSettings());
  const [printerConnection, setPrinterConnection] = useState<ThermalPrinterConnection | null>(null);
  const webBleRef = useRef<WebBleConnection | null>(null);
  const [connectedDeviceName, setConnectedDeviceName] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'disconnected' | 'connected' | 'error'>(
    'disconnected'
  );
  const [lastError, setLastError] = useState<string | null>(null);

  const isWebBluetoothSupported =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as any).bluetooth) &&
    typeof (navigator as any).bluetooth.requestDevice === 'function';

  const updateSettings = useCallback(
    (updater: (prev: ThermalPrinterSettings) => ThermalPrinterSettings) => {
      setSettings((prev) => {
        const next = updater(prev);
        savePrinterSettings(next);
        return next;
      });
    },
    []
  );

  const setPaperWidth = useCallback(
    (paperWidth: ThermalPaperWidth) => {
      updateSettings((prev) => ({ ...prev, paperWidth }));
    },
    [updateSettings]
  );

  const setPrintMethod = useCallback(
    (printMethod: ThermalPrintMethod) => {
      updateSettings((prev) => ({ ...prev, printMethod }));
    },
    [updateSettings]
  );

  const connect = useCallback(async () => {
    if (isConnecting) return;

    setIsConnecting(true);
    setLastError(null);

    try {
      // Native Capacitor Android/iOS BLE path
      if (Capacitor.isNativePlatform()) {
        const connection = await connectThermalPrinter((disconnectedDeviceId) => {
          setPrinterConnection((current) =>
            current?.deviceId === disconnectedDeviceId ? null : current
          );
          setConnectionStatus((current) => (current === 'connected' ? 'disconnected' : current));
          setConnectedDeviceName(null);
          toast.info('Koneksi printer Bluetooth terputus.');
        });
        setPrinterConnection(connection);
        setConnectedDeviceName(connection.deviceName || 'Printer Thermal BLE');
        setConnectionStatus('connected');
        updateSettings((prev) => ({
          ...prev,
          lastBluetoothDeviceName: connection.deviceName || 'Printer Thermal BLE',
        }));
        toast.success(`Terhubung ke ${connection.deviceName || 'Printer Thermal BLE'}!`);
        return;
      }

      // Standard Browser Web Bluetooth API (BLE)
      const bt = typeof navigator !== 'undefined' ? (navigator as any).bluetooth : null;
      if (!bt || typeof bt.requestDevice !== 'function') {
        throw new Error(
          'Browser ini belum mendukung Web Bluetooth (BLE). Untuk tablet Android dengan printer Bluetooth Classic, pilih metode RawBT.'
        );
      }

      const device = await bt.requestDevice({
        acceptAllDevices: true,
        optionalServices: WEB_BLUETOOTH_OPTIONAL_SERVICES,
      });

      if (!device || !device.gatt) {
        throw new Error('Perangkat Bluetooth yang dipilih tidak mendukung GATT (BLE).');
      }

      const server = await device.gatt.connect();
      const services = await server.getPrimaryServices();

      let writableChar: any = null;
      let useWithoutResponse = false;

      for (const service of services) {
        try {
          const chars = await service.getCharacteristics();
          for (const ch of chars) {
            if (ch.properties?.writeWithoutResponse) {
              writableChar = ch;
              useWithoutResponse = true;
              break;
            }
            if (ch.properties?.write && !writableChar) {
              writableChar = ch;
              useWithoutResponse = false;
            }
          }
          if (writableChar && useWithoutResponse) break;
        } catch {
          // Skip unreadable services
        }
      }

      if (!writableChar) {
        try {
          device.gatt.disconnect();
        } catch {
          // ignore
        }
        throw new Error(
          'Printer tidak menyediakan karakteristik tulis BLE. Jika printer Anda Bluetooth Classic (SPP), gunakan metode RawBT.'
        );
      }

      const name = device.name || 'Printer Thermal BLE';
      device.addEventListener('gattserverdisconnected', () => {
        if (webBleRef.current?.device?.id === device.id) {
          webBleRef.current = null;
          setConnectedDeviceName(null);
          setConnectionStatus('disconnected');
          toast.info(`Printer "${name}" terputus.`);
        }
      });

      webBleRef.current = {
        device,
        characteristic: writableChar,
        useWithoutResponse,
        deviceName: name,
      };
      setConnectedDeviceName(name);
      setConnectionStatus('connected');
      updateSettings((prev) => ({
        ...prev,
        lastBluetoothDeviceName: name,
      }));
      toast.success(`Printer Bluetooth "${name}" berhasil terhubung!`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal menghubungkan printer Bluetooth';
      // User cancelled picker — don't show harsh error state
      if (msg.toLowerCase().includes('cancelled') || msg.toLowerCase().includes('canceled')) {
        setLastError(null);
        return;
      }
      setLastError(msg);
      setConnectionStatus('error');
      toast.error(msg);
    } finally {
      setIsConnecting(false);
    }
  }, [isConnecting, updateSettings]);

  const disconnect = useCallback(async () => {
    try {
      if (webBleRef.current) {
        try {
          webBleRef.current.device?.gatt?.disconnect?.();
        } catch {
          // ignore
        }
        webBleRef.current = null;
      }
      if (printerConnection) {
        await disconnectThermalPrinter(printerConnection);
        setPrinterConnection(null);
      }
    } finally {
      setConnectedDeviceName(null);
      setConnectionStatus('disconnected');
      setLastError(null);
      toast.success('Koneksi printer Bluetooth diputuskan.');
    }
  }, [printerConnection]);

  const clearError = useCallback(() => {
    setLastError(null);
    if (connectionStatus === 'error') {
      setConnectionStatus('disconnected');
    }
  }, [connectionStatus]);

  const writeBytesToWebBle = useCallback(async (bytes: Uint8Array): Promise<void> => {
    const conn = webBleRef.current;
    if (!conn || !conn.device?.gatt?.connected || !conn.characteristic) {
      throw new Error(
        'Printer Bluetooth BLE belum terhubung. Buka Pengaturan Printer lalu klik Hubungkan Printer Bluetooth.'
      );
    }

    const chunkSize = 80;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
      if (conn.useWithoutResponse && typeof conn.characteristic.writeValueWithoutResponse === 'function') {
        await conn.characteristic.writeValueWithoutResponse(slice);
      } else if (typeof conn.characteristic.writeValueWithResponse === 'function') {
        await conn.characteristic.writeValueWithResponse(slice);
      } else {
        await conn.characteristic.writeValue(slice);
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }, []);

  const printEscPos = useCallback(
    async (
      escPosBytes: Uint8Array,
      fallbackHtml: string,
      jobLabel = 'Struk Thermal'
    ): Promise<boolean> => {
      setIsPrinting(true);
      try {
        if (settings.printMethod === 'rawbt') {
          sendEscPosToRawBt(escPosBytes);
          toast.success(
            `Mengirim ${jobLabel} (${settings.paperWidth}mm) ke RawBT... Pastikan aplikasi RawBT sudah terpasang di tablet Android.`
          );
          return true;
        }

        if (settings.printMethod === 'web_bluetooth') {
          if (Capacitor.isNativePlatform() && printerConnection) {
            const { BleClient } = await import('@capacitor-community/bluetooth-le');
            const chunkSize = 100;
            for (let offset = 0; offset < escPosBytes.length; offset += chunkSize) {
              const slice = escPosBytes.subarray(offset, Math.min(offset + chunkSize, escPosBytes.length));
              const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
              if (printerConnection.useWithoutResponse) {
                await BleClient.writeWithoutResponse(
                  printerConnection.deviceId,
                  printerConnection.serviceUuid,
                  printerConnection.characteristicUuid,
                  view
                );
              } else {
                await BleClient.write(
                  printerConnection.deviceId,
                  printerConnection.serviceUuid,
                  printerConnection.characteristicUuid,
                  view
                );
              }
              await new Promise((r) => setTimeout(r, 25));
            }
            toast.success(`${jobLabel} (${settings.paperWidth}mm) berhasil dicetak via Bluetooth BLE!`);
            return true;
          }

          await writeBytesToWebBle(escPosBytes);
          toast.success(`${jobLabel} (${settings.paperWidth}mm) berhasil dikirim ke printer Bluetooth!`);
          return true;
        }

        // Standard Browser Print (58mm / 80mm @media print)
        const ok = openPrintHtmlWindow(fallbackHtml);
        if (!ok) {
          toast.error('Popup cetak diblokir browser. Izinkan popup untuk mencetak struk.');
          return false;
        }
        toast.success(`Menyiapkan ${jobLabel} (${settings.paperWidth}mm) via Cetak Browser.`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal mencetak struk thermal';
        toast.error(msg);
        return false;
      } finally {
        setIsPrinting(false);
      }
    },
    [settings.printMethod, settings.paperWidth, printerConnection, writeBytesToWebBle]
  );

  const testPrint = useCallback(
    async (storeName: string): Promise<boolean> => {
      const escBytes = buildTestPrintEscPosBytes(
        storeName,
        settings.paperWidth,
        PRINT_METHOD_LABELS[settings.printMethod]
      );
      const html = buildTestPrintHtml(storeName, settings.paperWidth);
      return printEscPos(escBytes, html, 'Test Print');
    },
    [settings.paperWidth, settings.printMethod, printEscPos]
  );

  const contextValue: ThermalPrinterContextType = {
    printerConnection,
    connectionStatus,
    connectedDeviceName,
    isConnecting,
    isPrinting,
    isWebBluetoothSupported,
    lastError,
    settings,
    setPaperWidth,
    setPrintMethod,
    connect,
    disconnect,
    clearError,
    printEscPos,
    testPrint,
  };

  return (
    <ThermalPrinterContext.Provider value={contextValue}>
      {children}
    </ThermalPrinterContext.Provider>
  );
};

export const useThermalPrinter = (): ThermalPrinterContextType => {
  const context = useContext(ThermalPrinterContext);
  if (context === undefined) {
    throw new Error('useThermalPrinter must be used within a ThermalPrinterProvider');
  }
  return context;
};
