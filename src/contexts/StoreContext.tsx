import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authService } from '@/services/authService';
import { StoreContextType, StoreWithOwnershipInfo } from '@/types/multi-tenant';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from './AuthContext';
import { PageLoading } from '@/components/ui/loading-spinner';

const StoreContext = createContext<StoreContextType | undefined>(undefined);

export const useStore = () => {
  const context = useContext(StoreContext);
  if (context === undefined) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
};

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentStore, setCurrentStore] = useState<StoreWithOwnershipInfo | null>(null);
  const [userStores, setUserStores] = useState<StoreWithOwnershipInfo[]>([]);
  const [archivedAssignedStore, setArchivedAssignedStore] = useState<{
    store_id?: string;
    store_name?: string;
    archived_at?: string | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSwitching, setIsSwitching] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { user, loading: authLoading } = useAuth(); // Get user and auth hydration state from AuthContext

  // Determine isOwner based on current store's ownership, not global user role
  const isOwner = currentStore?.is_owner ?? false;

  // Helper functions for localStorage persistence
  const getPersistedStoreId = (): string | null => {
    try {
      return localStorage.getItem('selected_store_id');
    } catch (error) {
      console.error('Error reading persisted store ID:', error);
      return null;
    }
  };

  const persistStoreId = (storeId: string | null): void => {
    try {
      if (storeId) {
        localStorage.setItem('selected_store_id', storeId);
      } else {
        localStorage.removeItem('selected_store_id');
      }
    } catch (error) {
      console.error('Error persisting store ID:', error);
    }
  };

  const refreshStores = useCallback(async () => {
    try {
      if (!authService.isAuthenticated()) {
        setLoading(false);
        return;
      }

      if (isSwitching) {
        return;
      }

      setLoading(true);
      const stores = (await authService.getUserStores()) || [];
      setUserStores(stores);

      // Prefer active stores for operational currentStore selection
      const activeStores = stores.filter((s) => s.is_active !== false);
      const operationalPool = activeStores.length > 0 ? activeStores : stores;

      if (stores.length === 0 && user && user.role !== 'laundry_owner') {
        const assignedStatus = await authService.getMyAssignedStoreStatus();
        if (assignedStatus?.has_store && assignedStatus.is_active === false) {
          setArchivedAssignedStore({
            store_id: assignedStatus.store_id,
            store_name: assignedStatus.store_name,
            archived_at: assignedStatus.archived_at ?? null,
          });
        } else {
          setArchivedAssignedStore(null);
        }
      } else {
        setArchivedAssignedStore(null);
      }

      // Try to restore previously selected store (must be in operationalPool)
      const persistedStoreId = getPersistedStoreId();
      let targetStore: StoreWithOwnershipInfo | null = null;

      if (persistedStoreId) {
        targetStore = operationalPool.find(s => s.store_id === persistedStoreId) || null;
        if (!targetStore) {
          persistStoreId(null);
        }
      }

      // Auto-select store based on priority:
      // 1. Current store if still active & accessible
      // 2. Persisted store if active & accessible
      // 3. User's primary/default store_id (Cabang Utama) if active & accessible
      // 4. First available active store
      const primaryStore = user?.store_id
        ? operationalPool.find((s) => s.store_id === user.store_id) || null
        : null;

      if (operationalPool.length > 0) {
        setCurrentStore(currentStoreState => {
          const refreshedCurrent = currentStoreState
            ? operationalPool.find(s => s.store_id === currentStoreState.store_id)
            : undefined;
          if (refreshedCurrent) {
            return refreshedCurrent;
          }
          
          if (targetStore) {
            return targetStore;
          }

          if (primaryStore) {
            persistStoreId(primaryStore.store_id);
            return primaryStore;
          }
          
          persistStoreId(operationalPool[0].store_id);
          return operationalPool[0];
        });
      } else {
        // No stores available
        setCurrentStore(null);
        persistStoreId(null);
      }
    } catch (error) {
      console.error('Error fetching stores:', error);
      
      // Check if it's an auth error
      if (error instanceof Error && error.message.includes('not authenticated')) {
        return; // Don't show error toast for auth issues
      }
      
      console.error('Error fetching stores:', error);
      // Note: Removed toast notification to prevent dependency issues
    } finally {
      setLoading(false);
    }
  }, [isSwitching]);

  const switchStore = (storeId: string) => {
    if (isSwitching) {
      return;
    }

    const store = userStores.find((s) => s.store_id === storeId && s.is_active !== false);
    if (store) {
      setIsSwitching(true);

      // Update current store first
      setCurrentStore(store);

      // Then persist to localStorage
      try {
        persistStoreId(store.store_id);
      } catch (error) {
        console.error('Error persisting store ID:', error);
      }

      // Invalidate operational queries so newly selected branch loads fresh data immediately
      try {
        void queryClient.invalidateQueries();
      } catch {
        // ignore
      }

      // Show toast notification
      try {
        toast({
          title: 'Cabang Aktif Berpindah',
          description: `Sekarang aktif di: ${store.store_name}`,
        });
      } catch (error) {
        console.error('Error showing toast:', error);
      }

      // Reset switching flag after a short delay
      setTimeout(() => {
        setIsSwitching(false);
      }, 350);
    } else {
      console.error('Active store not found with ID:', storeId);
    }
  };

  // Listen for user authentication changes (wait for async Supabase Auth hydration first)
  useEffect(() => {
    if (authLoading) {
      return;
    }

    if (user) {
      // User is authenticated, refresh stores
      refreshStores();
    } else {
      // User is signed out, reset store context
      setCurrentStore(null);
      setUserStores([]);
      setArchivedAssignedStore(null);
      setLoading(false);
      persistStoreId(null); // Clear persisted store on logout
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.id]);

  const value: StoreContextType = {
    currentStore,
    userStores,
    archivedAssignedStore,
    isOwner,
    loading,
    switchStore,
    refreshStores,
  };

  // Only show loading screen on initial load, not during store operations
  if (loading && userStores.length === 0 && !currentStore) {
    return <PageLoading text="Memuat toko..." />;
  }

  return (
    <StoreContext.Provider value={value}>
      {children}
    </StoreContext.Provider>
  );
};
