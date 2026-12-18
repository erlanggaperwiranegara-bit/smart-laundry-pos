import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  ListChecks,
  MapPin,
  Phone,
  Settings,
  Sliders,
  UserCog,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CreateStoreDialog } from './CreateStoreDialog';
import { StoreSettingsCard } from './StoreSettingsCard';
import { WhatsAppSenderCard } from './WhatsAppSenderCard';
import { StoreReceiptBrandingCard } from './StoreReceiptBrandingCard';
import { OrderFormSettingsCard } from './OrderFormSettingsCard';
import { useStore } from '@/contexts/StoreContext';
import { StoreWithOwnershipInfo } from '@/types/multi-tenant';
import { getBranchCodeByStore } from '@/types/laundryPro88';

export const StoreManagement: React.FC = () => {
  const { userStores, currentStore, isOwner, switchStore, refreshStores } = useStore();
  const navigate = useNavigate();
  const [selectedStoreId, setSelectedStoreId] = useState<string>(currentStore?.store_id || '');
  const switchingRef = useRef(false);

  useEffect(() => {
    if (!selectedStoreId && currentStore?.store_id) {
      setSelectedStoreId(currentStore.store_id);
    } else if (!selectedStoreId && userStores.length > 0) {
      setSelectedStoreId(userStores[0].store_id);
    }
  }, [currentStore?.store_id, selectedStoreId, userStores]);

  // Always resolve fresh store object from userStores so saves update immediately
  const selectedStore: StoreWithOwnershipInfo | null =
    userStores.find((s) => s.store_id === selectedStoreId) ||
    currentStore ||
    userStores[0] ||
    null;

  const handleStoreSelect = (store: StoreWithOwnershipInfo) => {
    setSelectedStoreId(store.store_id);
    if (switchingRef.current) return;
    if (store.store_id !== currentStore?.store_id) {
      switchingRef.current = true;
      switchStore(store.store_id);
      setTimeout(() => {
        switchingRef.current = false;
      }, 450);
    }
  };

  if (!isOwner) {
    return (
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-blue-600" />
              Cabang Penempatan Anda
            </CardTitle>
          </CardHeader>
          <CardContent>
            {currentStore ? (
              <div className="space-y-2">
                <h3 className="text-lg font-bold">{currentStore.store_name}</h3>
                {currentStore.store_address && (
                  <p className="text-sm text-slate-600 flex items-center gap-1.5">
                    <MapPin className="h-4 w-4" />
                    {currentStore.store_address}
                  </p>
                )}
                {currentStore.store_phone && (
                  <p className="text-sm text-slate-600 flex items-center gap-1.5">
                    <Phone className="h-4 w-4" />
                    WA: {currentStore.store_phone}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">Tidak ada cabang yang ditugaskan.</p>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Cabang & Pengaturan Toko</h1>
          <p className="text-sm text-slate-600">
            Pilih cabang untuk mengatur logo laundry, alamat, nomor WA, dan syarat & ketentuan nota.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate('/employees')}
            className="h-11 font-bold"
          >
            <UserCog className="h-4 w-4 mr-1.5" />
            Kelola Karyawan & Akses
          </Button>
          <CreateStoreDialog onStoreCreated={() => void refreshStores()} />
        </div>
      </div>

      {/* 4 Branch Selector Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {userStores.map((store) => {
          const code = getBranchCodeByStore(store.store_id, store.store_name);
          const isSelected = selectedStore?.store_id === store.store_id;
          return (
            <button
              key={store.store_id}
              type="button"
              onClick={() => handleStoreSelect(store)}
              className={`rounded-2xl border-2 p-4 text-left transition-all ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/70 shadow-md ring-2 ring-blue-200'
                  : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <Badge
                  className={
                    isSelected
                      ? 'bg-blue-600 text-white font-mono font-bold'
                      : 'bg-slate-100 text-slate-700 font-mono font-bold'
                  }
                >
                  {code}
                </Badge>
                <Badge variant={store.is_active ? 'default' : 'secondary'} className="text-[11px]">
                  {store.is_active ? 'Aktif' : 'Nonaktif'}
                </Badge>
              </div>
              <p className="font-extrabold text-slate-900 text-sm line-clamp-1">
                {store.store_name}
              </p>
              <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                {store.store_address || 'Alamat belum diatur'}
              </p>
              <p className="text-xs text-slate-600 font-medium mt-1">
                WA: {store.store_phone || '-'}
              </p>
            </button>
          );
        })}
      </div>

      {/* Selected Branch Settings Tabs */}
      {selectedStore && (
        <Tabs defaultValue="branding" className="space-y-4">
          <TabsList className="h-auto p-1 bg-white border rounded-xl flex flex-wrap gap-1 w-fit">
            <TabsTrigger value="branding" className="h-10 px-4 font-bold rounded-lg gap-2">
              <Settings className="h-4 w-4" />
              Pengaturan Toko & Cetak Nota
            </TabsTrigger>
            <TabsTrigger value="order-form" className="h-10 px-4 font-bold rounded-lg gap-2">
              <ListChecks className="h-4 w-4 text-blue-600" />
              Pengaturan Form Order
            </TabsTrigger>
            <TabsTrigger value="features" className="h-10 px-4 font-bold rounded-lg gap-2">
              <Sliders className="h-4 w-4" />
              Fitur Cabang & WhatsApp
            </TabsTrigger>
          </TabsList>

          <TabsContent value="branding">
            <StoreReceiptBrandingCard store={selectedStore} />
          </TabsContent>

          <TabsContent value="order-form">
            <OrderFormSettingsCard store={selectedStore} />
          </TabsContent>

          <TabsContent value="features">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <StoreSettingsCard />
              <WhatsAppSenderCard />
            </div>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
};
