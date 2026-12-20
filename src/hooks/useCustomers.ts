import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useStore } from '@/contexts/StoreContext';
import { useToast } from '@/hooks/use-toast';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { offlineDb } from '@/lib/offlineDb';
import { validateCustomerPhonePOS } from '@/utils/instantOrder';
import { normalizeIndonesianPhone } from '@/utils/excelImport';

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  store_id?: string;
  created_at: string;
  updated_at: string;
}

const filterCachedCustomers = (customers: Customer[], query: string): Customer[] => {
  const q = query.toLowerCase();
  const qDigits = normalizeIndonesianPhone(query);
  return customers.filter((c) => {
    if (c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)) return true;
    if (qDigits && qDigits.length >= 4) {
      const cDigits = normalizeIndonesianPhone(c.phone);
      return cDigits.includes(qDigits);
    }
    return false;
  });
};

export const useCustomers = () => {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const { currentStore } = useStore();
  const { toast } = useToast();
  const isOnline = useOnlineStatus();

  // Background write-through: whenever a store is selected and we're
  // online, refresh the full customer-list cache for that store so
  // searchCustomers has something to fall back on once offline. Also
  // re-runs when connectivity itself returns (not just on store change) -
  // otherwise a store that loaded while already offline, or a session
  // that regains connectivity without switching stores, would never get a
  // fresh cache.
  useEffect(() => {
    const storeId = currentStore?.store_id;
    if (!storeId || !isOnline) return;

    (async () => {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('store_id', storeId)
        .order('created_at', { ascending: false });

      if (!error && data) {
        await offlineDb.cachedCustomers.put({ storeId, customers: data, cachedAt: Date.now() });
      }
    })();
  }, [currentStore?.store_id, isOnline]);

  const searchCustomers = async (query: string) => {
    if (!currentStore) {
      toast({
        title: "Error",
        description: "No store selected",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    try {
      if (!navigator.onLine) {
        const cached = await offlineDb.cachedCustomers.get(currentStore.store_id);
        setCustomers(filterCachedCustomers(cached?.customers ?? [], query));
        return;
      }

      const normalizedQueryPhone = normalizeIndonesianPhone(query);
      const orClauses = [`name.ilike.%${query}%`, `phone.ilike.%${query}%`];
      if (normalizedQueryPhone && normalizedQueryPhone !== query.trim()) {
        orClauses.push(`phone.ilike.%${normalizedQueryPhone}%`);
        if (normalizedQueryPhone.startsWith('0')) {
          orClauses.push(`phone.ilike.%62${normalizedQueryPhone.slice(1)}%`);
        }
      }

      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('store_id', currentStore.store_id)
        .or(orClauses.join(','))
        .order('created_at', { ascending: false });

      if (error) throw error;
      setCustomers(data || []);
    } catch (error) {
      console.error('Error searching customers:', error);
      let cacheFallbackSucceeded = false;
      try {
        const cached = await offlineDb.cachedCustomers.get(currentStore.store_id);
        setCustomers(filterCachedCustomers(cached?.customers ?? [], query));
        cacheFallbackSucceeded = true;
      } catch {
        // no cache available either - fall through to the error toast below
      }
      // Don't show a destructive "failed" toast when the cache fallback
      // just displayed valid (if possibly stale) results - showing both
      // at once told the user their search worked and failed simultaneously.
      if (!cacheFallbackSucceeded) {
        toast({
          title: "Error",
          description: "Failed to search customers",
          variant: "destructive",
        });
      }
    } finally {
      setLoading(false);
    }
  };

  const addCustomer = async (customerData: Omit<Customer, 'id' | 'created_at' | 'updated_at'>) => {
    if (!currentStore) {
      toast({
        title: "Error",
        description: "No store selected",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    try {
      const cleanedName = String(customerData.name || '').trim();
      if (!cleanedName) {
        throw new Error('Nama pelanggan wajib diisi.');
      }

      const phoneCheck = validateCustomerPhonePOS(customerData.phone || '');
      if (!phoneCheck.valid) {
        throw new Error(phoneCheck.error || 'No. WhatsApp tidak valid.');
      }

      // Check existing customer with same normalized phone in this branch to avoid duplicates
      const candidatePhones = Array.from(
        new Set([phoneCheck.normalized, phoneCheck.waDigits, `+${phoneCheck.waDigits}`])
      );
      const { data: existingList } = await supabase
        .from('customers')
        .select('*')
        .eq('store_id', currentStore.store_id)
        .in('phone', candidatePhones)
        .limit(1);

      if (existingList && existingList.length > 0) {
        toast({
          title: 'Pelanggan Sudah Terdaftar',
          description: `Data pelanggan ${existingList[0].name} (${existingList[0].phone}) langsung digunakan agar tidak duplikat.`,
        });
        return existingList[0];
      }

      const { data, error } = await supabase
        .from('customers')
        .insert([{
          ...customerData,
          name: cleanedName,
          phone: phoneCheck.normalized,
          store_id: currentStore.store_id,
        }])
        .select()
        .single();

      if (error) throw error;
      
      toast({
        title: "Berhasil",
        description: "Pelanggan berhasil ditambahkan",
      });
      
      return data;
    } catch (error: any) {
      console.error('Error adding customer:', error);
      toast({
        title: "Error",
        description: error.message || "Failed to add customer",
        variant: "destructive",
      });
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const getCustomerByPhone = async (phone: string) => {
    if (!currentStore) return null;
    
    try {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('phone', phone)
        .eq('store_id', currentStore.store_id)
        .maybeSingle();

      if (error) throw error;
      return data;
    } catch (error) {
      console.error('Error getting customer by phone:', error);
      return null;
    }
  };

  const getAllCustomers = async () => {
    if (!currentStore) {
      toast({
        title: "Error",
        description: "No store selected",
        variant: "destructive",
      });
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('customers')
        .select('*')
        .eq('store_id', currentStore.store_id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setCustomers(data || []);
    } catch (error) {
      console.error('Error fetching customers:', error);
      toast({
        title: "Error",
        description: "Failed to fetch customers",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return {
    customers,
    loading,
    searchCustomers,
    addCustomer,
    getCustomerByPhone,
    getAllCustomers,
  };
};