import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Edit2, Trash2, DollarSign, Settings, AlertCircle, ChevronRight, Scale, Package, Upload, Building2, Search, FolderCog, Zap } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useIsMobile } from '@/hooks/use-mobile';
import { useServices, useCreateService, useUpdateService, useDeleteService, useSeedDefaultServices, ServiceFormData as ServiceFormType, ServiceData } from '@/hooks/useServices';
import { SectionLoading } from '@/components/ui/loading-spinner';
import { MobilePageHeader } from '@/components/layout/MobilePageHeader';
import { ImportServicesExcelModal } from '@/components/services/ImportServicesExcelModal';
import { ManageServiceCategoriesModal } from '@/components/services/ManageServiceCategoriesModal';
import { useCreateServiceCategory, useServiceCategories } from '@/hooks/useServiceCategories';
import { useAuth } from '@/contexts/AuthContext';
import {
  getBranchCodeByStore,
  isAdminOrManagerRole,
  isOwnerRole,
} from '@/types/laundryPro88';
import { toggleServiceAvailabilityRpc } from '@/services/auditLogService';
import { parsePackageWeightKgFromName } from '@/utils/ironingProductivity';
import { isServiceInstant } from '@/utils/instantOrder';
import {
  findCategoryByName,
  isDuplicateCategoryName,
  mapCategoryNameToLegacyEnum,
  normalizeCategoryKey,
  resolveDynamicServiceCategoryName,
} from '@/utils/serviceCategories';
import {
  SERVICE_COMMISSION_TYPE_OPTIONS,
  type ServiceCommissionType,
} from '@/types/productionUnits';
import { cn } from '@/lib/utils';

interface ServiceFormData {
  name: string;
  description: string;
  category: 'wash' | 'dry' | 'special' | 'ironing' | 'folding' | 'detergent' | 'perfume' | 'softener' | 'other_goods';
  category_name: string;
  item_type?: 'service' | 'product';
  skip_production: boolean;
  skip_washer: boolean;
  skip_iron: boolean;
  is_addon: boolean;
  kasir_does_ironing: boolean;
  commission_type: ServiceCommissionType;
  commission_value: number;
  generate_production_unit: boolean;
  unit_price: number;
  kilo_price: number;
  supports_unit: boolean;
  supports_kilo: boolean;
  duration_value: number;
  duration_unit: 'hours' | 'days';
}

const initialFormData: ServiceFormData = {
  name: '',
  description: '',
  category: 'wash',
  category_name: 'Kiloan',
  item_type: 'service',
  skip_production: false,
  skip_washer: false,
  skip_iron: false,
  is_addon: false,
  kasir_does_ironing: false,
  commission_type: 'NONE',
  commission_value: 0,
  generate_production_unit: true,
  unit_price: 0,
  kilo_price: 0,
  supports_unit: true,
  supports_kilo: false,
  duration_value: 1,
  duration_unit: 'days',
};

const ServiceManagement = () => {
  usePageTitle('Manajemen Layanan');

  const navigate = useNavigate();
  const { appRole, actionPermissions } = useAuth();
  const { currentStore, userStores, switchStore } = useStore();
  const queryClient = useQueryClient();
  const isOwnerOnly = isOwnerRole(appRole);
  const canEditMasterServices = isAdminOrManagerRole(appRole);
  const canToggleAvailability =
    canEditMasterServices || actionPermissions.can_manage_service_availability;
  const [togglingServiceId, setTogglingServiceId] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const FormDialog = isMobile ? Drawer : Dialog;
  const FormDialogContent = isMobile ? DrawerContent : DialogContent;
  const FormDialogHeader = isMobile ? DrawerHeader : DialogHeader;
  const FormDialogTitle = isMobile ? DrawerTitle : DialogTitle;
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [showImportExcel, setShowImportExcel] = useState(false);
  const [showManageCategories, setShowManageCategories] = useState(false);
  const [showQuickAddCat, setShowQuickAddCat] = useState(false);
  const [quickCatName, setQuickCatName] = useState('');
  const [quickCatIsProduct, setQuickCatIsProduct] = useState(false);
  const [quickCatSkipProduction, setQuickCatSkipProduction] = useState(false);
  const [editingService, setEditingService] = useState<any>(null);
  const [formData, setFormData] = useState<ServiceFormData>(initialFormData);
  const [activeCategoryTab, setActiveCategoryTab] = useState<string>('ALL');
  const [serviceSearch, setServiceSearch] = useState('');
  const { toast } = useToast();

  // Dynamic master categories (shared across 4 branches, ordered by sort_order)
  const { categories: allCategories, activeCategories } = useServiceCategories();
  const createCategoryMutation = useCreateServiceCategory();

  // Use hooks to fetch and manage services (include inactive so availability toggle can re-enable them)
  const { data: services = [], isLoading: loading, error } = useServices(undefined, {
    includeInactive: true,
  });

  const handleToggleServiceAvailability = async (service: ServiceData, nextActive: boolean) => {
    setTogglingServiceId(service.id);
    try {
      await toggleServiceAvailabilityRpc(service.id, nextActive);
      queryClient.invalidateQueries({ queryKey: ['services'] });
      toast({
        title: nextActive ? 'Layanan Diaktifkan' : 'Layanan Dinonaktifkan Sementara',
        description: `${service.name} ${nextActive ? 'kembali tampil di POS.' : 'disembunyikan sementara dari POS.'}`,
      });
    } catch (err) {
      toast({
        title: 'Gagal Mengubah Ketersediaan',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan',
        variant: 'destructive',
      });
    } finally {
      setTogglingServiceId(null);
    }
  };
  const createServiceMutation = useCreateService();
  const updateServiceMutation = useUpdateService();
  const deleteServiceMutation = useDeleteService();
  const seedDefaultServices = useSeedDefaultServices();

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    services.forEach((svc) => {
      const catName = resolveDynamicServiceCategoryName(svc, allCategories);
      const key = normalizeCategoryKey(catName);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }, [services, allCategories]);

  // Filter tab list follows activeCategories in sort_order, plus any legacy category still attached to a service
  const displayFilterCategories = useMemo(() => {
    const list: string[] = activeCategories.map((c) => c.name);
    const seen = new Set(list.map((n) => normalizeCategoryKey(n)));
    services.forEach((svc) => {
      const catName = resolveDynamicServiceCategoryName(svc, allCategories);
      const key = normalizeCategoryKey(catName);
      if (catName && !seen.has(key)) {
        seen.add(key);
        list.push(catName);
      }
    });
    return list;
  }, [activeCategories, allCategories, services]);

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    return services.filter((svc) => {
      if (activeCategoryTab !== 'ALL') {
        const svcCat = resolveDynamicServiceCategoryName(svc, allCategories);
        if (normalizeCategoryKey(svcCat) !== normalizeCategoryKey(activeCategoryTab)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        svc.name.toLowerCase().includes(q) ||
        (svc.description || '').toLowerCase().includes(q)
      );
    });
  }, [services, allCategories, activeCategoryTab, serviceSearch]);

  // Live service counts per branch for Owner branch filter tabs
  const { data: branchServiceCounts = {} } = useQuery({
    queryKey: ['branch-service-counts', userStores.map((s) => s.store_id)],
    enabled: isOwnerOnly && userStores.length > 1,
    queryFn: async (): Promise<Record<string, number>> => {
      const storeIds = userStores.map((s) => s.store_id);
      const { data } = await supabase
        .from('services')
        .select('id, store_id, is_active')
        .in('store_id', storeIds);
      const counts: Record<string, number> = {};
      storeIds.forEach((id) => {
        counts[id] = 0;
      });
      (data || []).forEach((s: any) => {
        if (s.is_active !== false) {
          counts[s.store_id] = (counts[s.store_id] || 0) + 1;
        }
      });
      return counts;
    },
  });

  const isProcessing = createServiceMutation.isPending || updateServiceMutation.isPending || deleteServiceMutation.isPending || seedDefaultServices.isPending;

  // Seed the shared default starter services (see DEFAULT_SERVICES in useServices).
  const seedInitialServices = () => seedDefaultServices.mutate();

  const getCategoryColor = (category: string) => {
    switch (category) {
      // Service categories
      case 'wash': return 'bg-blue-100 text-blue-800';
      case 'dry': return 'bg-green-100 text-green-800';
      case 'special': return 'bg-purple-100 text-purple-800';
      case 'ironing': return 'bg-orange-100 text-orange-800';
      case 'folding': return 'bg-gray-100 text-gray-800';
      // Product categories
      case 'detergent': return 'bg-cyan-100 text-cyan-800';
      case 'perfume': return 'bg-pink-100 text-pink-800';
      case 'softener': return 'bg-indigo-100 text-indigo-800';
      case 'other_goods': return 'bg-teal-100 text-teal-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const getCategoryLabel = (category: string) => {
    switch (category) {
      case 'wash': return 'Cuci';
      case 'dry': return 'Dry Clean';
      case 'special': return 'Khusus';
      case 'ironing': return 'Setrika';
      case 'folding': return 'Lipat';
      case 'detergent': return 'Deterjen';
      case 'perfume': return 'Parfum';
      case 'softener': return 'Pelembut';
      case 'other_goods': return 'Produk Lainnya';
      default: return category;
    }
  };

  const PRICE_STYLES = {
    kilo: { icon: Scale, className: 'text-blue-600' },
    unit: { icon: Package, className: 'text-purple-600' },
  } as const;

  const getPriceEntries = (service: ServiceData) => {
    const entries: { type: keyof typeof PRICE_STYLES; label: string }[] = [];
    if (service.supports_kilo) {
      entries.push({ type: 'kilo', label: `Rp${service.kilo_price?.toLocaleString('id-ID') || '0'}/kg` });
    }
    if (service.supports_unit) {
      entries.push({ type: 'unit', label: `Rp${service.unit_price?.toLocaleString('id-ID') || '0'}/unit` });
    }
    return entries;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // Validation
    if (!formData.name.trim()) {
      toast({
        title: "Error",
        description: "Nama layanan wajib diisi",
        variant: "destructive",
      });
      return;
    }

    if (!formData.supports_unit && !formData.supports_kilo) {
      toast({
        title: "Error",
        description: "Layanan harus mendukung setidaknya satu metode harga",
        variant: "destructive",
      });
      return;
    }

    if (formData.supports_unit && formData.unit_price <= 0) {
      toast({
        title: "Error",
        description: "Harga per unit harus lebih dari 0",
        variant: "destructive",
      });
      return;
    }

    if (formData.supports_kilo && formData.kilo_price <= 0) {
      toast({
        title: "Error",
        description: "Harga per kilo harus lebih dari 0",
        variant: "destructive",
      });
      return;
    }

    try {
      const selectedCatName = formData.category_name.trim() || activeCategories[0]?.name || 'Kiloan';
      const catRecord = findCategoryByName(allCategories, selectedCatName);
      const isProduct = Boolean(catRecord?.is_product);
      const legacyEnum = mapCategoryNameToLegacyEnum(selectedCatName, isProduct);
      const detectedPackageKg = parsePackageWeightKgFromName(formData.name);

      const effectiveSkipWasher = formData.is_addon || formData.skip_production ? true : Boolean(formData.skip_washer);
      const effectiveSkipIron = formData.is_addon || formData.skip_production ? true : Boolean(formData.skip_iron);
      const effectiveSkipProduction = effectiveSkipWasher && effectiveSkipIron;
      const excludeIroning = effectiveSkipProduction || effectiveSkipIron || Boolean(formData.is_addon);

      const { commission_type: _ct, commission_value: _cv, generate_production_unit: _gpu, ...baseForm } = formData;
      const submitPayload: ServiceFormType = {
        ...baseForm,
        category: legacyEnum,
        category_name: selectedCatName,
        service_category_group: selectedCatName,
        item_type: isProduct ? 'product' : 'service',
        skip_production: effectiveSkipProduction,
        skip_washer: effectiveSkipWasher,
        skip_iron: effectiveSkipIron,
        is_addon: Boolean(formData.is_addon),
        kasir_does_ironing: !effectiveSkipWasher && effectiveSkipIron ? Boolean(formData.kasir_does_ironing) : false,
        count_ironing: excludeIroning ? false : undefined,
        ironing_group: excludeIroning ? 'none' : undefined,
        package_weight_kg: detectedPackageKg,
        duration_value: effectiveSkipProduction ? 0 : formData.duration_value,
        ...(isOwnerOnly
          ? {
              commission_type: formData.commission_type,
              commission_value:
                formData.commission_type === 'NONE' ? 0 : Math.max(0, Number(formData.commission_value || 0)),
              generate_production_unit: Boolean(formData.generate_production_unit),
            }
          : {}),
      };

      if (editingService) {
        // Update existing service
        await updateServiceMutation.mutateAsync({
          id: editingService.id,
          data: submitPayload,
        });
        if (isOwnerOnly) {
          await (supabase as any).rpc('owner_update_service_commission', {
            p_service_ids: [editingService.id],
            p_commission_type: formData.commission_type,
            p_commission_value:
              formData.commission_type === 'NONE' ? 0 : Math.max(0, Number(formData.commission_value || 0)),
            p_generate_production_unit: Boolean(formData.generate_production_unit),
          });
        }
      } else {
        // Create new service
        await createServiceMutation.mutateAsync(submitPayload);
      }

      setFormData(initialFormData);
      setEditingService(null);
      setShowQuickAddCat(false);
      setShowCreateDialog(false);
      queryClient.invalidateQueries({ queryKey: ['branch-service-counts'] });
    } catch (error) {
      // Error handling is done in the mutation hooks
      console.error('Error saving service:', error);
    }
  };

  const handleEdit = (service: any) => {
    const resolvedCat = resolveDynamicServiceCategoryName(service, allCategories);
    setFormData({
      name: service.name,
      description: service.description || '',
      category: service.category,
      category_name: resolvedCat,
      item_type: service.item_type || 'service',
      skip_production: isServiceInstant(service, allCategories),
      skip_washer: Boolean(service.skip_washer ?? isServiceInstant(service, allCategories)),
      skip_iron: Boolean(service.skip_iron ?? isServiceInstant(service, allCategories)),
      is_addon: Boolean(service.is_addon),
      kasir_does_ironing: Boolean(service.kasir_does_ironing),
      commission_type: (service.commission_type as ServiceCommissionType) || 'NONE',
      commission_value: Number(service.commission_value || 0),
      generate_production_unit: service.generate_production_unit !== false,
      unit_price: service.unit_price || 0,
      kilo_price: service.kilo_price || 0,
      supports_unit: service.supports_unit,
      supports_kilo: service.supports_kilo,
      duration_value: service.duration_value,
      duration_unit: service.duration_unit,
    });
    setEditingService(service);
    setShowQuickAddCat(false);
    setShowCreateDialog(true);
  };

  const handleQuickAddCategory = async () => {
    const cleaned = quickCatName.trim().replace(/\s+/g, ' ');
    if (!cleaned) {
      toast({ title: 'Error', description: 'Nama kategori baru wajib diisi.', variant: 'destructive' });
      return;
    }
    if (isDuplicateCategoryName(allCategories, cleaned)) {
      toast({
        title: 'Duplikat Kategori',
        description: `Kategori "${cleaned}" sudah ada (tidak membedakan huruf besar/kecil).`,
        variant: 'destructive',
      });
      return;
    }
    try {
      const created = await createCategoryMutation.mutateAsync({
        name: cleaned,
        is_product: quickCatIsProduct,
        skip_production: quickCatSkipProduction,
        existingCategories: allCategories,
      });
      const legacyEnum = mapCategoryNameToLegacyEnum(created.name, created.is_product);
      const isInstantCat = Boolean(created.skip_production);
      setFormData((prev) => ({
        ...prev,
        category: legacyEnum,
        category_name: created.name,
        item_type: created.is_product ? 'product' : 'service',
        skip_production: isInstantCat,
        duration_value: created.is_product || isInstantCat ? 0 : prev.duration_value || 1,
        supports_kilo: created.is_product || isInstantCat ? false : prev.supports_kilo,
      }));
      setQuickCatName('');
      setQuickCatIsProduct(false);
      setQuickCatSkipProduction(false);
      setShowQuickAddCat(false);
      toast({
        title: 'Kategori Ditambahkan',
        description: `"${created.name}" berhasil dibuat & langsung dipilih.`,
      });
    } catch (err: any) {
      toast({
        title: 'Gagal Menambah Kategori',
        description: err?.message || 'Terjadi kesalahan',
        variant: 'destructive',
      });
    }
  };

  const handleDelete = async (serviceId: string): Promise<boolean> => {
    if (!confirm('Apakah Anda yakin ingin menghapus layanan ini?')) {
      return false;
    }

    try {
      await deleteServiceMutation.mutateAsync(serviceId);
      return true;
    } catch (error) {
      // Error handling is done in the mutation hook
      console.error('Error deleting service:', error);
      return false;
    }
  };

  const openCreateDialog = () => {
    const defaultCat = activeCategories[0];
    setFormData({
      ...initialFormData,
      category_name: defaultCat?.name || 'Kiloan',
      category: mapCategoryNameToLegacyEnum(defaultCat?.name || 'Kiloan', Boolean(defaultCat?.is_product)),
      item_type: defaultCat?.is_product ? 'product' : 'service',
      skip_production: Boolean(defaultCat?.skip_production),
    });
    setEditingService(null);
    setShowQuickAddCat(false);
    setQuickCatName('');
    setQuickCatIsProduct(false);
    setQuickCatSkipProduction(false);
    setShowCreateDialog(true);
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      {isMobile ? (
        <MobilePageHeader
          title="Manajemen Layanan"
          onBack={() => navigate('/home')}
          trailing={
            isOwnerOnly ? (
              <Button
                size="icon"
                variant="ghost"
                className="h-9 w-9 text-blue-700"
                aria-label="Import Excel"
                onClick={() => setShowImportExcel(true)}
              >
                <Upload className="h-5 w-5" />
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold">Manajemen Layanan</h1>
            <p className="text-muted-foreground">Kelola layanan dan harga laundry Anda</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isOwnerOnly && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowManageCategories(true)}
                  className="border-purple-300 text-purple-800 bg-purple-50 hover:bg-purple-100 font-bold"
                >
                  <FolderCog className="h-4 w-4 mr-2" />
                  Kelola Kategori
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowImportExcel(true)}
                  className="border-blue-300 text-blue-800 bg-blue-50 hover:bg-blue-100 font-bold"
                >
                  <Upload className="h-4 w-4 mr-2" />
                  Import Excel
                </Button>
              </>
            )}
            {canEditMasterServices && (
              <Button
                onClick={openCreateDialog}
                className="flex items-center space-x-2"
                disabled={isProcessing}
              >
                <Plus className="h-4 w-4" />
                <span>Tambah Layanan</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Owner Per-Branch Isolated Filter Tabs for Services */}
      {isOwnerOnly && userStores.length > 1 ? (
        <Card className="border-emerald-200 bg-white shadow-sm">
          <CardContent className="p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-emerald-600" />
                Daftar Layanan Per Cabang (Terisolasi)
              </span>
              <span className="text-xs text-slate-500">
                Sedang melihat: <b className="text-slate-900">{currentStore?.store_name}</b>
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {userStores.map((st) => {
                const active = currentStore?.store_id === st.store_id;
                const code = getBranchCodeByStore(st.store_id, st.store_name);
                const shortName = st.store_name.replace('Laundry Pro 88 - ', '');
                const count = branchServiceCounts[st.store_id] ?? 0;
                return (
                  <button
                    key={st.store_id}
                    type="button"
                    onClick={() => switchStore(st.store_id)}
                    className={`min-h-[48px] rounded-xl border-2 px-3 py-2 flex items-center justify-between gap-2 transition-all ${
                      active
                        ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                        : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/50'
                    }`}
                  >
                    <div className="text-left min-w-0">
                      <p className="font-extrabold text-sm truncate">{shortName}</p>
                      <p
                        className={`font-mono text-[10px] font-bold ${
                          active ? 'text-emerald-100' : 'text-slate-500'
                        }`}
                      >
                        {code}
                      </p>
                    </div>
                    <Badge
                      className={
                        active
                          ? 'bg-white text-emerald-700 font-black'
                          : 'bg-white text-slate-800 border border-slate-300 font-black'
                      }
                    >
                      {count} menu
                    </Badge>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : (
        currentStore && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900">
            <Building2 className="h-4 w-4 text-emerald-600" />
            <span>
              Menampilkan khusus layanan cabang: <b>{currentStore.store_name}</b>
            </span>
          </div>
        )
      )}

      {/* Mobile FAB */}
      {isMobile && canEditMasterServices && (
        <Button
          onClick={openCreateDialog}
          disabled={isProcessing}
          size="icon"
          aria-label="Tambah Layanan"
          className="fixed right-4 z-40 h-14 w-14 rounded-full shadow-medium"
          style={{ bottom: 'calc(5rem + env(safe-area-inset-bottom))' }}
        >
          <Plus className="h-6 w-6" />
        </Button>
      )}

      {/* Loading State */}
      {loading && <SectionLoading text="Memuat layanan..." />}

      {/* Error State */}
      {error && (
        <Card className="border-destructive/30 bg-destructive/5">
          <CardContent className="p-4">
            <div className="flex items-center space-x-2">
              <AlertCircle className="h-5 w-5 text-destructive" />
              <div>
                <h3 className="font-medium text-destructive">Error memuat layanan</h3>
                <p className="text-sm text-destructive/80">
                  Silakan coba refresh halaman atau hubungi dukungan jika masalah berlanjut.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Dynamic Master Category Filter Tabs + Quick Search (Follows sort_order) */}
      {!loading && !error && services.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveCategoryTab('ALL')}
              className={`min-h-[38px] rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition-all ${
                activeCategoryTab === 'ALL'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Semua ({services.length})
            </button>
            {displayFilterCategories.map((catName) => {
              const active =
                normalizeCategoryKey(activeCategoryTab) === normalizeCategoryKey(catName);
              const count = categoryCounts[normalizeCategoryKey(catName)] || 0;
              return (
                <button
                  key={catName}
                  type="button"
                  onClick={() => setActiveCategoryTab(catName)}
                  className={`min-h-[38px] rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition-all ${
                    active
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-blue-50/60'
                  }`}
                >
                  {catName} ({count})
                </button>
              );
            })}
          </div>

          <div className="relative max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
              placeholder="Cari nama layanan..."
              className="pl-9 h-10 bg-white text-sm"
            />
          </div>
        </div>
      )}

      {/* Services Grid */}
      {!loading && !error && (
        <>
          {services.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center">
                <Settings className="h-12 w-12 mx-auto mb-4 text-muted-foreground" />
                <h3 className="text-lg font-medium mb-2">Tidak ada layanan</h3>
                <p className="text-muted-foreground mb-4">
                  Mulai dengan membuat layanan laundry pertama Anda atau muat beberapa contoh layanan.
                </p>
                <div className="flex justify-center gap-2">
                  <Button onClick={openCreateDialog}>
                    <Plus className="h-4 w-4 mr-2" />
                    Buat Layanan
                  </Button>
                  <Button
                    variant="outline"
                    onClick={seedInitialServices}
                    disabled={isProcessing}
                  >
                    {isProcessing ? 'Memuat...' : 'Muat Contoh Layanan'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : filteredServices.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-sm text-muted-foreground">
                Tidak ada layanan di kategori <b>{activeCategoryTab}</b>
                {serviceSearch ? ` untuk pencarian "${serviceSearch}"` : ''}.
              </CardContent>
            </Card>
          ) : isMobile ? (
            <div className="divide-y rounded-lg border bg-card">
              {filteredServices.map((service) => (
                <div
                  key={service.id}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left"
                >
                  <button
                    type="button"
                    disabled={!canEditMasterServices}
                    onClick={() => canEditMasterServices && handleEdit(service)}
                    className="min-w-0 flex-1 text-left active:bg-muted/50 disabled:opacity-100"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{service.name}</span>
                      <div className="flex flex-shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
                        {getPriceEntries(service).map(({ type, label }) => {
                          const { icon: PriceIcon, className } = PRICE_STYLES[type];
                          return (
                            <span
                              key={type}
                              className={cn('flex items-center gap-1 text-sm font-semibold', className)}
                            >
                              <PriceIcon className="h-3.5 w-3.5" />
                              {label}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    <div className="truncate text-sm text-muted-foreground">
                      {resolveDynamicServiceCategoryName(service, allCategories)}
                      {service.is_active === false ? ' · Nonaktif Sementara' : ''}
                      {isServiceInstant(service, allCategories)
                        ? ' · Instan (Langsung Selesai)'
                        : service.duration_value > 0
                          ? ` · ${service.duration_value} ${service.duration_unit === 'hours' ? 'jam' : 'hari'}`
                          : ''}
                    </div>
                  </button>
                  {canToggleAvailability && (
                    <Switch
                      checked={service.is_active !== false}
                      disabled={togglingServiceId === service.id}
                      onCheckedChange={(checked) =>
                        void handleToggleServiceAvailability(service, checked)
                      }
                    />
                  )}
                  {canEditMasterServices && (
                    <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredServices.map((service) => (
          <Card key={service.id} className="hover:shadow-medium transition-shadow">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="min-w-0 truncate text-lg">{service.name}</CardTitle>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {isServiceInstant(service, allCategories) && (
                    <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold">
                      <Zap className="h-3 w-3 mr-0.5" />
                      Instan
                    </Badge>
                  )}
                  <Badge className={cn('flex-shrink-0', getCategoryColor(service.category))}>
                    {resolveDynamicServiceCategoryName(service, allCategories)}
                  </Badge>
                </div>
              </div>
              {service.description && (
                <p className="text-sm text-muted-foreground">{service.description}</p>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Pricing Information */}
              <div className="space-y-2">
                <h4 className="font-medium flex items-center">
                  <DollarSign className="h-4 w-4 mr-1" />
                  Opsi Harga
                </h4>
                {service.supports_unit && (
                  <div className="flex justify-between text-sm">
                    <span>Per Unit:</span>
                    <span className="font-semibold">Rp{service.unit_price?.toLocaleString('id-ID') || '0'}</span>
                  </div>
                )}
                {service.supports_kilo && (
                  <div className="flex justify-between text-sm">
                    <span>Per Kg:</span>
                    <span className="font-semibold">Rp{service.kilo_price?.toLocaleString('id-ID') || '0'}</span>
                  </div>
                )}
              </div>

              {/* Duration */}
              <div className="flex justify-between text-sm">
                <span>Durasi:</span>
                <span>
                  {isServiceInstant(service, allCategories)
                    ? 'Langsung Selesai'
                    : `${service.duration_value} ${service.duration_unit === 'hours' ? 'jam' : 'hari'}`}
                </span>
              </div>

              {/* Availability Toggle (Owner, Manager, or staff with can_manage_service_availability) */}
              {canToggleAvailability && (
                <div className="flex items-center justify-between rounded-lg border bg-slate-50 px-3 py-2">
                  <div className="text-xs">
                    <p className="font-bold text-slate-800">Tersedia di POS</p>
                    <p className="text-[11px] text-slate-500">
                      {service.is_active !== false
                        ? 'Aktif — bisa dipilih kasir'
                        : 'Nonaktif sementara'}
                    </p>
                  </div>
                  <Switch
                    checked={service.is_active !== false}
                    disabled={togglingServiceId === service.id}
                    onCheckedChange={(checked) =>
                      void handleToggleServiceAvailability(service, checked)
                    }
                  />
                </div>
              )}

              {/* Actions (Owner & Manager only; availability-only staff cannot alter master prices) */}
              {canEditMasterServices && (
                <div className="flex space-x-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleEdit(service)}
                    className="flex-1"
                  >
                    <Edit2 className="h-4 w-4 mr-1" />
                    Edit
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => handleDelete(service.id)}
                    className="flex-1"
                  >
                    <Trash2 className="h-4 w-4 mr-1" />
                    Hapus
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
            </div>
          )}
        </>
      )}

      {/* Create/Edit Service Dialog */}
      <FormDialog open={showCreateDialog} onOpenChange={setShowCreateDialog} {...(isMobile ? { shouldScaleBackground: false } : {})}>
        <FormDialogContent className={isMobile ? 'max-h-[85vh] flex flex-col' : 'max-w-2xl'}>
          <FormDialogHeader>
            <FormDialogTitle>
              {editingService ? 'Edit Layanan' : 'Buat Layanan Baru'}
            </FormDialogTitle>
          </FormDialogHeader>

          <form
            onSubmit={handleSubmit}
            className={cn(
              'space-y-6',
              isMobile && 'min-h-0 flex-1 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
            )}
          >
            {/* Basic Information */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="name">Nama Layanan*</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="contoh: Cuci Regular"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="category">Kategori*</Label>
                  {isOwnerOnly && (
                    <button
                      type="button"
                      onClick={() => setShowQuickAddCat((v) => !v)}
                      className="text-xs font-extrabold text-blue-700 hover:text-blue-900 hover:underline inline-flex items-center gap-0.5"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Kategori
                    </button>
                  )}
                </div>
                <Select
                  key={`svc-cat-select-${activeCategories.length}-${formData.category_name}`}
                  value={formData.category_name}
                  onValueChange={(selectedName: string) => {
                    const cat = findCategoryByName(allCategories, selectedName);
                    const isProduct = Boolean(cat?.is_product);
                    const isInstantCat = Boolean(cat?.skip_production);
                    const legacyEnum = mapCategoryNameToLegacyEnum(selectedName, isProduct);
                    setFormData({
                      ...formData,
                      category: legacyEnum,
                      category_name: selectedName,
                      item_type: isProduct ? 'product' : 'service',
                      skip_production: isInstantCat,
                      skip_washer: isInstantCat ? true : formData.skip_washer,
                      skip_iron: isInstantCat ? true : formData.skip_iron,
                      duration_value: isProduct || isInstantCat ? 0 : formData.duration_value || 1,
                      supports_kilo: isProduct || isInstantCat ? false : formData.supports_kilo,
                    });
                  }}
                >
                  <SelectTrigger id="category">
                    <SelectValue placeholder="Pilih kategori..." />
                  </SelectTrigger>
                  <SelectContent>
                    {activeCategories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.name}>
                        {cat.name}
                        {cat.is_product ? ' (Ritel / Produk)' : ''}
                      </SelectItem>
                    ))}
                    {formData.category_name &&
                      !activeCategories.some(
                        (c) =>
                          normalizeCategoryKey(c.name) ===
                          normalizeCategoryKey(formData.category_name)
                      ) && (
                        <SelectItem value={formData.category_name}>
                          {formData.category_name} (Nonaktif / Lama)
                        </SelectItem>
                      )}
                  </SelectContent>
                </Select>

                {/* Inline + Tambah Kategori Box (Owner Only — auto-selects newly created category!) */}
                {isOwnerOnly && showQuickAddCat && (
                  <div className="rounded-xl border-2 border-blue-200 bg-blue-50/70 p-2.5 space-y-2 mt-1.5">
                    <p className="text-[11px] font-extrabold text-blue-950">
                      Buat Kategori Baru (langsung terpilih)
                    </p>
                    <Input
                      value={quickCatName}
                      onChange={(e) => setQuickCatName(e.target.value)}
                      placeholder="Nama kategori, misal: Karpet / Boneka"
                      className="h-9 bg-white text-xs"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                          <Checkbox
                            checked={quickCatIsProduct}
                            onCheckedChange={(v) => setQuickCatIsProduct(Boolean(v))}
                          />
                          Barang Ritel
                        </label>
                        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800 cursor-pointer">
                          <Checkbox
                            checked={quickCatSkipProduction}
                            onCheckedChange={(v) => setQuickCatSkipProduction(Boolean(v))}
                          />
                          Transaksi Instan
                        </label>
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setShowQuickAddCat(false)}
                          className="h-7 px-2 text-xs"
                        >
                          Batal
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={
                            createCategoryMutation.isPending ||
                            !quickCatName.trim() ||
                            isDuplicateCategoryName(allCategories, quickCatName)
                          }
                          onClick={() => void handleQuickAddCategory()}
                          className="h-7 px-2.5 text-xs bg-blue-600 hover:bg-blue-700 text-white font-bold"
                        >
                          Simpan
                        </Button>
                      </div>
                    </div>
                    {quickCatName.trim() &&
                      isDuplicateCategoryName(allCategories, quickCatName) && (
                        <p className="text-[11px] font-bold text-rose-700">
                          Kategori &ldquo;{quickCatName.trim()}&rdquo; sudah ada.
                        </p>
                      )}
                  </div>
                )}
              </div>
            </div>

            <div>
              <Label htmlFor="description">Deskripsi</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Deskripsi singkat layanan"
                rows={3}
              />
            </div>

            {/* Pricing Options */}
            <div className="space-y-4">
              <h3 className="font-medium">Opsi Harga</h3>

              <div className="space-y-4">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="supports_unit"
                    checked={formData.supports_unit}
                    onCheckedChange={(checked) =>
                      setFormData({ ...formData, supports_unit: checked as boolean })
                    }
                  />
                  <Label htmlFor="supports_unit">Mendukung harga per unit</Label>
                </div>

                {formData.supports_unit && (
                  <div>
                    <Label htmlFor="unit_price">Harga per unit (Rp)</Label>
                    <Input
                      id="unit_price"
                      type="number"
                      min="0"
                      step="0.01"
                      value={formData.unit_price || ''}
                      onChange={(e) => setFormData({ ...formData, unit_price: parseFloat(e.target.value) || 0 })}
                      placeholder="0"
                    />
                  </div>
                )}

                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="supports_kilo"
                    checked={formData.supports_kilo}
                    onCheckedChange={(checked) =>
                      setFormData({ ...formData, supports_kilo: checked as boolean })
                    }
                  />
                  <Label htmlFor="supports_kilo">Mendukung harga per berat</Label>
                </div>

                {formData.supports_kilo && (
                  <div>
                    <Label htmlFor="kilo_price">Harga per kilogram (Rp)</Label>
                    <Input
                      id="kilo_price"
                      type="number"
                      min="0"
                      step="0.01"
                      value={formData.kilo_price || ''}
                      onChange={(e) => setFormData({ ...formData, kilo_price: parseFloat(e.target.value) || 0 })}
                      placeholder="0"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Owner-only 3 Explicit Routing Switches (Dynamic — No Hardcode) */}
            {isOwnerOnly && (
              <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/70 p-3.5 space-y-3">
                <div className="space-y-0.5">
                  <Label className="text-sm font-extrabold text-emerald-950 flex items-center gap-1.5">
                    <Zap className="h-4 w-4 text-emerald-700" />
                    Pengaturan Jalur Produksi Layanan (Khusus Owner)
                  </Label>
                  <p className="text-xs text-emerald-800">
                    Aktifkan kombinasi saklar di bawah sesuai alur operasional layanan ini.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2.5">
                    <div className="space-y-0.5">
                      <Label htmlFor="sw-skip-washer" className="text-xs font-bold text-slate-900 cursor-pointer">
                        Lewati Washer &amp; Dryer (Langsung ke Setrika)
                      </Label>
                      <p className="text-[11px] text-slate-500">
                        Aktifkan untuk Setrika Saja, Satuan, Dry Clean, Sepatu, Tas, atau Transaksi Instan.
                      </p>
                    </div>
                    <Switch
                      id="sw-skip-washer"
                      checked={formData.skip_washer}
                      disabled={formData.is_addon}
                      onCheckedChange={(checked) =>
                        setFormData((p) => {
                          const nextSkipWasher = Boolean(checked);
                          const nextInstant = nextSkipWasher && p.skip_iron;
                          return {
                            ...p,
                            skip_washer: nextSkipWasher,
                            skip_production: nextInstant,
                            kasir_does_ironing: nextSkipWasher ? false : p.kasir_does_ironing,
                            duration_value: nextInstant ? 0 : p.duration_value || 1,
                          };
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2.5">
                    <div className="space-y-0.5">
                      <Label htmlFor="sw-skip-iron" className="text-xs font-bold text-slate-900 cursor-pointer">
                        Lewati Setrika (Selesai ke Rak Setelah Washer &amp; Dryer)
                      </Label>
                      <p className="text-[11px] text-slate-500">
                        Aktifkan untuk Bedcover, Cuci Lipat, Hordeng, Keset, atau Transaksi Instan.
                      </p>
                    </div>
                    <Switch
                      id="sw-skip-iron"
                      checked={formData.skip_iron}
                      disabled={formData.is_addon}
                      onCheckedChange={(checked) =>
                        setFormData((p) => {
                          const nextSkipIron = Boolean(checked);
                          const nextInstant = p.skip_washer && nextSkipIron;
                          return {
                            ...p,
                            skip_iron: nextSkipIron,
                            skip_production: nextInstant,
                            kasir_does_ironing: !nextSkipIron || p.skip_washer ? false : p.kasir_does_ironing,
                            duration_value: nextInstant ? 0 : p.duration_value || 1,
                          };
                        })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2.5">
                    <div className="space-y-0.5">
                      <Label htmlFor="sw-is-addon" className="text-xs font-bold text-slate-900 cursor-pointer">
                        Item Add-on / Ongkir
                      </Label>
                      <p className="text-[11px] text-slate-500">
                        Aktifkan untuk Delivery Pickup — tidak menentukan rute produksi dan tidak masuk Rekap Setrika.
                      </p>
                    </div>
                    <Switch
                      id="sw-is-addon"
                      checked={formData.is_addon}
                      onCheckedChange={(checked) =>
                        setFormData((p) => {
                          const nextAddon = Boolean(checked);
                          return {
                            ...p,
                            is_addon: nextAddon,
                            skip_washer: nextAddon ? true : p.skip_washer,
                            skip_iron: nextAddon ? true : p.skip_iron,
                            skip_production: nextAddon ? true : p.skip_washer && p.skip_iron,
                            kasir_does_ironing: false,
                            duration_value: nextAddon ? 0 : p.duration_value || 1,
                          };
                        })
                      }
                    />
                  </div>

                  {!formData.is_addon && !formData.skip_washer && formData.skip_iron && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
                      <div className="space-y-0.5">
                        <Label htmlFor="sw-kasir-iron" className="text-xs font-bold text-amber-950 cursor-pointer">
                          Dikerjakan Kasir: Cuci &amp; Setrika (mis. HORDENG + SETRIKA)
                        </Label>
                        <p className="text-[11px] text-amber-800">
                          Menampilkan badge khusus &ldquo;Kasir: Cuci &amp; Setrika&rdquo; tanpa masuk antrean /setrika.
                        </p>
                      </div>
                      <Switch
                        id="sw-kasir-iron"
                        checked={formData.kasir_does_ironing}
                        onCheckedChange={(checked) =>
                          setFormData((p) => ({ ...p, kasir_does_ironing: Boolean(checked) }))
                        }
                      />
                    </div>
                  )}
                </div>

                <div className="rounded-lg bg-white/80 border px-3 py-1.5 text-[11px] font-bold text-emerald-950">
                  Ringkasan Rute:{' '}
                  {formData.is_addon
                    ? 'Item Add-on / Ongkir (ikut jalur item utama)'
                    : formData.skip_washer && formData.skip_iron
                      ? 'Transaksi Instan (Langsung Selesai)'
                      : formData.skip_washer && !formData.skip_iron
                        ? 'Langsung Bagian Setrika (/setrika)'
                        : !formData.skip_washer && formData.skip_iron
                          ? formData.kasir_does_ironing
                            ? 'Kasir Saja: Cuci & Setrika → Langsung Rak'
                            : 'Kasir Saja (Tanpa Setrika) → Langsung Rak'
                          : 'Alur Normal: Washer & Dryer → Setrika → Rak'}
                </div>
              </div>
            )}

            {/* Owner-only Production Unit & Commission Tariff Settings */}
            {isOwnerOnly && (
              <div className="rounded-xl border-2 border-purple-200 bg-purple-50/60 p-3.5 space-y-3">
                <div className="space-y-0.5">
                  <Label className="text-sm font-extrabold text-purple-950 flex items-center gap-1.5">
                    <DollarSign className="h-4 w-4 text-purple-700" />
                    Pengaturan Jasa Produksi &amp; Slot Keranjang (Khusus Owner)
                  </Label>
                  <p className="text-xs text-purple-800">
                    Perubahan tarif hanya berlaku untuk unit baru / yang belum dikunci — histori selesai sebelumnya tetap aman.
                  </p>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2">
                  <div className="space-y-0.5">
                    <Label htmlFor="sw-gen-unit" className="text-xs font-bold text-slate-900 cursor-pointer">
                      Buat Slot Unit Produksi Otomatis
                    </Label>
                    <p className="text-[11px] text-slate-500">
                      Matikan untuk layanan non-produksi (Self Service, Minuman, Retail, Add-on).
                    </p>
                  </div>
                  <Switch
                    id="sw-gen-unit"
                    checked={formData.generate_production_unit}
                    onCheckedChange={(checked) =>
                      setFormData((p) => ({
                        ...p,
                        generate_production_unit: Boolean(checked),
                        commission_type: !checked ? 'NONE' : p.commission_type,
                        commission_value: !checked ? 0 : p.commission_value,
                      }))
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold">Tipe Jasa Produksi</Label>
                    <Select
                      value={formData.commission_type}
                      disabled={!formData.generate_production_unit}
                      onValueChange={(v) =>
                        setFormData((p) => ({
                          ...p,
                          commission_type: v as ServiceCommissionType,
                          commission_value: v === 'NONE' ? 0 : p.commission_value,
                        }))
                      }
                    >
                      <SelectTrigger className="h-10 bg-white text-xs font-bold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SERVICE_COMMISSION_TYPE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {formData.commission_type !== 'NONE' && formData.generate_production_unit && (
                    <div className="space-y-1">
                      <Label className="text-xs font-bold">
                        {formData.commission_type === 'PERCENTAGE'
                          ? 'Nilai Jasa (% dari harga normal)'
                          : 'Nilai Jasa Tetap (Rp / unit)'}
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        max={formData.commission_type === 'PERCENTAGE' ? 100 : undefined}
                        value={formData.commission_value || ''}
                        onChange={(e) =>
                          setFormData((p) => ({
                            ...p,
                            commission_value: parseFloat(e.target.value) || 0,
                          }))
                        }
                        placeholder={formData.commission_type === 'PERCENTAGE' ? 'Contoh: 20' : 'Contoh: 10500'}
                        className="h-10 bg-white font-bold"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Duration */}
            {formData.skip_production ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2 text-xs font-semibold text-emerald-900">
                Estimasi Durasi: <b>Langsung Selesai</b> (transaksi instan tidak memerlukan jatuh tempo H+1)
              </div>
            ) : (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="duration_value">Durasi</Label>
                <Input
                  id="duration_value"
                  type="number"
                  min="1"
                  value={formData.duration_value}
                  onChange={(e) => setFormData({ ...formData, duration_value: parseInt(e.target.value) || 1 })}
                />
              </div>
              <div>
                <Label htmlFor="duration_unit">Satuan</Label>
                <Select
                  value={formData.duration_unit}
                  onValueChange={(value: any) => setFormData({ ...formData, duration_unit: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hours">Jam</SelectItem>
                    <SelectItem value="days">Hari</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            )}

            {/* Delete (mobile edit mode only - desktop keeps the per-card delete button) */}
            {isMobile && editingService && (
              <Button
                type="button"
                variant="outline"
                className="w-full text-destructive hover:text-destructive"
                onClick={async () => {
                  if (await handleDelete(editingService.id)) {
                    setShowCreateDialog(false);
                  }
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Hapus Layanan
              </Button>
            )}

            {/* Form Actions */}
            <div className="flex justify-end space-x-2 pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCreateDialog(false)}
                disabled={loading}
              >
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? 'Menyimpan...' : editingService ? 'Perbarui Layanan' : 'Buat Layanan'}
              </Button>
            </div>
          </form>
        </FormDialogContent>
      </FormDialog>

      {/* Owner-only Manage Dynamic Categories Modal */}
      {isOwnerOnly && (
        <ManageServiceCategoriesModal
          open={showManageCategories}
          onOpenChange={setShowManageCategories}
        />
      )}

      {/* Owner-only Import Services from Excel Modal (Per-Branch + Optional Apply All) */}
      {isOwnerOnly && (
        <ImportServicesExcelModal
          open={showImportExcel}
          onOpenChange={setShowImportExcel}
          onImported={(targetBranchId) => {
            if (targetBranchId && targetBranchId !== currentStore?.store_id) {
              switchStore(targetBranchId);
            }
            queryClient.invalidateQueries({ queryKey: ['services'] });
            queryClient.invalidateQueries({ queryKey: ['branch-service-counts'] });
          }}
        />
      )}
    </div>
  );
};

export default ServiceManagement;
