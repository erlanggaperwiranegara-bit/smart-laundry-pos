import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Index from "./pages/Index";
import { HomePage } from "./pages/HomePage";
import { OrderHistory } from "./pages/OrderHistoryOptimized";
import { Login } from "./pages/Login";
import { SmartHomePage } from "./pages/SmartHomePage";
import NotFound from "./pages/NotFound";
import { StoreManagementPage } from "./pages/StoreManagementPage";
import ServiceManagement from "./pages/ServiceManagement";
import { ExpensesPage } from "./pages/ExpensesPage";
import { AuthProvider } from "./contexts/AuthContext";
import { StoreProvider } from "./contexts/StoreContext";
import { ThermalPrinterProvider } from "./contexts/ThermalPrinterContext";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { RoleGuard } from "./components/auth/RoleGuard";
import { ProtectedRedirect } from "./components/auth/ProtectedRedirect";
import { AppLayout } from "./components/layout/AppLayout";
import { AndroidBackButtonHandler } from "./components/layout/AndroidBackButtonHandler";
import { NativeSplashScreenHider } from "./components/layout/NativeSplashScreenHider";
import { queryClient } from "./lib/queryClient";
import { useOfflineOrderSync } from "./hooks/useOfflineOrderSync";
import { PublicReceiptPage } from "./pages/PublicReceiptPage";
import { PWAManagementPage } from "./pages/PWAManagementPage";
import { CustomersPage } from "./pages/CustomersPage";
import { WhatsAppBroadcastPage } from "./pages/WhatsAppBroadcastPage";
import { RevenueReportPage } from "./pages/RevenueReportPage";
import { EmployeesPage } from "./pages/EmployeesPage";
import { WarehousePage } from "./pages/WarehousePage";
import { IroningPerformancePage } from "./pages/IroningPerformancePage";
import { SetrikaWorkspacePage } from "./pages/SetrikaWorkspacePage";
import { AuditLogsPage } from "./pages/AuditLogsPage";
import { KasbonPage } from "./pages/KasbonPage";
import { AnalyticsCrmForecastPage } from "./pages/AnalyticsCrmForecastPage";
import { BankQrisReconciliationPage } from "./pages/BankQrisReconciliationPage";

// Mounted once for the app's lifetime: wires the unified offline-sync
// trigger set (online event, focus/visibility, foreground poll) so queued
// orders sync automatically without any per-page setup.
const OfflineSyncEngine = () => {
  useOfflineOrderSync();
  return null;
};

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <NativeSplashScreenHider />
      <OfflineSyncEngine />
      <Toaster />
      <Sonner
        position="top-center"
        richColors
        closeButton
        toastOptions={{
          style: {
            minWidth: '320px',
            maxWidth: '500px',
            width: '90vw',
            padding: '16px',
            fontSize: '16px',
            borderRadius: '12px',
          },
        }}
      />
      <BrowserRouter>
        <AndroidBackButtonHandler />
        <AuthProvider>
          <StoreProvider>
            <ThermalPrinterProvider>
              <Routes>
                {/* Public Routes */}
                <Route path="/" element={<SmartHomePage />} />
                <Route path="/login" element={<Login />} />
                <Route path="/receipt/:orderId" element={<PublicReceiptPage />} />
                <Route path="/install" element={<PWAManagementPage />} />
                
                {/* Protected Routes */}
                <Route 
                  path="/home" 
                  element={
                    <ProtectedRoute>
                      <AppLayout>
                        <HomePage />
                      </AppLayout>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/pos" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessPOS">
                        <AppLayout>
                          <Index />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/order-history" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessOrderHistory">
                        <AppLayout>
                          <OrderHistory />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/customers" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessCustomers">
                        <AppLayout>
                          <CustomersPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/services" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessServices">
                        <AppLayout>
                          <ServiceManagement />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/warehouse" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessWarehouse">
                        <AppLayout>
                          <WarehousePage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/setrika" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessIroningQueue">
                        <AppLayout>
                          <SetrikaWorkspacePage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/ironing-performance" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessIroningPerformance">
                        <AppLayout>
                          <IroningPerformancePage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/stores" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canManageMasterData">
                        <AppLayout>
                          <StoreManagementPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/whatsapp-broadcast" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canManageMasterData">
                        <AppLayout>
                          <WhatsAppBroadcastPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/revenue-report" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessOwnerReports">
                        <AppLayout>
                          <RevenueReportPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/employees" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canManageMasterData">
                        <AppLayout>
                          <EmployeesPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/audit-logs" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canManageMasterData">
                        <AppLayout>
                          <AuditLogsPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/expenses" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessExpenses">
                        <AppLayout>
                          <ExpensesPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/kasbon" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessKasbon">
                        <AppLayout>
                          <KasbonPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/analytics" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canAccessOwnerReports">
                        <AppLayout>
                          <AnalyticsCrmForecastPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                <Route 
                  path="/reconciliation" 
                  element={
                    <ProtectedRoute>
                      <RoleGuard require="canSubmitCustomDeposit">
                        <AppLayout>
                          <BankQrisReconciliationPage />
                        </AppLayout>
                      </RoleGuard>
                    </ProtectedRoute>
                  } 
                />
                {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
                <Route path="*" element={<ProtectedRedirect />} />
              </Routes>
            </ThermalPrinterProvider>
          </StoreProvider>
        </AuthProvider>
      </BrowserRouter>
      {/* ReactQueryDevtools disabled - uncomment for development debugging */}
      {/* {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} />
      )} */}
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
