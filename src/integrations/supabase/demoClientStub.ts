// Production stub used automatically by Vite when VITE_DEMO_MODE !== 'true'
// so demoClient.ts (and demo seed credentials) are never bundled in production builds.
export function createDemoSupabaseClient(): never {
  throw new Error('Mode demo dinonaktifkan pada lingkungan produksi.');
}
