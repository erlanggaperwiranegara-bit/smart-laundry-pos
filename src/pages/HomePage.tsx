import React from 'react';
import { usePageTitle } from '@/hooks/usePageTitle';
import { useAuth } from '@/contexts/AuthContext';
import { OwnerManagerDashboard } from '@/components/dashboard/OwnerManagerDashboard';
import { KasirHomeView } from '@/components/kasir/KasirHomeView';
import { SetrikaHomeView } from '@/components/setrika/SetrikaHomeView';
import { DeliveryHomeView } from '@/components/delivery/DeliveryHomeView';
import { isAdminOrManagerRole, ROLE_LABELS } from '@/types/laundryPro88';

/**
 * Role-routed workspace entry (/home):
 * Each operational role lands directly on its clean, tablet-friendly workspace.
 */
export const HomePage: React.FC = () => {
  const { appRole } = useAuth();
  usePageTitle(`Beranda ${ROLE_LABELS[appRole]} — Laundry Pro 88`);

  if (isAdminOrManagerRole(appRole)) {
    return <OwnerManagerDashboard />;
  }

  if (appRole === 'operator' || appRole === 'setrika') {
    return <SetrikaHomeView />;
  }

  if (appRole === 'delivery') {
    return <DeliveryHomeView />;
  }

  return <KasirHomeView />;
};
