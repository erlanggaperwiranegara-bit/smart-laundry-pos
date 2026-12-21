import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { isAdminOrManagerRole, isOwnerRole } from '@/types/laundryPro88';

interface OwnerRouteProps {
  children: React.ReactNode;
  allowManager?: boolean;
  allowServiceAvailabilityToggle?: boolean;
}

export const OwnerRoute: React.FC<OwnerRouteProps> = ({
  children,
  allowManager = false,
  allowServiceAvailabilityToggle = false,
}) => {
  const { user, appRole, actionPermissions } = useAuth();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const allowed =
    (allowManager ? isAdminOrManagerRole(appRole) : isOwnerRole(appRole)) ||
    (allowServiceAvailabilityToggle && actionPermissions.can_manage_service_availability);
  if (!allowed) {
    return <Navigate to="/home" replace />;
  }

  return <>{children}</>;
};
