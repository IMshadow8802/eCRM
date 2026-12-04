import { SnackbarProvider } from "notistack";
import { lazy, Suspense } from "react";
import { HelmetProvider } from "react-helmet-async";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { HashLoader } from "react-spinners";
import { AnimatePresence, motion } from "framer-motion";

import ProtectedRoute from "./components/ProtectedRoutes";
import HomeRedirect from "./components/HomeRedirect";
import SectionRedirect from "./components/SectionRedirect";
import RootLayout from "./components/RootLayout";
import SessionMonitor from "./components/SessionMonitor";
import ErrorBoundary from "./components/ErrorBoundary";

// Lazy-loaded components
const Login = lazy(() => import("./pages/auth/Login"));
const Dashboard = lazy(() => import("./components/Dashboard"));
const Task = lazy(() => import("./pages/Task/TaskBoard"));
const Today = lazy(() => import("./pages/Today/Today"));
const NotFound = lazy(() => import("./pages/NotFound"));

// Admin — people/access provisioning that the task workspaces depend on
// (shared invites need Users; project workspaces need Projects + Teams).
const Users = lazy(() => import("./pages/Master/Users"));
const Teams = lazy(() => import("./pages/Master/Teams"));
const Projects = lazy(() => import("./pages/Master/Projects"));
const Groups = lazy(() => import("./pages/Master/Groups"));
const Offices = lazy(() => import("./pages/Master/Offices"));
const AuditLog = lazy(() => import("./pages/Master/AuditLog"));

// Sales module (leads, calls, follow-ups, products)
const Partners = lazy(() => import("./pages/Sales/Partners/Partners"));
const VisitingCards = lazy(() => import("./pages/Sales/VisitingCards/VisitingCards"));
const CallingLists = lazy(() => import("./pages/Sales/CallingLists/CallingLists"));
const CallingListDetail = lazy(() => import("./pages/Sales/CallingLists/ListDetail"));
const DoNotCall = lazy(() => import("./pages/Sales/DoNotCall"));
const SalesLeads = lazy(() => import("./pages/Sales/Leads"));
const LeadDetail = lazy(() => import("./pages/Sales/LeadDetail"));
const SalesFollowUps = lazy(() => import("./pages/Sales/FollowUps"));
const QuotationBuilder = lazy(() => import("./pages/Sales/Quotations/QuotationBuilder"));
const QuotationList = lazy(() => import("./pages/Sales/Quotations/QuotationList"));
const CustomFields = lazy(() => import("./pages/Settings/CustomFields"));
const Lookups = lazy(() => import("./pages/Settings/Lookups"));
const Products = lazy(() => import("./pages/Settings/Products"));
// Shop floor (162–166): price list, walk-ins, footfall, the nightly summary.
const PriceChanges = lazy(() => import("./pages/Settings/PriceChanges"));
const WalkIns = lazy(() => import("./pages/Sales/WalkIns/WalkIns"));
const FloorHelp = lazy(() => import("./pages/Sales/FloorHelp/FloorHelp")); // 171
const FootfallReport = lazy(() => import("./pages/Reports/sales/FootfallReport"));
const FootfallRows = lazy(() => import("./pages/Reports/sales/FootfallRows"));
const Stores = lazy(() => import("./pages/Stores/Stores.jsx"));   // 175 (extension: storeUtils.js once shared the name on a case-blind disk)
const MyCommissions = lazy(() => import("./pages/Sales/Partners/MyCommissions"));   // 168
const DailySummary = lazy(() => import("./pages/Reports/DailySummary"));
// Team reports + the rebuilt sales reports.
const TatReport = lazy(() => import("./pages/Reports/TatReport"));
const AttendanceReport = lazy(() => import("./pages/Reports/AttendanceReport"));
const SalesReport = lazy(() => import("./pages/Reports/sales/SalesReport"));
const SalesRows = lazy(() => import("./pages/Reports/sales/SalesRows"));
const CallingReport = lazy(() => import("./pages/Reports/sales/CallingReport"));
const CallingRows = lazy(() => import("./pages/Reports/sales/CallingRows"));
const CallerPage = lazy(() => import("./pages/Reports/sales/CallerPage"));

// Support / ticketing module (Spec 2)
const Tickets = lazy(() => import("./pages/Support/Tickets"));
const Customers = lazy(() => import("./pages/Support/Customers"));
const TicketDetail = lazy(() => import("./pages/Support/TicketDetail"));
const TicketCategories = lazy(() => import("./pages/Settings/TicketCategories"));
const Priorities = lazy(() => import("./pages/Settings/Priorities"));
const WorkCalendar = lazy(() => import("./pages/Settings/WorkCalendar"));
// Support reports rebuild (sql/183): three summaries + the register every number drills into.
const SupportReport = lazy(() => import("./pages/Reports/support/SupportReport"));
const ComplaintsRegister = lazy(() => import("./pages/Reports/support/ComplaintsRegister"));

export const routesConfig = [
  // Land on the first page the user's menu rights actually grant. This used to
  // be a hardcoded /dashboard, which dumped every user on a page they might
  // have no grant for.
  { path: "/", element: <HomeRedirect /> },
  { path: "/login", element: <Login /> },
  // Section landing redirects — the sidebar parent items (and rail-mode
  // flyout headers) navigate to the bare section path, which would otherwise
  // hit the 404 catch-all. Each goes to its first *granted* child, so a user
  // with Follow-ups but not Leads isn't bounced onto a page they can't see.
  { path: "/sales", element: <SectionRedirect prefix="/sales" fallback="/sales/leads" /> },
  { path: "/support", element: <SectionRedirect prefix="/support" fallback="/support/tickets" /> },
  { path: "/settings", element: <SectionRedirect prefix="/settings" fallback="/settings/custom-fields" /> },
  { path: "/reports", element: <SectionRedirect prefix="/reports" fallback="/reports/sales/team" /> },
  { path: "/admin", element: <SectionRedirect prefix="/admin" fallback="/users" /> },
  { path: "/dashboard/*", element: <ProtectedRoute element={<Dashboard />} /> },
  // My Work is retired (2026-10-11): Today › Mine shows the same open tasks
  // and more. The redirect keeps old links and a stale menu row working.
  { path: "/my-work", element: <Navigate to="/today" replace /> },
  { path: "/today", element: <ProtectedRoute element={<Today />} /> },
  { path: "/tasks/*", element: <ProtectedRoute element={<Task />} /> },
  // Admin — user/team/project provisioning (backend was always live).
  { path: "/users/*", element: <ProtectedRoute element={<Users />} /> },
  { path: "/teams/*", element: <ProtectedRoute element={<Teams />} /> },
  { path: "/projects/*", element: <ProtectedRoute element={<Projects />} /> },
  { path: "/groups/*", element: <ProtectedRoute element={<Groups />} /> },
  { path: "/offices/*", element: <ProtectedRoute element={<Offices />} /> },
  { path: "/audit-log", element: <ProtectedRoute element={<AuditLog />} /> }, // F6, admin (menu 170)
  // Sales module — leads, calls, follow-ups, products, reports.
  // The pipeline board is gone (spec 1). Bookmarks land on the list.
  { path: "/sales/pipeline", element: <Navigate to="/sales/leads" replace /> },
  { path: "/sales/leads", element: <ProtectedRoute element={<SalesLeads />} /> },
  { path: "/sales/partners", element: <ProtectedRoute element={<Partners />} /> },
  { path: "/sales/visiting-cards", element: <ProtectedRoute element={<VisitingCards />} /> },
  { path: "/sales/calling-lists", element: <ProtectedRoute element={<CallingLists />} /> },
  { path: "/sales/calling-lists/:listId", element: <ProtectedRoute element={<CallingListDetail />} /> },
  { path: "/sales/do-not-call", element: <ProtectedRoute element={<DoNotCall />} /> },
  { path: "/sales/leads/:leadId", element: <ProtectedRoute element={<LeadDetail />} /> },
  // Task 17. Lazy on purpose: it's a plain filtered list (no PDF chain in its
  // import graph — QUOTE_STATUS comes from quoteStatus.js, not LeadQuotations),
  // so opening it costs nothing beyond its own chunk.
  { path: "/sales/quotations", element: <ProtectedRoute element={<QuotationList />} /> },
  // Spec 3. Lazy on purpose: this IS the chunk that imports the PDF engine
  // (templates.js -> @react-pdf/renderer), so it costs the rest of the app
  // nothing until a quotation is actually opened.
  { path: "/sales/quotations/:quotationId", element: <ProtectedRoute element={<QuotationBuilder />} /> },
  { path: "/sales/follow-ups", element: <ProtectedRoute element={<SalesFollowUps />} /> },
  { path: "/settings/custom-fields", element: <ProtectedRoute element={<CustomFields />} /> },
  { path: "/settings/lookups", element: <ProtectedRoute element={<Lookups />} /> },
  { path: "/settings/products", element: <ProtectedRoute element={<Products />} /> },
  // Sub-path of Products, so whoever opens Products opens it (canAccessPath).
  { path: "/settings/products/price-changes", element: <ProtectedRoute element={<PriceChanges />} /> },
  { path: "/sales/walk-ins", element: <ProtectedRoute element={<WalkIns />} /> },
  { path: "/sales/commissions", element: <ProtectedRoute element={<MyCommissions />} /> },
  { path: "/sales/floor-help", element: <ProtectedRoute element={<FloorHelp />} /> },
  { path: "/reports/sales/footfall", element: <ProtectedRoute element={<FootfallReport />} /> },
  { path: "/reports/sales/footfall/rows", element: <ProtectedRoute element={<FootfallRows />} /> },
  { path: "/stores", element: <ProtectedRoute element={<Stores />} /> },
  { path: "/reports/sales/daily-summary", element: <ProtectedRoute element={<DailySummary />} /> },
  // Sales reports rebuild. The old spec-4a pages are gone with no redirect (decision 32).
  { path: "/reports/sales/team", element: <ProtectedRoute element={<SalesReport report="team" />} /> },
  { path: "/reports/sales/sources", element: <ProtectedRoute element={<SalesReport report="sources" />} /> },
  { path: "/reports/sales/open", element: <ProtectedRoute element={<SalesReport report="open" />} /> },
  { path: "/reports/sales/lost", element: <ProtectedRoute element={<SalesReport report="lost" />} /> },
  { path: "/reports/sales/calling", element: <ProtectedRoute element={<CallingReport />} /> },
  { path: "/reports/sales/team/rows", element: <ProtectedRoute element={<SalesRows report="team" />} /> },
  { path: "/reports/sales/sources/rows", element: <ProtectedRoute element={<SalesRows report="sources" />} /> },
  { path: "/reports/sales/open/rows", element: <ProtectedRoute element={<SalesRows report="open" />} /> },
  { path: "/reports/sales/lost/rows", element: <ProtectedRoute element={<SalesRows report="lost" />} /> },
  { path: "/reports/sales/calling/rows", element: <ProtectedRoute element={<CallingRows />} /> },
  { path: "/reports/sales/calling/caller/:userId", element: <ProtectedRoute element={<CallerPage />} /> },
  { path: "/reports/sales/won", element: <ProtectedRoute element={<SalesRows report="won" />} /> },
  { path: "/reports/tat", element: <ProtectedRoute element={<TatReport />} /> },
  { path: "/reports/attendance", element: <ProtectedRoute element={<AttendanceReport />} /> },
  // Support / complaints module (spec 2). The stage board is gone; its path
  // redirects so bookmarks and a stale sidebar row land on the list.
  { path: "/support/board", element: <Navigate to="/support/tickets" replace /> },
  { path: "/support/tickets", element: <ProtectedRoute element={<Tickets />} /> },
  { path: "/support/tickets/:ticketId", element: <ProtectedRoute element={<TicketDetail />} /> },
  { path: "/support/customers", element: <ProtectedRoute element={<Customers />} /> },
  { path: "/settings/ticket-categories", element: <ProtectedRoute element={<TicketCategories />} /> },
  { path: "/settings/priorities", element: <ProtectedRoute element={<Priorities />} /> },
  { path: "/settings/work-calendar", element: <ProtectedRoute element={<WorkCalendar />} /> },
  // The old Tickets by Category / Resolution Summary pages are gone with no redirect (183).
  { path: "/reports/support", element: <SectionRedirect prefix="/reports/support" fallback="/reports/support/register" /> },
  { path: "/reports/support/register", element: <ProtectedRoute element={<ComplaintsRegister />} /> },
  { path: "/reports/support/team", element: <ProtectedRoute element={<SupportReport report="team" />} /> },
  { path: "/reports/support/category", element: <ProtectedRoute element={<SupportReport report="category" />} /> },
  { path: "/reports/support/ageing", element: <ProtectedRoute element={<SupportReport report="ageing" />} /> },
];

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
        style={{ height: "100%" }}
      >
        <Routes location={location}>
          {routesConfig.map(({ path, element }, index) => (
            <Route key={index} path={path} element={element} />
          ))}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

const App = () => {
  return (
    <HelmetProvider>
      <BrowserRouter basename="/prdcrm/">
        <SnackbarProvider
          maxSnack={3}
          style={{ maxWidth: "calc(400rem / 15)" }}
          anchorOrigin={{ vertical: "top", horizontal: "center" }}
          dense
          preventDuplicate
          autoHideDuration={3500}
        >
          <SessionMonitor
            options={{
              tokenWarningMinutes: 5,
              autoLogout: true,
              showNetworkNotifications: true,
              debug: false, // flip to true to log token/network state each tick
            }}
          >
            <RootLayout>
              <ErrorBoundary>
                <Suspense
                  fallback={
                    <div style={{ display: "flex", justifyContent: "center", alignItems: "center", minHeight: "50vh" }}>
                      <HashLoader color={"#4F46E5"} loading={true} size={80} />
                    </div>
                  }
                >
                  <AnimatedRoutes />
                </Suspense>
              </ErrorBoundary>
            </RootLayout>
          </SessionMonitor>
        </SnackbarProvider>
      </BrowserRouter>
    </HelmetProvider>
  );
};

export default App;
