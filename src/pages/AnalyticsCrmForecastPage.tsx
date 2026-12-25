import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  buildWhatsAppUrl,
  formatRp,
  getBranchCodeByStore,
  getBranchNameById,
  type LaundryOrder88,
} from '@/types/laundryPro88';
import {
  DEFAULT_CRM_WA_TEMPLATE,
  type AnalyticsPeriodPreset,
  type CrmFollowupLogRow,
  type CrmSettingsRow,
} from '@/types/waveA';
import {
  computeCrmAnalytics,
  computePeakHoursHeatmap,
  computeRevenueForecastAndBep,
  computeServiceParetoRanking,
  computeUpsellMetrics,
  findDeadServices,
  renderCrmWaMessage,
  TIME_BLOCKS,
  type CustomerCrmProfile,
} from '@/utils/analyticsCrmForecast';
import { formatDateIndoShort } from '@/utils/warehouseHelpers';

type AnalyticsTab = 'services' | 'crm' | 'forecast';

function toWibDateStr(d: Date): string {
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getPeriodBounds(
  preset: AnalyticsPeriodPreset,
  customStart: string,
  customEnd: string
): { startDate: string; endDate: string; startIso: string; endIso: string; label: string } {
  const now = new Date();
  const todayStr = toWibDateStr(now);
  let startDate = todayStr;
  let endDate = todayStr;
  let label = 'Bulan Ini';

  if (preset === 'this_month') {
    startDate = `${todayStr.slice(0, 7)}-01`;
    label = `Bulan Ini (${startDate} s/d ${endDate})`;
  } else if (preset === 'last_30_days') {
    startDate = toWibDateStr(new Date(now.getTime() - 29 * 24 * 3600 * 1000));
    label = `30 Hari Terakhir (${startDate} s/d ${endDate})`;
  } else if (preset === 'last_3_months') {
    startDate = toWibDateStr(new Date(now.getTime() - 89 * 24 * 3600 * 1000));
    label = `3 Bulan Terakhir (${startDate} s/d ${endDate})`;
  } else {
    startDate = customStart || `${todayStr.slice(0, 7)}-01`;
    endDate = customEnd || todayStr;
    label = `Custom (${startDate} s/d ${endDate})`;
  }

  return {
    startDate,
    endDate,
    startIso: `${startDate}T00:00:00+07:00`,
    endIso: `${endDate}T23:59:59+07:00`,
    label,
  };
}

async function fetchOrdersPaginated(sinceIso: string): Promise<LaundryOrder88[]> {
  const all: LaundryOrder88[] = [];
  const pageSize = 1000;
  for (let page = 0; page < 8; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from('orders')
      .select(
        'id, store_id, customer_id, customer_name, customer_phone, order_code, order_date, created_at, total_amount, execution_status, payment_status, is_delivery, order_items(id, service_name, quantity, line_total, service_price, is_addon, skip_washer, skip_iron)'
      )
      .gte('order_date', sinceIso)
      .order('order_date', { ascending: false })
      .range(from, to);
    if (error) throw error;
    const batch = ((data || []) as any[]).map((o) => ({
      ...o,
      order_items: (o.order_items || []).map((it: any) => ({
        ...it,
        subtotal: Number(it.line_total ?? it.subtotal ?? 0),
      })),
    })) as unknown as LaundryOrder88[];
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}

export const AnalyticsCrmForecastPage: React.FC = () => {
  usePageTitle('Analitik, CRM & Forecasting — Laundry Pro 88');
  const { user } = useAuth();
  const { userStores } = useStore();
  const queryClient = useQueryClient();

  const todayWib = useMemo(() => toWibDateStr(new Date()), []);
  const currentMonthKey = todayWib.slice(0, 7);

  // Global filters
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('services');
  const [selectedStoreId, setSelectedStoreId] = useState<string>('ALL');
  const [periodPreset, setPeriodPreset] = useState<AnalyticsPeriodPreset>('this_month');
  const [customStart, setCustomStart] = useState<string>(() => `${todayWib.slice(0, 7)}-01`);
  const [customEnd, setCustomEnd] = useState<string>(() => todayWib);

  // Package 1 controls
  const [rankingSortBy, setRankingSortBy] = useState<'revenue' | 'qty'>('revenue');
  const [rankingDir, setRankingDir] = useState<'desc' | 'asc'>('desc');
  const [deadDaysWindow, setDeadDaysWindow] = useState<30 | 60>(30);

  // Package 2 controls (CRM)
  const [minChurnOrders, setMinChurnOrders] = useState<number>(3);
  const [churnDaysThreshold, setChurnDaysThreshold] = useState<number>(21);
  const [templateDraft, setTemplateDraft] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [followupTarget, setFollowupTarget] = useState<CustomerCrmProfile | null>(null);
  const [followupNote, setFollowupNote] = useState('');
  const [savingFollowup, setSavingFollowup] = useState(false);

  // Package 3 controls (BEP Temporary Simulation — never writes to DB)
  const [simFixedInput, setSimFixedInput] = useState<string | null>(null);
  const [simOpexInput, setSimOpexInput] = useState<string | null>(null);
  const [simCogsPctInput, setSimCogsPctInput] = useState<string | null>(null);

  const bounds = useMemo(
    () => getPeriodBounds(periodPreset, customStart, customEnd),
    [periodPreset, customStart, customEnd]
  );

  // Fetch at least 180 days of historical orders (or earlier if customStart is older)
  const historySinceIso = useMemo(() => {
    const d180 = toWibDateStr(new Date(Date.now() - 180 * 24 * 3600 * 1000));
    const earliest = bounds.startDate < d180 ? bounds.startDate : d180;
    return `${earliest}T00:00:00+07:00`;
  }, [bounds.startDate]);

  const {
    data: allHistoricalOrders = [],
    isLoading: loadingOrders,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['wave-a-analytics', 'orders', historySinceIso],
    queryFn: () => fetchOrdersPaginated(historySinceIso),
  });

  const { data: activeServices = [] } = useQuery({
    queryKey: ['wave-a-analytics', 'services'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('services')
        .select('id, name, category, unit_price, kilo_price, store_id, is_active')
        .eq('is_active', true);
      if (error) throw error;
      return data || [];
    },
  });

  const { data: crmSettings } = useQuery({
    queryKey: ['wave-a-analytics', 'crm-settings'],
    queryFn: async (): Promise<CrmSettingsRow | null> => {
      const { data, error } = await (supabase as any)
        .from('crm_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle();
      if (error) throw error;
      return data as CrmSettingsRow | null;
    },
  });

  const { data: followupLogs = [], refetch: refetchFollowups } = useQuery({
    queryKey: ['wave-a-analytics', 'crm-followups'],
    queryFn: async (): Promise<CrmFollowupLogRow[]> => {
      const { data, error } = await (supabase as any)
        .from('crm_followup_logs')
        .select('*')
        .order('contacted_at', { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data || []) as CrmFollowupLogRow[];
    },
  });

  // Current month fixed templates, OPEX, & warehouse OUT COGS for auto BEP baseline
  const { data: fixedTemplates = [] } = useQuery({
    queryKey: ['wave-a-analytics', 'fixed-templates'],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('fixed_expense_templates')
        .select('id, store_id, amount, is_active')
        .eq('is_active', true);
      if (error) return [];
      return (data || []) as Array<{ id: string; store_id: string | null; amount: number }>;
    },
  });

  const { data: currentMonthExpenses = [] } = useQuery({
    queryKey: ['wave-a-analytics', 'month-expenses', currentMonthKey],
    queryFn: async () => {
      const monthStart = `${currentMonthKey}-01`;
      const { data, error } = await (supabase as any)
        .from('expenses')
        .select('store_id, amount, category, expense_group, status, description')
        .neq('status', 'VOIDED')
        .gte('expense_date', monthStart);
      if (error) return [];
      return (data || []) as Array<{
        store_id: string | null;
        amount: number;
        category: string;
        expense_group?: string | null;
        description?: string | null;
      }>;
    },
  });

  const { data: currentMonthCogsRows = [] } = useQuery({
    queryKey: ['wave-a-analytics', 'month-cogs', currentMonthKey],
    queryFn: async () => {
      const monthStart = `${currentMonthKey}-01`;
      const { data, error } = await (supabase as any)
        .from('warehouse_transactions')
        .select('target_store_id, quantity, unit_price_snapshot, status')
        .eq('journal_type', 'OUT')
        .neq('status', 'VOIDED')
        .gte('tx_date', monthStart);
      if (error) return [];
      return (data || []) as Array<{
        target_store_id: string | null;
        quantity: number;
        unit_price_snapshot: number | null;
      }>;
    },
  });

  const activeWaTemplate =
    templateDraft ?? crmSettings?.wa_followup_template ?? DEFAULT_CRM_WA_TEMPLATE;

  // Filtered period orders
  const periodOrders = useMemo(() => {
    const startMs = new Date(bounds.startIso).getTime();
    const endMs = new Date(bounds.endIso).getTime();
    return allHistoricalOrders.filter((o) => {
      if (selectedStoreId !== 'ALL' && o.store_id !== selectedStoreId) return false;
      const ts = new Date(o.order_date || o.created_at).getTime();
      return !Number.isNaN(ts) && ts >= startMs && ts <= endMs;
    });
  }, [allHistoricalOrders, selectedStoreId, bounds.startIso, bounds.endIso]);

  // Package 1 calculations
  const serviceRanking = useMemo(
    () => computeServiceParetoRanking(periodOrders, rankingSortBy, rankingDir),
    [periodOrders, rankingSortBy, rankingDir]
  );

  const deadWindowOrders = useMemo(() => {
    const cutoffMs = Date.now() - deadDaysWindow * 24 * 3600 * 1000;
    return allHistoricalOrders.filter((o) => {
      const ts = new Date(o.order_date || o.created_at).getTime();
      return !Number.isNaN(ts) && ts >= cutoffMs;
    });
  }, [allHistoricalOrders, deadDaysWindow]);

  const deadServices = useMemo(
    () =>
      findDeadServices({
        activeServices,
        ordersInWindow: deadWindowOrders,
        selectedStoreId,
      }),
    [activeServices, deadWindowOrders, selectedStoreId]
  );

  const upsellMetrics = useMemo(() => computeUpsellMetrics(periodOrders), [periodOrders]);
  const heatmap = useMemo(() => computePeakHoursHeatmap(periodOrders), [periodOrders]);

  const validPeriodRevenue = useMemo(
    () =>
      periodOrders
        .filter((o) => o.execution_status !== 'cancelled')
        .reduce((s, o) => s + Number(o.total_amount || 0), 0),
    [periodOrders]
  );
  const paretoTop80Count = useMemo(
    () => serviceRanking.filter((r) => r.isParetoTop80).length,
    [serviceRanking]
  );

  // Package 2 calculations (CRM)
  const crmData = useMemo(
    () =>
      computeCrmAnalytics({
        allHistoricalOrders,
        periodOrders,
        followupLogs,
        selectedStoreId,
        minChurnOrders,
        churnDaysThreshold,
      }),
    [
      allHistoricalOrders,
      periodOrders,
      followupLogs,
      selectedStoreId,
      minChurnOrders,
      churnDaysThreshold,
    ]
  );

  // Package 3 calculations (Auto baseline from DB + optional simulation overrides)
  const dbBepBaseline = useMemo(() => {
    const isAll = selectedStoreId === 'ALL';
    const fixedCost = fixedTemplates
      .filter((t) => isAll || !t.store_id || t.store_id === selectedStoreId)
      .reduce((s, t) => s + Number(t.amount || 0), 0);

    const opexCost = currentMonthExpenses
      .filter((e) => {
        if (!isAll && e.store_id !== selectedStoreId) return false;
        const cat = String(e.category || '').toLowerCase();
        const group = String(e.expense_group || '').toUpperCase();
        const desc = String(e.description || '').toUpperCase();
        if (group === 'WAREHOUSE_PURCHASE') return false;
        if (cat === 'kasbon' || desc.startsWith('[KASBON]')) return false;
        if (group === 'FIXED_COST') return false; // already represented in fixedTemplates if set
        return true;
      })
      .reduce((s, e) => s + Number(e.amount || 0), 0);

    const cogsTotal = currentMonthCogsRows
      .filter((w) => isAll || w.target_store_id === selectedStoreId)
      .reduce(
        (s, w) => s + Number(w.quantity || 0) * Number(w.unit_price_snapshot || 0),
        0
      );

    const monthRev = allHistoricalOrders
      .filter((o) => {
        if (o.execution_status === 'cancelled') return false;
        if (!isAll && o.store_id !== selectedStoreId) return false;
        const raw = o.order_date || o.created_at;
        return toWibDateStr(new Date(raw)).startsWith(currentMonthKey);
      })
      .reduce((s, o) => s + Number(o.total_amount || 0), 0);

    const autoCogsPct =
      monthRev > 0 && cogsTotal > 0
        ? Math.min(50, Math.round((cogsTotal / monthRev) * 1000) / 10)
        : 8;

    return {
      fixedCost: Math.round(fixedCost),
      opexCost: Math.round(opexCost),
      cogsPct: autoCogsPct,
    };
  }, [
    selectedStoreId,
    fixedTemplates,
    currentMonthExpenses,
    currentMonthCogsRows,
    allHistoricalOrders,
    currentMonthKey,
  ]);

  const effectiveFixed = simFixedInput !== null ? Math.max(0, Number(simFixedInput) || 0) : dbBepBaseline.fixedCost;
  const effectiveOpex = simOpexInput !== null ? Math.max(0, Number(simOpexInput) || 0) : dbBepBaseline.opexCost;
  const effectiveCogsPct = simCogsPctInput !== null ? Math.max(0, Math.min(80, Number(simCogsPctInput) || 0)) : dbBepBaseline.cogsPct;
  const isSimulating = simFixedInput !== null || simOpexInput !== null || simCogsPctInput !== null;

  const forecast = useMemo(
    () =>
      computeRevenueForecastAndBep({
        allOrders: allHistoricalOrders,
        selectedStoreId,
        monthlyFixedCost: effectiveFixed,
        monthlyOpexEstimate: effectiveOpex,
        cogsRatioPct: effectiveCogsPct,
      }),
    [allHistoricalOrders, selectedStoreId, effectiveFixed, effectiveOpex, effectiveCogsPct]
  );

  const handleSaveWaTemplate = async () => {
    const clean = activeWaTemplate.trim();
    if (!clean) {
      toast.error('Template pesan WA tidak boleh kosong.');
      return;
    }
    setSavingTemplate(true);
    try {
      const { error } = await (supabase as any)
        .from('crm_settings')
        .upsert({
          id: 1,
          wa_followup_template: clean,
          updated_by: user?.id || null,
          updated_by_name: user?.full_name || user?.email || 'Owner',
          updated_at: new Date().toISOString(),
        });
      if (error) throw error;
      toast.success('Template follow-up WA berhasil disimpan.');
      setTemplateDraft(null);
      queryClient.invalidateQueries({ queryKey: ['wave-a-analytics', 'crm-settings'] });
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan template WA.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleOpenWaFollowup = (cust: CustomerCrmProfile) => {
    const branchName = getBranchNameById(cust.lastStoreId);
    const msg = renderCrmWaMessage(activeWaTemplate, {
      nama: cust.customerName,
      cabang: branchName,
      hari: cust.daysSinceLastOrder,
    });
    const url = buildWhatsAppUrl(cust.customerPhone, msg);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSaveFollowupLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!followupTarget) return;
    setSavingFollowup(true);
    try {
      const { error } = await (supabase as any).from('crm_followup_logs').insert({
        customer_id: followupTarget.customerId,
        customer_name: followupTarget.customerName,
        customer_phone: followupTarget.customerPhone,
        store_id: followupTarget.lastStoreId,
        note: followupNote.trim() || 'Follow-up WA pelanggan tidak aktif',
        contacted_by: user?.id || null,
        contacted_by_name: user?.full_name || user?.email || 'Owner',
      });
      if (error) throw error;
      toast.success(`${followupTarget.customerName} ditandai sudah dihubungi.`);
      setFollowupTarget(null);
      setFollowupNote('');
      await refetchFollowups();
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menyimpan log follow-up.');
    } finally {
      setSavingFollowup(false);
    }
  };

  const getHeatCellClass = (count: number) => {
    if (count <= 0 || heatmap.maxCellOrders <= 0) {
      return 'bg-slate-50 text-slate-400 border-slate-200';
    }
    const ratio = count / heatmap.maxCellOrders;
    if (ratio >= 0.75) return 'bg-blue-700 text-white border-blue-800';
    if (ratio >= 0.5) return 'bg-blue-500 text-white border-blue-600';
    if (ratio >= 0.25) return 'bg-blue-200 text-blue-950 border-blue-300';
    return 'bg-blue-50 text-blue-900 border-blue-200';
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-blue-600" />
            Analitik, CRM & Forecasting
          </h1>
          <p className="text-sm text-slate-600">
            Pantau layanan terlaris (Pareto 80/20), jam sibuk, radar pelanggan hilang, proyeksi omzet & target BEP (Khusus Owner).
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            void refetchOrders();
            void refetchFollowups();
          }}
          disabled={loadingOrders}
          className="h-10 font-bold"
        >
          <RefreshCw className={`h-4 w-4 mr-2 ${loadingOrders ? 'animate-spin' : ''}`} />
          Muat Ulang Data
        </Button>
      </div>

      {/* Global Filter Bar */}
      <Card className="border-slate-200 shadow-sm">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mr-1">
              Cabang:
            </span>
            <Button
              type="button"
              size="sm"
              variant={selectedStoreId === 'ALL' ? 'default' : 'outline'}
              onClick={() => setSelectedStoreId('ALL')}
              className="h-9 font-bold"
            >
              Semua Cabang
            </Button>
            {userStores.map((s) => {
              const code = getBranchCodeByStore(s.store_id, s.store_name);
              const archived = s.is_active === false;
              return (
                <Button
                  key={s.store_id}
                  type="button"
                  size="sm"
                  variant={selectedStoreId === s.store_id ? 'default' : 'outline'}
                  onClick={() => setSelectedStoreId(s.store_id)}
                  className="h-9 font-bold"
                >
                  {s.store_name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '')} ({code})
                  {archived ? ' [Arsip]' : ''}
                </Button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mr-1 flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5" />
              Periode:
            </span>
            {(
              [
                { value: 'this_month', label: 'Bulan Ini' },
                { value: 'last_30_days', label: '30 Hari Terakhir' },
                { value: 'last_3_months', label: '3 Bulan Terakhir' },
                { value: 'custom', label: 'Custom' },
              ] as Array<{ value: AnalyticsPeriodPreset; label: string }>
            ).map((opt) => (
              <Button
                key={opt.value}
                type="button"
                size="sm"
                variant={periodPreset === opt.value ? 'default' : 'outline'}
                onClick={() => setPeriodPreset(opt.value)}
                className="h-9 font-bold"
              >
                {opt.label}
              </Button>
            ))}

            {periodPreset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 ml-1">
                <Input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-9 w-40 text-xs font-semibold"
                />
                <span className="text-xs text-slate-500 font-bold">s/d</span>
                <Input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-9 w-40 text-xs font-semibold"
                />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={activeTab === 'services' ? 'default' : 'outline'}
          onClick={() => setActiveTab('services')}
          className="h-11 px-4 font-extrabold"
        >
          <BarChart3 className="h-4 w-4 mr-2" />
          1. Analitik Layanan & Jam Sibuk
        </Button>
        <Button
          type="button"
          variant={activeTab === 'crm' ? 'default' : 'outline'}
          onClick={() => setActiveTab('crm')}
          className="h-11 px-4 font-extrabold"
        >
          <Users className="h-4 w-4 mr-2" />
          2. CRM & Radar Pelanggan Hilang
          {crmData.churnRadar.length > 0 && (
            <Badge className="ml-2 bg-rose-600 text-white font-bold">
              {crmData.churnRadar.length}
            </Badge>
          )}
        </Button>
        <Button
          type="button"
          variant={activeTab === 'forecast' ? 'default' : 'outline'}
          onClick={() => setActiveTab('forecast')}
          className="h-11 px-4 font-extrabold"
        >
          <Target className="h-4 w-4 mr-2" />
          3. Forecasting & Target BEP
        </Button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: ANALITIK LAYANAN & POLA JAM SIBUK                              */}
      {/* ===================================================================== */}
      {activeTab === 'services' && (
        <div className="space-y-5">
          {/* Top KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-slate-200">
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-slate-500">Order Valid ({bounds.label})</p>
                <p className="text-2xl font-black text-slate-900 mt-1">
                  {upsellMetrics.totalValidOrders.toLocaleString('id-ID')} order
                </p>
                <p className="text-xs text-slate-500 mt-0.5">Order batal otomatis dikecualikan</p>
              </CardContent>
            </Card>
            <Card className="border-slate-200">
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-slate-500">Total Omzet Valid</p>
                <p className="text-2xl font-black text-blue-700 mt-1">{formatRp(validPeriodRevenue)}</p>
                <p className="text-xs text-slate-500 mt-0.5">{serviceRanking.length} layanan terjual</p>
              </CardContent>
            </Card>
            <Card className="border-emerald-200 bg-emerald-50/40">
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-emerald-700">Layanan Kunci (Pareto 80%)</p>
                <p className="text-2xl font-black text-emerald-900 mt-1">
                  {paretoTop80Count} layanan
                </p>
                <p className="text-xs text-emerald-700 mt-0.5">Menyumbang ~80% total omzet</p>
              </CardContent>
            </Card>
            <Card className="border-indigo-200 bg-indigo-50/40">
              <CardContent className="p-4">
                <p className="text-xs font-bold uppercase text-indigo-700">Rasio Upsell & Add-on</p>
                <p className="text-2xl font-black text-indigo-900 mt-1">
                  {upsellMetrics.anyUpsellSharePct}%
                </p>
                <p className="text-xs text-indigo-700 mt-0.5">
                  {upsellMetrics.anyUpsellOrders} dari {upsellMetrics.totalValidOrders} order
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Upsell Breakdown Cards */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-indigo-600" />
                Kontribusi Upsell & Add-on (Express, Delivery, & Tambahan)
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                <p className="text-xs font-bold text-amber-800 uppercase">Layanan Express / Kilat</p>
                <p className="text-xl font-black text-amber-950 mt-1">
                  {upsellMetrics.expressOrders} order ({upsellMetrics.expressSharePct}%)
                </p>
                <p className="text-xs font-semibold text-amber-800 mt-0.5">
                  Omzet: {formatRp(upsellMetrics.expressRevenue)}
                </p>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5">
                <p className="text-xs font-bold text-sky-800 uppercase">Delivery / Pickup</p>
                <p className="text-xl font-black text-sky-950 mt-1">
                  {upsellMetrics.deliveryOrders} order ({upsellMetrics.deliverySharePct}%)
                </p>
                <p className="text-xs font-semibold text-sky-800 mt-0.5">
                  Omzet: {formatRp(upsellMetrics.deliveryRevenue)}
                </p>
              </div>
              <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-3.5">
                <p className="text-xs font-bold text-purple-800 uppercase">Item Add-on / Ongkir</p>
                <p className="text-xl font-black text-purple-950 mt-1">
                  {upsellMetrics.addonOrders} order ({upsellMetrics.addonSharePct}%)
                </p>
                <p className="text-xs font-semibold text-purple-800 mt-0.5">
                  Omzet: {formatRp(upsellMetrics.addonRevenue)}
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Pareto 80/20 Ranking Table */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-extrabold">
                  Peringkat Layanan — Analisis Pareto 80/20
                </CardTitle>
                <CardDescription>
                  Urutkan dari paling laku atau paling sepi berdasarkan Omzet (Rp) maupun Qty/Transaksi.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="flex rounded-lg border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setRankingDir('desc')}
                    className={`px-3 py-1.5 text-xs font-bold ${
                      rankingDir === 'desc'
                        ? 'bg-blue-600 text-white'
                        : 'bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Paling Laku
                  </button>
                  <button
                    type="button"
                    onClick={() => setRankingDir('asc')}
                    className={`px-3 py-1.5 text-xs font-bold ${
                      rankingDir === 'asc'
                        ? 'bg-amber-600 text-white'
                        : 'bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Paling Sepi
                  </button>
                </div>
                <div className="flex rounded-lg border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setRankingSortBy('revenue')}
                    className={`px-3 py-1.5 text-xs font-bold ${
                      rankingSortBy === 'revenue'
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Urut: Omzet (Rp)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRankingSortBy('qty')}
                    className={`px-3 py-1.5 text-xs font-bold ${
                      rankingSortBy === 'qty'
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Urut: Qty
                  </button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="w-12 text-center">#</TableHead>
                      <TableHead>Nama Layanan</TableHead>
                      <TableHead className="text-right">Order</TableHead>
                      <TableHead className="text-right">Total Qty</TableHead>
                      <TableHead className="text-right">Omzet (Rp)</TableHead>
                      <TableHead className="text-right">Porsi %</TableHead>
                      <TableHead className="text-right">Kumulatif %</TableHead>
                      <TableHead className="text-center">Status Pareto</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {serviceRanking.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-slate-500">
                          Belum ada transaksi valid pada periode dan cabang ini.
                        </TableCell>
                      </TableRow>
                    ) : (
                      serviceRanking.slice(0, 40).map((row, idx) => (
                        <TableRow key={row.serviceName}>
                          <TableCell className="text-center font-bold text-slate-500">
                            {idx + 1}
                          </TableCell>
                          <TableCell className="font-bold text-slate-900">
                            {row.serviceName}
                          </TableCell>
                          <TableCell className="text-right">{row.txCount}</TableCell>
                          <TableCell className="text-right font-semibold">{row.totalQty}</TableCell>
                          <TableCell className="text-right font-extrabold text-slate-900">
                            {formatRp(row.totalRevenue)}
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold text-slate-700">
                            {row.revenueSharePct}%
                          </TableCell>
                          <TableCell className="text-right text-xs font-mono text-slate-600">
                            {row.cumulativeSharePct}%
                          </TableCell>
                          <TableCell className="text-center">
                            {row.isParetoTop80 ? (
                              <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                                Top 80% Pareto
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-slate-500">
                                Ekor 20%
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* Peak vs Off-Peak Heatmap */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <Flame className="h-4 w-4 text-orange-600" />
                Peta Jam Sibuk & Hari Ramai (Peak vs Off-Peak — WIB)
              </CardTitle>
              <CardDescription>
                Semakin gelap warna biru, semakin tinggi volume order masuk pada blok jam tersebut. Cocok untuk atur jadwal shift kasir & promo jam sepi.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-sm border-separate border-spacing-1.5 min-w-[640px]">
                <thead>
                  <tr>
                    <th className="text-left text-xs font-extrabold uppercase text-slate-500 p-2 w-28">
                      Hari
                    </th>
                    {TIME_BLOCKS.map((b) => (
                      <th
                        key={b.key}
                        className="text-center text-xs font-extrabold uppercase text-slate-600 p-2"
                      >
                        <div>{b.label}</div>
                        <div className="text-[11px] font-normal text-slate-400">{b.rangeLabel} WIB</div>
                      </th>
                    ))}
                    <th className="text-right text-xs font-extrabold uppercase text-slate-500 p-2 w-32">
                      Total Hari
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {heatmap.rows.map((row) => (
                    <tr key={row.dow}>
                      <td className="font-extrabold text-slate-800 p-2">{row.dayLabel}</td>
                      {TIME_BLOCKS.map((b) => {
                        const cell = row.blocks[b.key];
                        return (
                          <td
                            key={b.key}
                            className={`rounded-xl border p-2.5 text-center transition-colors ${getHeatCellClass(
                              cell.orderCount
                            )}`}
                          >
                            <div className="text-base font-black">{cell.orderCount} order</div>
                            <div className="text-[11px] opacity-90">
                              {cell.revenue > 0 ? formatRp(cell.revenue) : '-'}
                            </div>
                          </td>
                        );
                      })}
                      <td className="text-right p-2">
                        <div className="font-extrabold text-slate-900">{row.totalOrders} order</div>
                        <div className="text-xs text-slate-500">{formatRp(row.totalRevenue)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>

          {/* Dead Services Card */}
          <Card className="border-amber-200">
            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-extrabold flex items-center gap-2 text-amber-950">
                  <TrendingDown className="h-4 w-4 text-amber-600" />
                  Layanan Tanpa Transaksi (Dead Services) — {deadServices.length} layanan
                </CardTitle>
                <CardDescription>
                  Layanan aktif yang sama sekali belum dipesan dalam {deadDaysWindow} hari terakhir.
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={deadDaysWindow === 30 ? 'default' : 'outline'}
                  onClick={() => setDeadDaysWindow(30)}
                  className="h-8 text-xs font-bold"
                >
                  30 Hari
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={deadDaysWindow === 60 ? 'default' : 'outline'}
                  onClick={() => setDeadDaysWindow(60)}
                  className="h-8 text-xs font-bold"
                >
                  60 Hari
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {deadServices.length === 0 ? (
                <p className="text-sm text-emerald-700 font-semibold">
                  Semua layanan aktif pernah terjual dalam {deadDaysWindow} hari terakhir!
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
                  {deadServices.slice(0, 60).map((ds) => (
                    <div
                      key={ds.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900 truncate">{ds.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {ds.category} • {formatRp(ds.price)}
                        </p>
                      </div>
                      <Badge variant="outline" className="font-mono text-[10px] shrink-0">
                        {getBranchCodeByStore(ds.storeId)}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              {deadServices.length > 60 && (
                <p className="text-xs text-slate-500 mt-2">
                  Menampilkan 60 dari {deadServices.length} layanan tanpa transaksi. Gunakan filter cabang di atas untuk melihat rincian per outlet.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CRM PELANGGAN & RADAR PELANGGAN HILANG                         */}
      {/* ===================================================================== */}
      {activeTab === 'crm' && (
        <div className="space-y-5">
          {/* New vs Repeat Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="border-sky-200 bg-sky-50/40">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-sky-800">
                    Pelanggan Baru ({bounds.label})
                  </p>
                  <p className="text-2xl font-black text-sky-950 mt-1">
                    {crmData.newCustomersCount} orang
                  </p>
                  <p className="text-xs font-semibold text-sky-800 mt-0.5">
                    Kontribusi Omzet: {formatRp(crmData.newCustomersRevenue)}
                  </p>
                </div>
                <Users className="h-9 w-9 text-sky-500 opacity-80" />
              </CardContent>
            </Card>
            <Card className="border-emerald-200 bg-emerald-50/40">
              <CardContent className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-extrabold uppercase text-emerald-800">
                    Pelanggan Repeat / Langganan
                  </p>
                  <p className="text-2xl font-black text-emerald-950 mt-1">
                    {crmData.repeatCustomersCount} orang
                  </p>
                  <p className="text-xs font-semibold text-emerald-800 mt-0.5">
                    Kontribusi Omzet: {formatRp(crmData.repeatCustomersRevenue)}
                  </p>
                </div>
                <UserCheck className="h-9 w-9 text-emerald-600 opacity-80" />
              </CardContent>
            </Card>
          </div>

          {/* Editable WA Follow-Up Template */}
          <Card className="border-slate-200">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <MessageCircle className="h-4 w-4 text-emerald-600" />
                Template Pesan Follow-Up WA (Default Owner)
              </CardTitle>
              <CardDescription>
                Gunakan variabel <code>{'{nama}'}</code>, <code>{'{cabang}'}</code>, dan{' '}
                <code>{'{hari}'}</code> agar pesan otomatis personal saat tombol Follow-up WA diklik.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea
                rows={3}
                value={activeWaTemplate}
                onChange={(e) => setTemplateDraft(e.target.value)}
                className="text-sm"
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={handleSaveWaTemplate}
                  disabled={savingTemplate || templateDraft === null}
                  className="h-9 font-bold bg-emerald-600 hover:bg-emerald-700"
                >
                  <Save className="h-4 w-4 mr-1.5" />
                  {savingTemplate ? 'Menyimpan...' : 'Simpan Template WA'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Churn Alert Radar */}
          <Card className="border-rose-200">
            <CardHeader className="pb-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <CardTitle className="text-base font-extrabold text-rose-950 flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-rose-600" />
                  Radar Pelanggan Hilang (Churn Alert) — {crmData.churnRadar.length} pelanggan
                </CardTitle>
                <CardDescription>
                  Pelanggan loyal yang sudah lama tidak kembali. Hubungi 1-klik lewat WA lalu tandai agar tidak double follow-up.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <Label className="text-xs font-bold text-slate-600">Min. Order:</Label>
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    value={minChurnOrders}
                    onChange={(e) => setMinChurnOrders(Math.max(1, Number(e.target.value) || 1))}
                    className="h-8 w-16 text-xs font-bold text-center"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <Label className="text-xs font-bold text-slate-600">Tidak Datang ≥:</Label>
                  {[14, 21, 30].map((days) => (
                    <Button
                      key={days}
                      type="button"
                      size="sm"
                      variant={churnDaysThreshold === days ? 'default' : 'outline'}
                      onClick={() => setChurnDaysThreshold(days)}
                      className="h-8 px-2.5 text-xs font-bold"
                    >
                      {days} Hari
                    </Button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-rose-50/70">
                      <TableHead>Pelanggan</TableHead>
                      <TableHead>Cabang</TableHead>
                      <TableHead className="text-right">Order</TableHead>
                      <TableHead className="text-right">Total Belanja</TableHead>
                      <TableHead>Terakhir Datang</TableHead>
                      <TableHead>Status Follow-Up</TableHead>
                      <TableHead className="text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {crmData.churnRadar.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8 text-slate-500">
                          Tidak ada pelanggan dengan kriteria ≥ {minChurnOrders} order & tidak datang ≥{' '}
                          {churnDaysThreshold} hari.
                        </TableCell>
                      </TableRow>
                    ) : (
                      crmData.churnRadar.slice(0, 50).map((cust) => (
                        <TableRow key={cust.customerKey}>
                          <TableCell>
                            <p className="font-extrabold text-slate-900">{cust.customerName}</p>
                            <p className="text-xs text-slate-500 font-mono">{cust.customerPhone}</p>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono text-xs">
                              {getBranchCodeByStore(cust.lastStoreId)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-bold">{cust.totalOrders}x</TableCell>
                          <TableCell className="text-right font-extrabold text-slate-900">
                            {formatRp(cust.totalSpend)}
                          </TableCell>
                          <TableCell>
                            <p className="text-xs font-semibold text-slate-700">
                              {formatDateIndoShort(cust.lastOrderAt.slice(0, 10))}
                            </p>
                            <Badge className="bg-rose-100 text-rose-900 border border-rose-300 text-[10px] font-bold mt-0.5">
                              {cust.daysSinceLastOrder} hari lalu
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {cust.lastContactedAt ? (
                              <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-bold">
                                <CheckCircle2 className="h-3 w-3 mr-1" />
                                Dihubungi {formatDateIndoShort(cust.lastContactedAt.slice(0, 10))}
                              </Badge>
                            ) : (
                              <span className="text-xs text-slate-400">Belum dihubungi</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => handleOpenWaFollowup(cust)}
                                className="h-8 px-2.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                <MessageCircle className="h-3.5 w-3.5 mr-1" />
                                Follow-up WA
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setFollowupTarget(cust);
                                  setFollowupNote('');
                                }}
                                className="h-8 px-2.5 text-xs font-bold"
                              >
                                Tandai Dihubungi
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* Top VIP Customers Table */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-extrabold">
                Top Pelanggan VIP ({bounds.label})
              </CardTitle>
              <CardDescription>
                Diurutkan berdasarkan Total Belanja tertinggi pada periode aktif.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-50">
                      <TableHead className="w-12 text-center">#</TableHead>
                      <TableHead>Pelanggan</TableHead>
                      <TableHead>Cabang</TableHead>
                      <TableHead className="text-right">Frekuensi</TableHead>
                      <TableHead className="text-right">Total Belanja</TableHead>
                      <TableHead className="text-right">Rata-rata / Order</TableHead>
                      <TableHead className="text-right">Siklus Datang</TableHead>
                      <TableHead>Terakhir Order</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {crmData.vipCustomers.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-slate-500">
                          Belum ada data pelanggan pada periode ini.
                        </TableCell>
                      </TableRow>
                    ) : (
                      crmData.vipCustomers.slice(0, 30).map((vip, idx) => (
                        <TableRow key={vip.customerKey}>
                          <TableCell className="text-center font-bold text-slate-500">
                            {idx + 1}
                          </TableCell>
                          <TableCell>
                            <p className="font-extrabold text-slate-900">{vip.customerName}</p>
                            <p className="text-xs text-slate-500 font-mono">{vip.customerPhone}</p>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono text-xs">
                              {getBranchCodeByStore(vip.lastStoreId)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-bold">{vip.totalOrders}x</TableCell>
                          <TableCell className="text-right font-extrabold text-blue-700">
                            {formatRp(vip.totalSpend)}
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold">
                            {formatRp(vip.aov)}
                          </TableCell>
                          <TableCell className="text-right text-xs text-slate-600">
                            {vip.avgCycleDays !== null ? `${vip.avgCycleDays} hari` : '-'}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {formatDateIndoShort(vip.lastOrderAt.slice(0, 10))}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: FORECASTING PENDAPATAN & TARGET BEP                            */}
      {/* ===================================================================== */}
      {activeTab === 'forecast' && (
        <div className="space-y-5">
          {/* Transparent history note */}
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-900 flex items-center gap-2">
            <Clock className="h-4 w-4 text-blue-600 shrink-0" />
            <span>{forecast.historyNote}</span>
          </div>

          {/* Current Month Weighted Run-Rate */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-blue-600" />
                Proyeksi Akhir Bulan Berjalan ({forecast.currentMonthKey}) — Weighted Run-Rate
              </CardTitle>
              <CardDescription>
                Membedakan rata-rata harian Hari Kerja (Senin–Kamis) vs Akhir Pekan (Jumat–Minggu) agar proyeksi tidak meleset.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-200 p-3.5 bg-slate-50">
                <p className="text-xs font-bold uppercase text-slate-500">Omzet Aktual Bulan Ini</p>
                <p className="text-xl font-black text-slate-900 mt-1">
                  {formatRp(forecast.currentMonthActualRevenue)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3.5 bg-white">
                <p className="text-xs font-bold uppercase text-slate-500">Rata-rata Hari Kerja (Sen–Kam)</p>
                <p className="text-xl font-black text-slate-800 mt-1">
                  {formatRp(forecast.weekdayAvgDaily)}/hari
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sisa {forecast.remainingWeekdays} hari kerja
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3.5 bg-white">
                <p className="text-xs font-bold uppercase text-slate-500">Rata-rata Akhir Pekan (Jum–Min)</p>
                <p className="text-xl font-black text-indigo-800 mt-1">
                  {formatRp(forecast.weekendAvgDaily)}/hari
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sisa {forecast.remainingWeekends} hari akhir pekan
                </p>
              </div>
              <div className="rounded-xl border-2 border-blue-500 p-3.5 bg-blue-50">
                <p className="text-xs font-extrabold uppercase text-blue-800">Proyeksi Tutup Bulan</p>
                <p className="text-2xl font-black text-blue-900 mt-1">
                  {formatRp(forecast.projectedMonthEndRevenue)}
                </p>
                <p className="text-xs text-blue-700 mt-0.5">Aktual + estimasi sisa bulan</p>
              </div>
            </CardContent>
          </Card>

          {/* Next Month 3 Scenarios */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="border-amber-200 bg-amber-50/40">
              <CardContent className="p-4">
                <Badge className="bg-amber-200 text-amber-950 font-bold mb-2">
                  Skenario Konservatif (-10%)
                </Badge>
                <p className="text-2xl font-black text-amber-950">
                  {formatRp(forecast.nextMonthConservative)}
                </p>
                <p className="text-xs text-amber-800 mt-1">
                  Batas aman arus kas bulan depan jika terjadi penurunan musiman.
                </p>
              </CardContent>
            </Card>
            <Card className="border-blue-300 bg-blue-50/50">
              <CardContent className="p-4">
                <Badge className="bg-blue-600 text-white font-bold mb-2">
                  Skenario Moderat (Baseline)
                </Badge>
                <p className="text-2xl font-black text-blue-950">
                  {formatRp(forecast.nextMonthModerate)}
                </p>
                <p className="text-xs text-blue-800 mt-1">
                  Target realistis berdasarkan tren berjalan bulan ini & historis.
                </p>
              </CardContent>
            </Card>
            <Card className="border-emerald-300 bg-emerald-50/50">
              <CardContent className="p-4">
                <Badge className="bg-emerald-600 text-white font-bold mb-2">
                  Skenario Optimis (+10%)
                </Badge>
                <p className="text-2xl font-black text-emerald-950">
                  {formatRp(forecast.nextMonthOptimistic)}
                </p>
                <p className="text-xs text-emerald-800 mt-1">
                  Target ekspansi bila program follow-up CRM & upsell Express aktif.
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Break-Even Point (BEP) + Temporary Simulation */}
          <Card className="border-slate-200">
            <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base font-extrabold flex items-center gap-2">
                  <Calculator className="h-5 w-5 text-emerald-600" />
                  Target Break-Even Point (BEP) & Simulasi Sementara
                </CardTitle>
                <CardDescription>
                  Otomatis menarik Biaya Tetap (Sewa), OPEX bulan ini, dan rasio HPP/COGS dari database. Anda bisa ubah angka di bawah untuk simulasi tanpa mengubah data DB.
                </CardDescription>
              </div>
              {isSimulating && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSimFixedInput(null);
                    setSimOpexInput(null);
                    setSimCogsPctInput(null);
                  }}
                  className="h-8 text-xs font-bold"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                  Reset ke Data DB
                </Button>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                <div className="space-y-1">
                  <Label className="text-xs font-bold text-slate-700">
                    Biaya Tetap Bulanan / Sewa (Rp)
                  </Label>
                  <Input
                    type="number"
                    min={0}
                    value={simFixedInput ?? String(dbBepBaseline.fixedCost)}
                    onChange={(e) => setSimFixedInput(e.target.value)}
                    className="h-10 font-bold bg-white"
                  />
                  <p className="text-[11px] text-slate-500">
                    Data DB: {formatRp(dbBepBaseline.fixedCost)}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold text-slate-700">
                    Estimasi OPEX Bulanan (Rp)
                  </Label>
                  <Input
                    type="number"
                    min={0}
                    value={simOpexInput ?? String(dbBepBaseline.opexCost)}
                    onChange={(e) => setSimOpexInput(e.target.value)}
                    className="h-10 font-bold bg-white"
                  />
                  <p className="text-[11px] text-slate-500">
                    OPEX tercatat bulan ini: {formatRp(dbBepBaseline.opexCost)}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-bold text-slate-700">
                    Rasio Bahan Habis Pakai / COGS (%)
                  </Label>
                  <Input
                    type="number"
                    min={0}
                    max={80}
                    step="0.5"
                    value={simCogsPctInput ?? String(dbBepBaseline.cogsPct)}
                    onChange={(e) => setSimCogsPctInput(e.target.value)}
                    className="h-10 font-bold bg-white"
                  />
                  <p className="text-[11px] text-slate-500">
                    Otomatis dari DB: {dbBepBaseline.cogsPct}% (Margin Kotor {100 - effectiveCogsPct}%)
                  </p>
                </div>
              </div>

              {forecast.bepMonthlyTarget <= 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  Masukkan angka simulasi Biaya Tetap / OPEX di atas (atau lengkapi Template Biaya Tetap di menu Laporan & Keuangan) untuk menghitung target BEP bulanan.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-slate-200 p-3.5">
                      <p className="text-xs font-bold uppercase text-slate-500">Target Omzet BEP / Bulan</p>
                      <p className="text-xl font-black text-slate-900 mt-1">
                        {formatRp(forecast.bepMonthlyTarget)}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Biaya {formatRp(forecast.monthlyFixedAndOpex)} ÷ {100 - forecast.cogsRatioPct}% margin
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                      <p className="text-xs font-bold uppercase text-emerald-700">Progress BEP Saat Ini</p>
                      <p className="text-2xl font-black text-emerald-900 mt-1">
                        {forecast.bepProgressPct ?? 0}%
                      </p>
                      <p className="text-[11px] text-emerald-700 mt-0.5">
                        {forecast.remainingToBep === 0 ? 'Sudah melampaui titik impas!' : 'Menuju titik impas'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 p-3.5">
                      <p className="text-xs font-bold uppercase text-slate-500">Sisa Menuju BEP</p>
                      <p className="text-xl font-black text-rose-700 mt-1">
                        {formatRp(forecast.remainingToBep)}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Sisa {forecast.remainingDaysInMonth} hari operasional
                      </p>
                    </div>
                    <div className="rounded-xl border-2 border-indigo-400 bg-indigo-50 p-3.5">
                      <p className="text-xs font-extrabold uppercase text-indigo-800">
                        Target Omzet Harian Wajib
                      </p>
                      <p className="text-xl font-black text-indigo-950 mt-1">
                        {formatRp(forecast.requiredDailyRevenueForBep)}/hari
                      </p>
                      <p className="text-[11px] text-indigo-700 mt-0.5">
                        Dari hari ini s/d akhir bulan
                      </p>
                    </div>
                  </div>

                  {/* Visual Progress Bar */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-bold text-slate-600">
                      <span>Aktual: {formatRp(forecast.currentMonthActualRevenue)}</span>
                      <span>BEP: {formatRp(forecast.bepMonthlyTarget)}</span>
                    </div>
                    <div className="w-full h-3.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          (forecast.bepProgressPct || 0) >= 100 ? 'bg-emerald-600' : 'bg-blue-600'
                        }`}
                        style={{ width: `${Math.min(100, forecast.bepProgressPct || 0)}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Modal: Tandai Sudah Dihubungi */}
      <Dialog open={Boolean(followupTarget)} onOpenChange={(o) => !o && setFollowupTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-extrabold">Tandai Sudah Dihubungi</DialogTitle>
            <DialogDescription>
              Catat hasil follow-up WA untuk <b>{followupTarget?.customerName}</b> ({followupTarget?.customerPhone}).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveFollowupLog} className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Catatan Follow-Up (Opsional)</Label>
              <Textarea
                rows={3}
                placeholder="Contoh: Sudah dikirim promo comeback via WA, pelanggan membalas akan antar cucian besok."
                value={followupNote}
                onChange={(e) => setFollowupNote(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFollowupTarget(null)}
                disabled={savingFollowup}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={savingFollowup}
                className="bg-emerald-600 hover:bg-emerald-700 font-bold"
              >
                {savingFollowup ? 'Menyimpan...' : 'Simpan Status Dihubungi'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
};
