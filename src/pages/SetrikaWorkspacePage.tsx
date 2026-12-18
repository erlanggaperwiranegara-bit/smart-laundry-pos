import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { SetrikaHomeView } from '@/components/setrika/SetrikaHomeView';

/**
 * Dedicated ironing workspace route (/setrika) for dual-role staff
 * (Kasir / Manager with can_iron = true) as well as pure Setrika staff.
 */
export const SetrikaWorkspacePage: React.FC = () => {
  const { canIron, appRole } = useAuth();
  usePageTitle('Setrika & Capaian Saya — Laundry Pro 88');

  if (!canIron) {
    return <Navigate to="/home" replace />;
  }

  const isPureSetrika = appRole === 'setrika' || appRole === 'operator';
  return <SetrikaHomeView embedded={!isPureSetrika} />;
};

export default SetrikaWorkspacePage;
