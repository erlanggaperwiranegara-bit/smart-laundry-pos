/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

/**
 * Strips demoClient.ts (and any demo credentials/sample data) completely out of
 * production bundles whenever VITE_DEMO_MODE !== 'true'.
 */
function stripDemoClientInProduction(isDemoEnabled: boolean) {
  const stubPath = path.resolve(__dirname, "./src/integrations/supabase/demoClientStub.ts");
  return {
    name: "strip-demo-client-in-production",
    enforce: "pre" as const,
    resolveId(source: string, importer?: string) {
      if (isDemoEnabled) return null;
      if (
        source === "./demoClient" &&
        importer &&
        importer.replace(/\\/g, "/").endsWith("src/integrations/supabase/client.ts")
      ) {
        return stubPath;
      }
      if (source === "@/integrations/supabase/demoClient") {
        return stubPath;
      }
      return null;
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Load env file based on `mode` in the current working directory.
  const env = loadEnv(mode, process.cwd(), '');
  const isDemoEnabled = env.VITE_DEMO_MODE === 'true' && mode !== 'test';

  return {
    server: {
      host: "::",
      port: 8080,
      proxy: {
        // Proxy WhatsApp API requests to avoid CORS issues in development
        '/api/whatsapp': {
          target: env.WHATSAPP_API_URL,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/whatsapp/, '/api'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              // Add basic auth header from environment variables
              const username = env.WHATSAPP_API_USERNAME || 'admin';
              const password = env.WHATSAPP_API_PASSWORD || '';
              const auth = Buffer.from(`${username}:${password}`).toString('base64');
              proxyReq.setHeader('Authorization', `Basic ${auth}`);
            });
          }
        }
      }
    },
    plugins: [
      stripDemoClientInProduction(isDemoEnabled),
      react(),
      mode === 'development' &&
      componentTagger(),
    ].filter(Boolean),
    resolve: {
      dedupe: ["react", "react-dom"],
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      minify: 'terser',
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom'],
            ui: ['@radix-ui/react-dialog', '@radix-ui/react-select', '@radix-ui/react-popover'],
            supabase: ['@supabase/supabase-js'],
            query: ['@tanstack/react-query'],
            utils: ['date-fns', 'clsx', 'tailwind-merge']
          }
        }
      },
      chunkSizeWarningLimit: 1000,
    },
    optimizeDeps: {
      include: ['react', 'react-dom', '@supabase/supabase-js', '@tanstack/react-query', 'recharts']
    },
    // PWA Configuration
    define: {
      __PWA_VERSION__: JSON.stringify(process.env.npm_package_version || '1.0.0'),
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
      setupFiles: ['src/test/setup.ts'],
    },
  };
});
