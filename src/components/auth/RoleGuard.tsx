import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import {
  canAccessRoute,
  evaluateUserPermissions,
  type PermissionCapabilityKey,
} from '@/lib/permissions';

interface RoleGuardProps {
  children: React.ReactNode;
  /**
   * Required capability key (or list of keys — all must be true).
   * When omitted, automatically validates the current route path against ROUTE_CAPABILITY_MAP.
   */
  require?: PermissionCapabilityKey | PermissionCapabilityKey[];
  redirectTo?: string;
}

/**
 * Centralized route/page guard reading exclusively from `src/lib/permissions.ts`
 * so header/sidebar menus and route access are guaranteed 100% synchronized.
 */
export const RoleGuard: React.FC<RoleGuardProps> = ({
  children,
  require,
  redirectTo = '/home',
}) => {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const perms = evaluateUserPermissions(user);

  let allowed = true;
  if (require) {
    const keys = Array.isArray(require) ? require : [require];
    allowed = keys.every((k) => Boolean(perms[k]));
  } else {
    allowed = canAccessRoute(user, location.pathname);
  }

  if (!allowed) {
    return <Navigate to={redirectTo} replace />;
  }

  return <>{children}</>;
};
