import React from 'react';
import { ShieldCheck, Briefcase, Calculator, Sparkles, Truck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { isDemoMode } from '@/integrations/supabase/client';
import { ROLE_LABELS, type AppRole } from '@/types/laundryPro88';
import { cn } from '@/lib/utils';

const ROLES: Array<{ role: AppRole; icon: React.ComponentType<{ className?: string }> }> = [
  { role: 'owner', icon: ShieldCheck },
  { role: 'manager', icon: Briefcase },
  { role: 'kasir', icon: Calculator },
  { role: 'setrika', icon: Sparkles },
  { role: 'delivery', icon: Truck },
];

export const DemoRoleSwitcher: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { appRole, switchDemoRole, loading } = useAuth();

  if (!isDemoMode) return null;

  return (
    <div className="flex items-center gap-1 overflow-x-auto py-0.5">
      {!compact && (
        <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 mr-1 whitespace-nowrap">
          Peran Demo:
        </span>
      )}
      {ROLES.map(({ role, icon: Icon }) => {
        const active = appRole === role;
        return (
          <button
            key={role}
            type="button"
            disabled={loading}
            onClick={() => void switchDemoRole(role)}
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-all whitespace-nowrap border',
              active
                ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{ROLE_LABELS[role]}</span>
          </button>
        );
      })}
    </div>
  );
};
