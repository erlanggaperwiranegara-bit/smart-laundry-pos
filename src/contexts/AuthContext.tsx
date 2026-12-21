import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { authService, User } from '@/services/authService';
import { useToast } from '@/hooks/use-toast';
import { ROLE_LABELS, type AppRole } from '@/types/laundryPro88';
import {
  canUserIron,
  resolveActionPermissions,
  resolveHomePermissions,
  type ActionPermissions88,
  type HomePermissions88,
} from '@/utils/homePermissions';

interface AuthContextType {
  user: User | null;
  appRole: AppRole;
  canIron: boolean;
  homePermissions: HomePermissions88;
  actionPermissions: ActionPermissions88;
  clockInAt: string | null;
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (credential: string) => Promise<void>;
  signOut: () => Promise<void>;
  signUp: (
    email: string,
    password: string,
    fullName?: string,
    phone?: string,
    role?: 'staff' | 'laundry_owner',
    storeData?: { name: string; address?: string; phone?: string }
  ) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  switchDemoRole: (role: AppRole, storeId?: string, staffName?: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [clockInAt, setClockInAt] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const requestSeqRef = useRef(0);
  const authActionInFlightRef = useRef(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  useEffect(() => {
    let isMounted = true;
    authService.purgeLegacyStorage();

    const syncSessionProfile = async (nextSession: Session | null, seq: number) => {
      try {
        const profile = await authService.hydrateSession(nextSession);
        if (!isMounted || requestSeqRef.current !== seq) return;
        setSession(profile ? nextSession : null);
        setUser(profile);
      } catch (error) {
        console.error('Error hydrating auth session:', error);
        if (!isMounted || requestSeqRef.current !== seq) return;
        authService.setSessionState(null, null);
        setSession(null);
        setUser(null);
      } finally {
        if (isMounted && requestSeqRef.current === seq) {
          setLoading(false);
        }
      }
    };

    // Subscribe to Supabase Auth state changes first so no event is missed.
    // Async profile lookups are deferred with setTimeout(0) to avoid calling
    // back into the Supabase client synchronously inside onAuthStateChange.
    const {
      data: { subscription },
    } = authService.onAuthStateChange((event, nextSession) => {
      const seq = ++requestSeqRef.current;

      if (event === 'SIGNED_OUT' || !nextSession) {
        authService.setSessionState(null, null);
        authService.purgeLegacyStorage();
        if (isMounted) {
          setSession(null);
          setUser(null);
          setLoading(false);
        }
        if (event === 'SIGNED_OUT') {
          queryClient.clear();
        }
        return;
      }

      if (authActionInFlightRef.current) {
        return;
      }

      setTimeout(() => {
        if (isMounted && requestSeqRef.current === seq && !authActionInFlightRef.current) {
          void syncSessionProfile(nextSession, seq);
        }
      }, 0);
    });

    // Hydrate initial session on mount.
    const initialSeq = ++requestSeqRef.current;
    void authService.getSupabaseSession().then((initialSession) => {
      if (!isMounted || requestSeqRef.current !== initialSeq) return;
      return syncSessionProfile(initialSession, initialSeq);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [queryClient]);

  const signIn = async (email: string, password: string) => {
    authActionInFlightRef.current = true;
    try {
      setLoading(true);
      const authenticatedUser = await authService.signIn(email, password);
      const activeSession = authService.getSession();
      if (authenticatedUser.store_id) {
        try {
          localStorage.setItem('selected_store_id', authenticatedUser.store_id);
        } catch {
          // ignore storage errors
        }
      }
      ++requestSeqRef.current;
      queryClient.clear();
      setSession(activeSession);
      setUser(authenticatedUser);
      setClockInAt(new Date().toISOString());

      const roleKey: AppRole =
        authenticatedUser.app_role ??
        (authenticatedUser.role === 'laundry_owner' ? 'owner' : 'kasir');

      toast({
        title: `Selamat Datang, ${authenticatedUser.full_name || authenticatedUser.email}`,
        description: `Login terverifikasi sebagai ${ROLE_LABELS[roleKey]} • Absen masuk tercatat.`,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Terjadi kesalahan saat login';
      toast({
        title: 'Login Gagal',
        description: errorMessage,
        variant: 'destructive',
      });
      throw error;
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
    }
  };

  const signInWithGoogle = async (credential: string) => {
    authActionInFlightRef.current = true;
    try {
      setLoading(true);
      const authenticatedUser = await authService.signInWithGoogle(credential);
      const activeSession = authService.getSession();
      ++requestSeqRef.current;
      setSession(activeSession);
      setUser(authenticatedUser);

      toast({
        title: 'Success',
        description: 'Signed in with Google!',
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'An error occurred';
      toast({
        title: 'Error',
        description: errorMessage,
        variant: 'destructive',
      });
      throw error;
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
    }
  };

  const signUp = async (
    email: string,
    password: string,
    fullName?: string,
    phone?: string,
    role?: 'staff' | 'laundry_owner',
    storeData?: { name: string; address?: string; phone?: string }
  ) => {
    authActionInFlightRef.current = true;
    try {
      setLoading(true);
      const createdUser = await authService.signUp(
        email,
        password,
        fullName,
        phone,
        role,
        storeData
      );
      const activeSession = authService.getSession();
      ++requestSeqRef.current;
      setSession(activeSession);
      setUser(createdUser);

      toast({
        title: 'Success',
        description:
          role === 'laundry_owner' && storeData
            ? `Account created successfully! Your store "${storeData.name}" has been set up.`
            : 'Account created successfully!',
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'An error occurred';
      toast({
        title: 'Error',
        description: errorMessage,
        variant: 'destructive',
      });
      throw error;
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
    }
  };

  const signOut = async () => {
    try {
      setLoading(true);
      await authService.signOut();
    } catch (error) {
      console.warn('Sign out warning (clearing local session anyway):', error);
    } finally {
      ++requestSeqRef.current;
      setSession(null);
      setUser(null);
      setClockInAt(null);
      queryClient.clear();
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('selected_store_id');
      }
      setLoading(false);
    }

    toast({
      title: 'Berhasil Keluar',
      description: 'Anda sudah keluar dari sesi aplikasi.',
    });
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    try {
      setLoading(true);
      await authService.changePassword(currentPassword, newPassword);

      toast({
        title: 'Berhasil',
        description: 'Password berhasil diubah!',
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Terjadi kesalahan';
      toast({
        title: 'Error',
        description: errorMessage,
        variant: 'destructive',
      });
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const switchDemoRole = async (nextRole: AppRole, storeId?: string, staffName?: string) => {
    authActionInFlightRef.current = true;
    try {
      setLoading(true);
      if (storeId) {
        try {
          localStorage.setItem('selected_store_id', storeId);
        } catch {
          // ignore
        }
      }
      const nextUser = await authService.switchDemoRole(nextRole, storeId, staffName);
      const activeSession = authService.getSession();
      ++requestSeqRef.current;
      queryClient.clear();
      setSession(activeSession);
      setUser(nextUser);
      setClockInAt(new Date().toISOString());

      toast({
        title: `Shift Dimulai — ${ROLE_LABELS[nextRole]}`,
        description: `Absen masuk tercatat untuk ${nextUser.full_name || nextUser.email}`,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Gagal berpindah peran';
      toast({
        title: 'Error',
        description: errorMessage,
        variant: 'destructive',
      });
    } finally {
      authActionInFlightRef.current = false;
      setLoading(false);
    }
  };

  const resolvedAppRole: AppRole =
    user?.app_role ?? (user?.role === 'laundry_owner' ? 'owner' : 'kasir');
  const resolvedCanIron = canUserIron(user, resolvedAppRole);
  const resolvedHomePermissions = resolveHomePermissions(resolvedAppRole, user?.home_permissions);
  const resolvedActionPermissions = resolveActionPermissions(
    resolvedAppRole,
    user?.action_permissions
  );

  const value: AuthContextType = {
    user,
    appRole: resolvedAppRole,
    canIron: resolvedCanIron,
    homePermissions: resolvedHomePermissions,
    actionPermissions: resolvedActionPermissions,
    clockInAt,
    session,
    loading,
    signIn,
    signInWithGoogle,
    signOut,
    signUp,
    changePassword,
    switchDemoRole,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
