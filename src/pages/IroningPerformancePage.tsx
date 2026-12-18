import React from 'react';
import { Sparkles } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { isOwnerRole } from '@/types/laundryPro88';
import { IroningProductivityReport } from '@/components/reports/IroningProductivityReport';

/**
 * Branch Ironing Performance Monitoring Page (/ironing-performance).
 * - Manager: strictly sees own branch volume data only (order count, kg, pcs, duration) — ZERO financial/omzet info.
 * - Owner: sees all branches (also embedded as a tab inside Laporan & Keuangan).
 */
export const IroningPerformancePage: React.FC = () => {
  const { appRole } = useAuth();
  const isOwner = isOwnerRole(appRole);
  usePageTitle('Kinerja Setrika — Laundry Pro 88');

  return (
    <div className="space-y-4 pb-6">
      <div>
        <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
          <Sparkles className="h-6 w-6 text-purple-600" />
          Pantauan Kinerja Setrika
        </h1>
        <p className="text-sm text-slate-600">
          {isOwner
            ? 'Pantau produktivitas seluruh penyetrika di 4 cabang (Total Kiloan kg, Total Satuan pcs, dan durasi pengerjaan).'
            : 'Pantau produktivitas penyetrika cabang Anda (data volume kg, pcs, jumlah order & durasi — tanpa informasi keuangan).'}
        </p>
      </div>

      <IroningProductivityReport mode={isOwner ? 'owner' : 'manager'} />
    </div>
  );
};

export default IroningPerformancePage;
