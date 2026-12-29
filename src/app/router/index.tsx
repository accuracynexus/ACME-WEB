import { ReactNode, useContext } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { PortalContext } from '../../modules/auth/session/PortalContext';
import ScrollToTop from '../components/ScrollToTop';
import { PublicLayout, PortalLayout } from '../layouts';
import { LoginPage } from '../../modules/auth/login/LoginPage';
import { FirstAccessPasswordPage } from '../../modules/auth/first-access/FirstAccessPasswordPage';
import { PasswordRecoveryPage } from '../../modules/auth/recovery/PasswordRecoveryPage';
import { HomePage } from '../../modules/public/home/HomePage';
import { AboutPage } from '../../modules/public/about/AboutPage';
import { MarketplacePage } from '../../modules/public/marketplace/MarketplacePage';
import { CartPage } from '../../modules/public/cart/CartPage';
import { ComprasPausadasPage } from '../../modules/public/marketplace/ComprasPausadasPage';
import { COMPRAS_WEB_PAUSADAS } from '../../core/config/comprasWeb';
import { AccountPage } from '../../modules/public/account/AccountPage';
import { BusinessPage } from '../../modules/public/business/BusinessPage';
import { BetasPage } from '../../modules/public/betas/BetasPage';
import { PayPage } from '../../modules/public/pay/PayPage';
import { IzipayDemoPage } from '../../modules/public/pay/IzipayDemoPage';
import { ContactPage } from '../../modules/public/contact/ContactPage';
import { HazteDriverPage } from '../../modules/public/downloads/HazteDriverPage';
import { MyOrdersPage } from '../../modules/public/orders/MyOrdersPage';
import { OrderConfirmationPage } from '../../modules/public/orders/OrderConfirmationPage';
import { TermsPage, PrivacyPage, CookiesPage, RefundsPage, ComplaintsBookPage, DeleteAccountPage } from '../../modules/public/legal/LegalPages';
import { PrivateRoute } from '../../modules/auth/guards/PrivateRoute';
import { AdminDashboardPage } from '../../modules/portal/admin/dashboard/AdminDashboardPage';
import { CommercePage } from '../../modules/portal/admin/commerce/CommercePage';
import { BranchesPage } from '../../modules/portal/admin/branches/BranchesPage';
import { BranchEditorPage } from '../../modules/portal/admin/branches/BranchEditorPage';
import { CategoriesAdminPage } from '../../modules/portal/admin/catalog/CategoriesAdminPage';
import { ModifiersAdminPage } from '../../modules/portal/admin/catalog/ModifiersAdminPage';
import { ProductsAdminPage } from '../../modules/portal/admin/catalog/ProductsAdminPage';
import { ProductEditorPage } from '../../modules/portal/admin/catalog/ProductEditorPage';
import { StaffAdminPage } from '../../modules/portal/admin/staff/StaffAdminPage';
import { OrdersAdminPage } from '../../modules/portal/admin/orders/OrdersAdminPage';
import { OrderDetailAdminPage } from '../../modules/portal/admin/orders/OrderDetailAdminPage';
import { CustomersAdminPage } from '../../modules/portal/admin/customers/CustomersAdminPage';
import { CustomerDetailAdminPage } from '../../modules/portal/admin/customers/CustomerDetailAdminPage';
import { DriversAdminPage } from '../../modules/portal/admin/drivers/DriversAdminPage';
import { DriverDetailAdminPage } from '../../modules/portal/admin/drivers/DriverDetailAdminPage';
import { DriverTrackingPage } from '../../modules/portal/admin/drivers/DriverTrackingPage';
import { PromotionsAdminPage } from '../../modules/portal/admin/promotions/PromotionsAdminPage';
import { PromotionDetailAdminPage } from '../../modules/portal/admin/promotions/PromotionDetailAdminPage';
import { MessagesAdminPage } from '../../modules/portal/admin/messages/MessagesAdminPage';
import { SettlementsAdminPage } from '../../modules/portal/admin/settlements/SettlementsAdminPage';
import { MerchantSettlementDetailPage } from '../../modules/portal/admin/settlements/MerchantSettlementDetailPage';
import { DriverSettlementDetailPage } from '../../modules/portal/admin/settlements/DriverSettlementDetailPage';
import { SystemAdminPage } from '../../modules/portal/admin/system/SystemAdminPage';
import { AppPromosAdminPage } from '../../modules/portal/admin/promos/AppPromosAdminPage';
import { PlatformBusinessesPage } from '../../modules/portal/admin/platform/businesses/PlatformBusinessesPage';
import { PlatformBusinessDetailPage } from '../../modules/portal/admin/platform/businesses/PlatformBusinessDetailPage';
import { SecurityAdminPage } from '../../modules/portal/admin/platform/security/SecurityAdminPage';
import { PlatformUsersPage } from '../../modules/portal/admin/platform/users/PlatformUsersPage';
import { PaymentsAdminPage } from '../../modules/portal/admin/payments/PaymentsAdminPage';
import { YapeReconciliationPage } from '../../modules/portal/admin/yape/YapeReconciliationPage';
import { PricingAdminPage } from '../../modules/portal/admin/pricing/PricingAdminPage';
import { BoletasAdminPage } from '../../modules/portal/admin/boletas/BoletasAdminPage';
import { BranchTurnPage } from '../../modules/portal/admin/branch/BranchTurnPage';
import { BranchLocalStatusPage } from '../../modules/portal/admin/branch/BranchLocalStatusPage';
import { BranchOperationalMenuPage } from '../../modules/portal/admin/branch/BranchOperationalMenuPage';

// El portal viejo usaba :id y el admin usa :orderId.
function LegacyOrderRedirect() {
  const { id } = useParams();
  return <Navigate to={`/portal/admin/orders/${id ?? ''}`} replace />;
}

// Las promociones las publica ACME: la tienda no entra ni con la direccion.
function PromotionsGuard({ children }: { children: ReactNode }) {
  const { permissions } = useContext(PortalContext);
  return permissions.canManagePromotions ? <>{children}</> : <Navigate to="/portal/admin" replace />;
}

export function AppRouter() {
  return (
    <>
      <ScrollToTop />
      <Routes>
      <Route path="/" element={<PublicLayout />}>
        {/* La portada vuelve a ser la presentacion de ACME; para pedir esta
            /pedir ("Pide ahora"). Entre d0f0c15 y este cambio / fue la pagina de
            pedidos por la revision de Izipay. /conoce-acme queda como alias para
            los enlaces que ya se compartieron. */}
        <Route index element={<HomePage />} />
        <Route path="conoce-acme" element={<Navigate to="/" replace />} />
        <Route path="como-funciona" element={<AboutPage />} />
        <Route path="pedir" element={COMPRAS_WEB_PAUSADAS ? <ComprasPausadasPage /> : <MarketplacePage />} />
        <Route path="carrito" element={COMPRAS_WEB_PAUSADAS ? <ComprasPausadasPage /> : <CartPage />} />
        <Route path="mi-cuenta" element={<AccountPage />} />
        <Route path="mis-pedidos" element={<MyOrdersPage />} />
        <Route path="pedido/:orderId" element={<OrderConfirmationPage />} />
        <Route path="terminos-y-condiciones" element={<TermsPage />} />
        <Route path="politica-de-privacidad" element={<PrivacyPage />} />
        <Route path="eliminar-cuenta" element={<DeleteAccountPage />} />
        <Route path="politica-de-cookies" element={<CookiesPage />} />
        <Route path="devoluciones-y-cancelaciones" element={<RefundsPage />} />
        <Route path="libro-de-reclamaciones" element={<ComplaintsBookPage />} />
        <Route path="para-negocios" element={<BusinessPage />} />
        <Route path="hazte-driver" element={<HazteDriverPage />} />
        <Route path="contacto" element={<ContactPage />} />
        <Route path="portal/login" element={<LoginPage />} />
        <Route path="portal/recover-password" element={<PasswordRecoveryPage />} />
      </Route>

      {/* Oculta y fuera de PublicLayout: sin header ni footer, no se llega
          navegando, solo con el link directo. */}
      <Route path="betas" element={<BetasPage />} />

      {/* Pasarela de pago (Izipay o Culqi) para la app movil, que lo abre en una vista web.
          Tambien fuera de PublicLayout: dentro de la app, un header con
          navegacion solo estorba. */}
      <Route path="pagar" element={<PayPage />} />
      {/* Boton de Izipay con monto fijo, para la validacion del sitio. */}
      <Route path="pago-izipay" element={<IzipayDemoPage />} />

      <Route path="portal" element={<PortalLayout />}>
        <Route element={<PrivateRoute />}>
          <Route index element={<Navigate to="admin" replace />} />

          <Route path="admin" element={<AdminDashboardPage />} />
          <Route path="admin/platform/businesses" element={<PlatformBusinessesPage />} />
          <Route path="admin/platform/businesses/:merchantId" element={<PlatformBusinessDetailPage />} />
          <Route path="admin/platform/security" element={<SecurityAdminPage />} />
          <Route path="admin/platform/users" element={<PlatformUsersPage />} />
          <Route path="admin/payments" element={<PaymentsAdminPage />} />
          <Route path="admin/yape" element={<YapeReconciliationPage />} />
          <Route path="admin/pricing" element={<PricingAdminPage />} />
          <Route path="admin/boletas" element={<BoletasAdminPage />} />
          <Route path="admin/turn" element={<BranchTurnPage />} />
          <Route path="admin/commerce" element={<CommercePage />} />
          <Route path="admin/branches" element={<BranchesPage />} />
          <Route path="admin/local-status" element={<BranchLocalStatusPage />} />
          <Route path="admin/operational-menu" element={<BranchOperationalMenuPage />} />
          <Route path="admin/branches/new" element={<BranchEditorPage />} />
          <Route path="admin/branches/:branchId" element={<BranchEditorPage />} />
          <Route path="admin/catalog/categories" element={<CategoriesAdminPage />} />
          <Route path="admin/catalog/modifiers" element={<ModifiersAdminPage />} />
          <Route path="admin/catalog/products" element={<ProductsAdminPage />} />
          <Route path="admin/catalog/products/new" element={<ProductEditorPage />} />
          <Route path="admin/catalog/products/:productId" element={<ProductEditorPage />} />
          <Route path="admin/staff" element={<StaffAdminPage />} />
          <Route path="admin/customers" element={<CustomersAdminPage />} />
          <Route path="admin/customers/:customerId" element={<CustomerDetailAdminPage />} />
          <Route path="admin/drivers" element={<DriversAdminPage />} />
          <Route path="admin/drivers/tracking" element={<DriverTrackingPage />} />
          <Route path="admin/drivers/:driverId" element={<DriverDetailAdminPage />} />
          <Route path="admin/promotions" element={<PromotionsGuard><PromotionsAdminPage /></PromotionsGuard>} />
          <Route path="admin/promotions/:promotionId" element={<PromotionsGuard><PromotionDetailAdminPage /></PromotionsGuard>} />
          <Route path="admin/messages" element={<MessagesAdminPage />} />
          <Route path="admin/messages/:conversationId" element={<MessagesAdminPage />} />
          <Route path="admin/settlements" element={<SettlementsAdminPage />} />
          <Route path="admin/settlements/merchant/:settlementId" element={<MerchantSettlementDetailPage />} />
          <Route path="admin/settlements/driver/:settlementId" element={<DriverSettlementDetailPage />} />
          <Route path="admin/system" element={<SystemAdminPage />} />
          <Route path="admin/app-promos" element={<AppPromosAdminPage />} />
          <Route path="admin/orders" element={<OrdersAdminPage />} />
          <Route path="admin/orders/:orderId" element={<OrderDetailAdminPage />} />

          <Route path="first-access" element={<FirstAccessPasswordPage />} />

          {/* Portal anterior al admin. Sus paginas tenian un mapa de estados
              propio (new/accepted/ready) que no coincide con el enum de la
              base, y la ficha de pedido mostraba el cambio como hecho aunque
              el UPDATE no hubiera persistido. Cualquier enlace viejo que siga
              apuntando aca cae en la pagina que si funciona. */}
          <Route path="dashboard" element={<Navigate to="/portal/admin" replace />} />
          <Route path="orders" element={<Navigate to="/portal/admin/orders" replace />} />
          <Route path="orders/:id" element={<LegacyOrderRedirect />} />
          <Route path="menu" element={<Navigate to="/portal/admin/catalog/products" replace />} />
          <Route path="categories" element={<Navigate to="/portal/admin/catalog/categories" replace />} />
          <Route path="products" element={<Navigate to="/portal/admin/catalog/products" replace />} />
          <Route path="branch-status" element={<Navigate to="/portal/admin/local-status" replace />} />
          <Route path="hours" element={<Navigate to="/portal/admin/branches" replace />} />
          <Route path="staff" element={<Navigate to="/portal/admin/staff" replace />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
