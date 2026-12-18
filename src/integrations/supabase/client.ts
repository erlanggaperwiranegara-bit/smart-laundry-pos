// Supabase client configured for Laundry Pro 88 POS (Production & Local Demo)
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { createDemoSupabaseClient } from './demoClient';

const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  'https://skehgutsvcfriqyqdudl.supabase.co';

const SUPABASE_PUBLISHABLE_KEY =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  'sb_publishable_7J8uPxskD2nO7MeX4RRqLA_iTK_1LI-';

export const isDemoMode =
  import.meta.env.VITE_DEMO_MODE === 'true' && import.meta.env.MODE !== 'test';

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";

export const supabase = isDemoMode
  ? (createDemoSupabaseClient() as unknown as ReturnType<typeof createClient<Database>>)
  : createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        storage: localStorage,
        persistSession: true,
        autoRefreshToken: true,
      },
    });
