import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  DEFAULT_ORDER_FORM_CONFIG,
  normalizeOrderFormConfig,
  type OrderFormConfig88,
} from '@/types/laundryPro88';

export function useOrderFormConfig(storeId?: string | null) {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['store-order-form-config', storeId],
    enabled: !!storeId,
    queryFn: async (): Promise<OrderFormConfig88> => {
      if (!storeId) return DEFAULT_ORDER_FORM_CONFIG;
      const { data, error } = await (supabase as any)
        .from('stores')
        .select('order_form_config')
        .eq('id', storeId)
        .maybeSingle();

      if (error || !data) {
        return DEFAULT_ORDER_FORM_CONFIG;
      }
      return normalizeOrderFormConfig(data.order_form_config);
    },
    staleTime: 30_000,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['store-order-form-config'] });
  };

  return {
    config: query.data || DEFAULT_ORDER_FORM_CONFIG,
    isLoading: query.isLoading,
    invalidate,
  };
}
