import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { isAdminOrManagerRole, isOwnerRole } from '@/types/laundryPro88';

interface OwnerRouteProps {
  children: React.ReactNode;
  allowManager?: boolean;
}

export const OwnerRoute: React.FC<OwnerRouteProps> = ({
  children,
  allowManager = false,
}) => {
  const { user, appRole } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const allowed = allowManager ? isAdminOrManagerRole(appRole) : isOwnerRole(appRole);
  if (!allowed) {
    return <Navigate to="/home" replace />;
  }

  return <>{children}</>;
};
