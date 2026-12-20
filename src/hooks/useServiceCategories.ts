import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { ServiceCategory88 } from '@/types/laundryPro88';
import {
  DEFAULT_SERVICE_CATEGORIES_88,
  isDuplicateCategoryName,
  normalizeCategoryKey,
  resolveDynamicServiceCategoryName,
} from '@/utils/serviceCategories';

export const SERVICE_CATEGORIES_QUERY_KEY = ['service-categories'] as const;

export function useServiceCategories() {
  const query = useQuery({
    queryKey: SERVICE_CATEGORIES_QUERY_KEY,
    queryFn: async (): Promise<ServiceCategory88[]> => {
      try {
        const { data, error } = await (supabase as any)
          .from('service_categories')
          .select('*')
          .order('sort_order', { ascending: true });
        if (error || !Array.isArray(data) || data.length === 0) {
          return DEFAULT_SERVICE_CATEGORIES_88;
        }
        return (data as ServiceCategory88[]).sort(
          (a, b) => Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999)
        );
      } catch {
        return DEFAULT_SERVICE_CATEGORIES_88;
      }
    },
    staleTime: 60 * 1000,
  });

  const categories = query.data || DEFAULT_SERVICE_CATEGORIES_88;
  const activeCategories = categories.filter((c) => c.is_active !== false);

  return {
    ...query,
    categories,
    activeCategories,
  };
}

export function useCreateServiceCategory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: {
      name: string;
      is_product?: boolean;
      skip_production?: boolean;
      existingCategories: ServiceCategory88[];
    }): Promise<ServiceCategory88> => {
      const cleanedName = params.name.trim().replace(/\s+/g, ' ');
      if (!cleanedName) {
        throw new Error('Nama kategori wajib diisi.');
      }
      if (isDuplicateCategoryName(params.existingCategories, cleanedName)) {
        throw new Error(
          `Kategori "${cleanedName}" sudah ada (pengecekan tidak membedakan huruf besar/kecil).`
        );
      }

      const maxSort = params.existingCategories.reduce(
        (max, c) => Math.max(max, Number(c.sort_order || 0)),
        0
      );
      const now = new Date().toISOString();

      const { data, error } = await (supabase as any)
        .from('service_categories')
        .insert({
          name: cleanedName,
          is_product: Boolean(params.is_product),
          skip_production: Boolean(params.skip_production),
          sort_order: maxSort + 1,
          is_active: true,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();

      if (error || !data) {
        throw new Error(error?.message || 'Gagal menambah kategori baru');
      }
      return data as ServiceCategory88;
    },
    onSuccess: (created) => {
      queryClient.setQueryData<ServiceCategory88[]>(SERVICE_CATEGORIES_QUERY_KEY, (prev) => {
        const list = Array.isArray(prev) && prev.length > 0 ? prev : DEFAULT_SERVICE_CATEGORIES_88;
        if (list.some((c) => c.id === created.id)) return list;
        return [...list, created].sort(
          (a, b) => Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999)
        );
      });
      queryClient.invalidateQueries({ queryKey: SERVICE_CATEGORIES_QUERY_KEY });
    },
  });
}

export function useUpdateServiceCategory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: {
      category: ServiceCategory88;
      nextName?: string;
      is_product?: boolean;
      skip_production?: boolean;
      is_active?: boolean;
      sort_order?: number;
      existingCategories: ServiceCategory88[];
    }): Promise<ServiceCategory88> => {
      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      let renamedFrom: string | null = null;
      let renamedTo: string | null = null;

      if (params.nextName !== undefined) {
        const cleaned = params.nextName.trim().replace(/\s+/g, ' ');
        if (!cleaned) throw new Error('Nama kategori tidak boleh kosong.');
        if (isDuplicateCategoryName(params.existingCategories, cleaned, params.category.id)) {
          throw new Error(
            `Kategori "${cleaned}" sudah ada (tidak membedakan huruf besar/kecil).`
          );
        }
        patch.name = cleaned;
        if (cleaned !== params.category.name) {
          renamedFrom = params.category.name;
          renamedTo = cleaned;
        }
      }

      if (typeof params.is_product === 'boolean') patch.is_product = params.is_product;
      if (typeof params.skip_production === 'boolean') patch.skip_production = params.skip_production;
      if (typeof params.is_active === 'boolean') patch.is_active = params.is_active;
      if (typeof params.sort_order === 'number') patch.sort_order = params.sort_order;

      const { data, error } = await (supabase as any)
        .from('service_categories')
        .update(patch)
        .eq('id', params.category.id)
        .select('*')
        .single();

      if (error || !data) {
        throw new Error(error?.message || 'Gagal memperbarui kategori');
      }

      // If renamed or skip_production changed, cascade cleanly across services in this category
      const skipProductionChanged =
        typeof params.skip_production === 'boolean' &&
        params.skip_production !== Boolean(params.category.skip_production);

      if ((renamedFrom && renamedTo) || skipProductionChanged) {
        try {
          const { data: allServices } = await supabase
            .from('services')
            .select('id, store_id, name, category, category_name, service_category_group, item_type, supports_kilo');

          const matchKey = normalizeCategoryKey(renamedFrom || params.category.name);
          const toUpdate = (allServices || []).filter((svc: any) => {
            const resolved = resolveDynamicServiceCategoryName(svc, params.existingCategories);
            return normalizeCategoryKey(resolved) === matchKey;
          });

          for (const svc of toUpdate) {
            const svcPatch: Record<string, unknown> = {};
            if (renamedFrom && renamedTo) {
              svcPatch.category_name = renamedTo;
              svcPatch.service_category_group = renamedTo;
            }
            if (skipProductionChanged && typeof params.skip_production === 'boolean') {
              svcPatch.skip_production = params.skip_production;
              if (params.skip_production) {
                svcPatch.count_ironing = false;
                svcPatch.ironing_group = 'none';
              }
            }
            await supabase
              .from('services')
              .update(svcPatch as any)
              .eq('id', svc.id)
              .eq('store_id', svc.store_id);
          }
        } catch {
          // Non-fatal cascade fallback
        }
      }

      return data as ServiceCategory88;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SERVICE_CATEGORIES_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ['services'] });
      queryClient.invalidateQueries({ queryKey: ['branch-service-counts'] });
    },
  });
}

export function useReorderServiceCategories() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: {
      first: ServiceCategory88;
      second: ServiceCategory88;
    }): Promise<void> => {
      const now = new Date().toISOString();
      const { error: e1 } = await (supabase as any)
        .from('service_categories')
        .update({ sort_order: params.second.sort_order, updated_at: now })
        .eq('id', params.first.id);
      if (e1) throw new Error(e1.message);

      const { error: e2 } = await (supabase as any)
        .from('service_categories')
        .update({ sort_order: params.first.sort_order, updated_at: now })
        .eq('id', params.second.id);
      if (e2) throw new Error(e2.message);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SERVICE_CATEGORIES_QUERY_KEY });
    },
  });
}

export function useDeleteServiceCategory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (params: {
      category: ServiceCategory88;
      existingCategories: ServiceCategory88[];
    }): Promise<void> => {
      // Delete Safeguard: check if ANY service across ALL branches still uses this category
      const { data: allServices } = await supabase
        .from('services')
        .select('id, store_id, name, category, category_name, service_category_group, item_type, supports_kilo, is_active');

      const targetKey = normalizeCategoryKey(params.category.name);
      const usedBy = (allServices || []).filter((svc: any) => {
        if (svc.is_active === false) return false;
        const resolved = resolveDynamicServiceCategoryName(svc, params.existingCategories);
        return normalizeCategoryKey(resolved) === targetKey;
      });

      if (usedBy.length > 0) {
        throw new Error(
          `Kategori "${params.category.name}" masih dipakai oleh ${usedBy.length} layanan. Pindahkan layanan tersebut ke kategori lain dulu atau cukup nonaktifkan kategorinya.`
        );
      }

      const { error } = await (supabase as any)
        .from('service_categories')
        .delete()
        .eq('id', params.category.id);

      if (error) {
        throw new Error(error.message || 'Gagal menghapus kategori');
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: SERVICE_CATEGORIES_QUERY_KEY });
    },
  });
}
