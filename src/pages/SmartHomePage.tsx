import { Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { PageLoading } from '@/components/ui/loading-spinner';

/**
 * Root entry point: always lands on the clean Login screen when unauthenticated
 * (no sidebar, no marketing page, no dashboard exposed prior to login), and
 * redirects authenticated staff/owners directly to their role workspace (/home).
 */
export const SmartHomePage = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return <PageLoading text="Memuat Laundry Pro 88..." />;
  }

  return <Navigate to={user ? '/home' : '/login'} replace />;
};
