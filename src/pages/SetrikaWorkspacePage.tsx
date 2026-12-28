import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { SetrikaHomeView } from '@/components/setrika/SetrikaHomeView';
import { evaluateUserPermissions } from '@/lib/permissions';

/**
 * Dedicated ironing workspace route (/setrika) for dual-role staff
 * (Kasir / Manager / Delivery with can_iron = true) as well as pure Setrika staff.
 */
export const SetrikaWorkspacePage: React.FC = () => {
  const { user } = useAuth();
  usePageTitle('Setrika & Capaian Saya — Laundry Pro 88');

  const perms = evaluateUserPermissions(user);
  if (!perms.canAccessIroningQueue) {
    return <Navigate to="/home" replace />;
  }

  return <SetrikaHomeView embedded={!perms.isPureSetrika} />;
};

export default SetrikaWorkspacePage;
