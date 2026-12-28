import React from 'react';
import { RoleGuard } from '@/components/auth/RoleGuard';
import type { PermissionCapabilityKey } from '@/lib/permissions';

interface OwnerRouteProps {
  children: React.ReactNode;
  allowManager?: boolean;
  allowServiceAvailabilityToggle?: boolean;
  require?: PermissionCapabilityKey | PermissionCapabilityKey[];
}

/**
 * Backward-compatible wrapper delegating to centralized `RoleGuard` + `src/lib/permissions.ts`.
 */
export const OwnerRoute: React.FC<OwnerRouteProps> = ({
  children,
  allowManager = false,
  allowServiceAvailabilityToggle = false,
  require,
}) => {
  if (require) {
    return <RoleGuard require={require}>{children}</RoleGuard>;
  }
  if (allowServiceAvailabilityToggle) {
    return <RoleGuard require="canAccessServices">{children}</RoleGuard>;
  }
  if (allowManager) {
    return <RoleGuard>{children}</RoleGuard>;
  }
  return <RoleGuard require="isOwner">{children}</RoleGuard>;
};
