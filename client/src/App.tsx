import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import ThemeSync from './layout/ThemeSync';
import PrintContextSync from './layout/PrintContextSync';
import DesktopContextMenu from './layout/DesktopContextMenu';
import { PrintPreviewMount } from './components/printing/PrintPreviewMount';
import WorkspaceLayout from './layout/WorkspaceTabs';
import { Skeleton, ToastProvider } from './components/ui';
import KitPreferences from './components/KitPreferences';
import AppShell from './layout/AppShell';
import ConnectionBanner from './layout/ConnectionBanner';
import Login from './pages/Login';
import SupportSession from './pages/SupportSession';
import PatientsList from './pages/PatientsList';
import AddPatient from './pages/AddPatient';
import EditPatient from './pages/EditPatient';
import TreatmentPlans from './pages/TreatmentPlans';

import RequirePermission from './components/RequirePermission';
import { RouteCrashScreen } from './components/ErrorBoundary';

// F0 (finish plan D23, 2026-10-31): the home, Today, waiting-list, visits and gallery pages load on demand — the first download had no room left.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const ClinicSettingsView = lazy(() => import('./pages/ClinicSettingsView'));
const ClinicSetupView = lazy(() => import('./pages/ClinicSetupView'));
const Today = lazy(() => import('./pages/Today'));
const Waitlist = lazy(() => import('./pages/Waitlist'));
const Encounters = lazy(() => import('./pages/Encounters'));
const Gallery = lazy(() => import('./pages/dev/Gallery'));

// 019: the periodontal pages carry the tooth artwork, so they load on demand and stay out of the main chunk.
// 2026-10-24: the rarely used sign-in steps load on demand (the first download sits at its budget).
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const FactorSetup = lazy(() => import('./pages/FactorSetup'));
// 041 (MVP v1.40 §8 rule 26): the waiting-hall screen — full screen, no app shell, loaded on demand.
const WaitingDisplay = lazy(() => import('./pages/WaitingDisplay'));
const PerioExam = lazy(() => import('./pages/PerioExam'));
const PerioCompare = lazy(() => import('./pages/PerioCompare'));
const PerioHistory = lazy(() => import('./pages/PerioHistory'));
const PerioResearch = lazy(() => import('./pages/PerioResearch'));
// 020: the follow-up list is a front-desk page most roles never open.
const FollowUps = lazy(() => import('./pages/FollowUps'));
// 023 US3: the branch's message log — Messages Read at full scope.
const Messages = lazy(() => import('./pages/Messages'));
// 021 US19: an administration list, opened now and then.
const AdminInsuranceCompanies = lazy(() => import('./pages/AdminInsuranceCompanies'));
// 022 US1: the price list and the billing settings (Services Write — Owner, Admin).
const AdminServices = lazy(() => import('./pages/AdminServices'));
const AdminBillingSettings = lazy(() => import('./pages/AdminBillingSettings'));
// 023 US4: message templates and automatic messages (Message Templates Write — Owner, Admin).
const AdminCommunication = lazy(() => import('./pages/AdminCommunication'));
const PlanUsage = lazy(() => import('./pages/PlanUsage'));
// 028 US8 (§25 P46, P51): the Owner's page for support access - the setting and the support sessions of the clinic's people.
const SupportAccess = lazy(() => import('./pages/SupportAccess'));
const Subscription = lazy(() => import('./pages/Subscription'));
// 034 (MVP v1.30 §25 part 4): the clinic's data, patients' data requests, its address and domains.
const ClinicData = lazy(() => import('./pages/ClinicData'));
const DataRequests = lazy(() => import('./pages/DataRequests'));
const AddressDomains = lazy(() => import('./pages/AddressDomains'));
// 063 (MVP v1.63 §12 rule 43): the clinic's ZATCA e-invoicing.
const AdminEInvoicing = lazy(() => import('./pages/AdminEInvoicing'));
const AuthHandoff = lazy(() => import('./pages/AuthHandoff'));
// 022 US2: invoices (Invoices Read) — the list and one invoice.
const Invoices = lazy(() => import('./pages/Invoices'));
const Invoice = lazy(() => import('./pages/Invoice'));
// 022 US3: payments (Payments Read at full scope — Owner, Admin, Accountant; 050: not the Receptionist's (a)).
const Payments = lazy(() => import('./pages/Payments'));
// 022 US8: insurer receivables (050: Income Read).
const InsurerReceivables = lazy(() => import('./pages/InsurerReceivables'));
// 022 US9-US10: the daily cash summary (Payments Read, full scope since 050) and provider income (050: Income Read).
const CashSummary = lazy(() => import('./pages/CashSummary'));
const AccountingSetup = lazy(() => import('./components/accounting/AccountingSetup'));
const AccountingEvents = lazy(() => import('./components/accounting/AccountingEvents'));
const AccountingAllocations = lazy(() => import('./components/accounting/AccountingAllocations'));
const AccountingAdvances = lazy(() => import('./components/accounting/AccountingAdvances'));
const AccountingPayerReview = lazy(() => import('./components/accounting/AccountingPayerReview'));
const AccountingPayroll = lazy(() => import('./components/accounting/AccountingPayroll'));
const AccountingOperations = lazy(() => import('./components/accounting/AccountingOperations'));
const InventoryPurchasing = lazy(() => import('./components/accounting/InventoryPurchasing'));
const PurchasingWorkspace = lazy(() => import('./components/procurement/PurchasingWorkspace'));
const AccountingReports = lazy(() => import('./components/accounting/AccountingReports'));
const AccountingCostAllocations = lazy(() => import('./components/accounting/AccountingCostAllocations'));
// v1.63.13 (MVP §12 rule 47): the cash counts and their review (Cash Counts Read).
const CashCounts = lazy(() => import('./pages/CashCounts'));
const MyIncome = lazy(() => import('./pages/MyIncome'));
// 050 (MVP v1.48 §12 rule 37): one person's collections of a day and the hand-over slip (Payments Read).
const MyCollections = lazy(() => import('./pages/MyCollections'));
const AdditionalCostApprovals = lazy(() => import('./pages/AdditionalCostApprovals'));
const ProcedureReturns = lazy(() => import('./pages/ProcedureReturns'));
const StaffChat = lazy(() => import('./pages/StaffChat'));
const AdminStaffChat = lazy(() => import('./pages/AdminStaffChat'));
// 025 (MVP v1.20 §15): the reports — Reports Read (Owner, Admin, Doctor own practice, Accountant money only).
const Reports = lazy(() => import('./pages/Reports'));
// 024 US1–US3: patient segments (Segmentation Read — Owner, Admin) — the list and the builder (new or saved).
const Segments = lazy(() => import('./pages/Segments'));
const SegmentBuilder = lazy(() => import('./pages/SegmentBuilder'));
// 024 US5 (contracts/ui.md *Campaigns* / *Campaign*): campaigns sent from saved segments — Segmentation Read.
const Campaigns = lazy(() => import('./pages/Campaigns'));
const Campaign = lazy(() => import('./pages/Campaign'));
// 026 US5 (D21, FR-043): bring the clinic's existing patients in from a spreadsheet — Patients Import (Owner, Admin).
const PatientImport = lazy(() => import('./pages/PatientImport'));
// 026 US7 (R27, FR-040): the heaviest pages — the patient hub, the visit, the treatment plan and the calendar carry
// the dental chart / odontogram / booking-grid weight; admin pages are opened rarely. All moved off the main chunk.
const PatientHub = lazy(() => import('./pages/PatientHub'));
const Encounter = lazy(() => import('./pages/Encounter'));
const TreatmentPlan = lazy(() => import('./pages/TreatmentPlan'));
const Appointments = lazy(() => import('./pages/Appointments'));
const AdminUsers = lazy(() => import('./pages/AdminUsers'));
const AdminOrg = lazy(() => import('./pages/AdminOrg'));
const AdminRoles = lazy(() => import('./pages/AdminRoles'));
const AdminModules = lazy(() => import('./pages/AdminModules'));
import { RequireFeature } from './components/RequireFeature';
const AdminAuditLog = lazy(() => import('./pages/AdminAuditLog'));
const AdminClinicalContent = lazy(() => import('./pages/AdminClinicalContent'));
// 040 (MVP v1.36 §3 S7): the clinic-wide text suggestions — Text Suggestions Write (Owner, Admin).
const AdminTextSuggestions = lazy(() => import('./pages/AdminTextSuggestions'));
// 053 (MVP v1.51 §28 RX13): the clinic's drug list — Drug Catalog Write (Owner, Admin).
const AdminDrugs = lazy(() => import('./pages/AdminDrugs'));
// 053 phase 1b (MVP v1.51 §28 RX18): the clinic's prescription sets — Drug Catalog Write (Owner, Admin).
const AdminPrescriptionSets = lazy(() => import('./pages/AdminPrescriptionSets'));
// v1.63.14 (MVP §29 VD7): the wording of the medical report and the review notice — Visit Documents Wording (Owner, Admin).
const AdminDocumentWording = lazy(() => import('./pages/AdminDocumentWording'));
const AdminClinicalExport = lazy(() => import('./pages/AdminClinicalExport'));
const AdminBranchSettings = lazy(() => import('./pages/AdminBranchSettings'));
// 026 US9 (R29, D19, FR-054): the in-app guide — any signed-in user, no permission of its own.
const Help = lazy(() => import('./pages/Help'));
const NotificationPreferences = lazy(() => import('./pages/NotificationPreferences'));
// 079 (WP-03 T128): the third-party notices the installation carries, on a page. No permission: it is the same file for every clinic.
const Licences = lazy(() => import('./pages/Licences'));
// 079 (licence): the Owner's licence screen - its state, its warning, and the import of a renewed file.
const ClinicLicence = lazy(() => import('./pages/ClinicLicence'));
const NotFound = lazy(() => import('./pages/NotFound'));
// 031 US4: opened once per clinic — kept off the main chunk (the bot-check solver comes with it).
const Signup = lazy(() => import('./pages/Signup'));
const SignupVerify = lazy(() => import('./pages/SignupVerify'));
const AcceptInvitation = lazy(() => import('./pages/AcceptInvitation'));

const LazyPage = ({ children }: { children: ReactNode }) => (
  <Suspense
    fallback={
      <div className="space-y-ds-4">
        <Skeleton variant="block" />
      </div>
    }
  >
    {children}
  </Suspense>
);

export const ProtectedRoute = ({ children }: { children: ReactNode }) => {
  const { status, supportEnded, signedOutByUser } = useAuth();
  const location = useLocation();
  // 026 (R5): the bootstrap refresh is still in flight — never flash the sign-in page while it resolves.
  if (status === 'restoring') {
    return (
      <>
        {/* #955: the one screen that waits on the API with neither shell around it, so it says itself that no answer came. */}
        <ConnectionBanner />
        <div className="space-y-ds-4 p-ds-6">
          <Skeleton variant="block" />
        </div>
      </>
    );
  }
  // 028 (P48): a support session that ended lands on its own "session ended" screen, not the sign-in page.
  if (supportEnded) return <Navigate to="/support-session" replace />;
  // 014 R6 (S005-2): signing in again returns to this page — not after an explicit sign-out (live walk 2026-10-20: the
  // next person at the computer landed on the previous user's page).
  if (status !== 'signed-in') return <Navigate to="/login" replace state={signedOutByUser ? undefined : { from: location }} />;
  return <>{children}</>;
};

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<LazyPage><ForgotPassword /></LazyPage>} />
      <Route path="/reset-password" element={<LazyPage><ResetPassword /></LazyPage>} />
      <Route path="/factor-setup" element={<LazyPage><FactorSetup /></LazyPage>} />
      {/* 034 (§6 rule 27): a sign-in on another clinic's address lands here with a single-use code. */}
      <Route path="/auth/handoff" element={<LazyPage><AuthHandoff /></LazyPage>} />
      {/* 031 US4: self-service sign-up, outside the app shell (the public site links here with ?s= and ?lang=). */}
      <Route path="/signup" element={<LazyPage><Signup /></LazyPage>} />
      <Route path="/signup/verify" element={<LazyPage><SignupVerify /></LazyPage>} />
      {/* 031 US6: an invited person sets a password from the e-mailed link. */}
      <Route path="/invite" element={<LazyPage><AcceptInvitation /></LazyPage>} />
      {/* 028 US8: outside the app shell - it trades the one-time code first and is the "session ended" screen after. */}
      <Route path="/support-session" element={<SupportSession />} />
      {/* 041: the waiting-hall screen, outside the app shell (a TV in the hall). 044 (audit TEN-01): no staff session — it opens with
          the branch's hall-screen link, whose key reads only the calls feed. */}
      <Route path="/waiting-display" element={<LazyPage><WaitingDisplay /></LazyPage>} />

      <Route
        path="/"
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        {/* Reception walk (owner request 2026-10-19): one workspace — Dashboard, Appointments, Waitlist, Follow-ups, Visits as tabs. */}
        <Route element={<WorkspaceLayout />}>
          <Route path="dashboard" element={<LazyPage><Dashboard /></LazyPage>} />
          <Route path="clinic-settings" element={<RequirePermission permission="organization:read"><LazyPage><ClinicSettingsView /></LazyPage></RequirePermission>} />
          <Route path="clinic-setup" element={<RequirePermission permission="organization:read"><LazyPage><ClinicSetupView /></LazyPage></RequirePermission>} />
          <Route path="appointments" element={<RequirePermission permission="appointments:read"><LazyPage><Appointments /></LazyPage></RequirePermission>} />
          {/* 021 US3 (MVP v1.16 §8 rule 18): the Today board — also the Appointments page's *Today* view. */}
          <Route path="today" element={<RequirePermission permission="appointments:read"><LazyPage><Today /></LazyPage></RequirePermission>} />
          <Route path="waitlist" element={<RequirePermission permission="appointments:read"><LazyPage><Waitlist /></LazyPage></RequirePermission>} />
          <Route path="follow-ups" element={<RequirePermission permission="follow_ups:read"><LazyPage><FollowUps /></LazyPage></RequirePermission>} />
          <Route path="encounters" element={<RequirePermission permission="encounters:read"><LazyPage><Encounters /></LazyPage></RequirePermission>} />
        </Route>
        <Route path="reports" element={<RequirePermission permission="reports:read"><LazyPage><Reports /></LazyPage></RequirePermission>} />
        <Route path="patients" element={<PatientsList />} />
        <Route path="patients/import" element={<RequirePermission permission="patients:import"><LazyPage><PatientImport /></LazyPage></RequirePermission>} />
        <Route path="patients/new" element={<AddPatient />} />
        <Route path="patients/:id" element={<LazyPage><PatientHub /></LazyPage>} />
        <Route path="patients/:id/edit" element={<RequirePermission permission="patients:update"><EditPatient /></RequirePermission>} />
        <Route path="patients/:patientId/perio/compare" element={<RequirePermission permission="perio_chart:read"><LazyPage><PerioCompare /></LazyPage></RequirePermission>} />
        <Route path="patients/:patientId/perio/history" element={<RequirePermission permission="perio_chart:read"><LazyPage><PerioHistory /></LazyPage></RequirePermission>} />
        <Route path="patients/:patientId/perio/:examId" element={<RequirePermission permission="perio_chart:read"><LazyPage><PerioExam /></LazyPage></RequirePermission>} />
        {/* 021 US15 (FR-093-095): research analytics — surface areas, calibration, change statistics. */}
        <Route path="patients/:patientId/perio/research" element={<RequirePermission permission="perio_chart:analyze"><LazyPage><PerioResearch /></LazyPage></RequirePermission>} />
        <Route path="messages" element={<RequirePermission permission="messages:read" fullScope><LazyPage><Messages /></LazyPage></RequirePermission>} />
        <Route path="encounters/:id" element={<RequirePermission permission="encounters:read"><LazyPage><Encounter /></LazyPage></RequirePermission>} />
        <Route path="treatment-plans" element={<RequirePermission permission="treatment_plans:read"><TreatmentPlans /></RequirePermission>} />
        <Route path="treatment-plans/:id" element={<RequirePermission permission="treatment_plans:read"><LazyPage><TreatmentPlan /></LazyPage></RequirePermission>} />
        <Route path="admin/users" element={<RequirePermission permission="users:read"><LazyPage><AdminUsers /></LazyPage></RequirePermission>} />
        <Route path="admin/roles" element={<RequirePermission permission="roles:read"><LazyPage><AdminRoles /></LazyPage></RequirePermission>} />
        {/* T139: what the clinic runs - the Owner's own switches. Owner-only on the server; organization:read is what the settings hub already requires. */}
        <Route path="admin/modules" element={<RequirePermission permission="organization:read"><LazyPage><AdminModules /></LazyPage></RequirePermission>} />
        <Route path="admin/staff-chat" element={<RequirePermission permission="staff_chat:manage"><LazyPage><AdminStaffChat /></LazyPage></RequirePermission>} />
        <Route path="staff-chat" element={<RequirePermission permission="staff_chat:read"><LazyPage><StaffChat /></LazyPage></RequirePermission>} />
        <Route path="admin/org" element={<RequirePermission permission="organization:read"><LazyPage><AdminOrg /></LazyPage></RequirePermission>} />
        <Route path="admin/clinical-content" element={<LazyPage><AdminClinicalContent /></LazyPage>} />
        <Route path="admin/clinical-catalog" element={<Navigate to="/admin/clinical-content" replace />} />
        <Route path="admin/text-suggestions" element={<RequirePermission permission="text_suggestions:write"><LazyPage><AdminTextSuggestions /></LazyPage></RequirePermission>} />
        <Route path="admin/drugs" element={<RequirePermission permission="drug_catalog:write"><LazyPage><AdminDrugs /></LazyPage></RequirePermission>} />
        <Route path="admin/prescription-sets" element={<RequirePermission permission="drug_catalog:write"><LazyPage><AdminPrescriptionSets /></LazyPage></RequirePermission>} />
        <Route path="admin/document-wording" element={<RequirePermission permission="visit_documents:wording"><LazyPage><AdminDocumentWording /></LazyPage></RequirePermission>} />
        {/* 021 US14 (clinical_exchange): cohort export — Owner/Admin only. */}
        <Route path="admin/clinical-export" element={<RequirePermission permission="clinical_data:export_cohort"><LazyPage><AdminClinicalExport /></LazyPage></RequirePermission>} />
        <Route path="admin/insurance-companies" element={<RequirePermission permission="insurance_companies:write"><LazyPage><AdminInsuranceCompanies /></LazyPage></RequirePermission>} />
        <Route path="admin/services" element={<RequirePermission permission="services:read"><LazyPage><AdminServices /></LazyPage></RequirePermission>} />
        <Route path="admin/billing" element={<RequirePermission permission="billing_settings:write"><LazyPage><AdminBillingSettings /></LazyPage></RequirePermission>} />
        <Route path="admin/communication" element={<RequirePermission permission="message_templates:write"><LazyPage><AdminCommunication /></LazyPage></RequirePermission>} />
        <Route path="admin/plan" element={<RequirePermission permission="plan:read"><LazyPage><PlanUsage /></LazyPage></RequirePermission>} />
        <Route path="admin/subscription" element={<RequirePermission permission="subscription:read"><LazyPage><Subscription /></LazyPage></RequirePermission>} />
        <Route path="admin/clinic-data" element={<RequirePermission permission="tenant_data:export"><LazyPage><ClinicData /></LazyPage></RequirePermission>} />
        <Route path="admin/data-requests" element={<RequirePermission permission="data_requests:read"><LazyPage><DataRequests /></LazyPage></RequirePermission>} />
        <Route path="admin/address" element={<RequirePermission permission="domains:read"><LazyPage><AddressDomains /></LazyPage></RequirePermission>} />
        <Route path="admin/einvoicing" element={<RequirePermission permission="einvoicing:read"><LazyPage><AdminEInvoicing /></LazyPage></RequirePermission>} />
        <Route path="admin/support-access" element={<RequirePermission permission="support_access:read"><LazyPage><SupportAccess /></LazyPage></RequirePermission>} />
        <Route path="billing/invoices" element={<RequirePermission permission="invoices:read"><LazyPage><Invoices /></LazyPage></RequirePermission>} />
        <Route path="billing/accounting" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting:setup"><LazyPage><AccountingSetup /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/review" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting:read"><LazyPage><AccountingEvents /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/allocations" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting:read"><LazyPage><AccountingAllocations /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/advances" element={<RequirePermission permission="payments:read"><LazyPage><AccountingAdvances /></LazyPage></RequirePermission>} />
        <Route path="billing/accounting/payers" element={<RequirePermission permission="invoices:read"><LazyPage><AccountingPayerReview /></LazyPage></RequirePermission>} />
        <Route path="billing/accounting/payroll" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting_payroll:read"><LazyPage><AccountingPayroll /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/operations" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting:read"><LazyPage><AccountingOperations /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/inventory" element={<RequireFeature feature="core.inventory"><RequirePermission permission={['inventory:read', 'procurement:read']}><LazyPage><InventoryPurchasing /></LazyPage></RequirePermission></RequireFeature>} />
        {/* 079 WP-18: the purchasing lifecycle the API has had since #737 and no screen could reach. Read opens it; the
            writes inside it are gated again by `procurement:prepare`, and the server refuses either way. */}
        <Route path="billing/purchasing" element={<RequireFeature feature="core.procurement"><RequirePermission permission="procurement:read"><LazyPage><PurchasingWorkspace /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/reports" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting:read"><LazyPage><AccountingReports /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/accounting/cost-allocations" element={<RequireFeature feature="core.accounting"><RequirePermission permission="accounting:read"><LazyPage><AccountingCostAllocations /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="billing/invoices/:id" element={<RequirePermission permission="invoices:read"><LazyPage><Invoice /></LazyPage></RequirePermission>} />
        <Route path="billing/payments" element={<RequirePermission permission="payments:read" fullScope><LazyPage><Payments /></LazyPage></RequirePermission>} />
        <Route path="billing/receivables" element={<RequirePermission permission="income:read"><LazyPage><InsurerReceivables /></LazyPage></RequirePermission>} />
        <Route path="billing/cash-summary" element={<RequirePermission permission="payments:read" fullScope><LazyPage><CashSummary /></LazyPage></RequirePermission>} />
        <Route path="billing/cash-counts" element={<RequirePermission permission="cash_counts:read"><LazyPage><CashCounts /></LazyPage></RequirePermission>} />
        {/* 058 (MVP v1.58 FR-007): the financial approval of additional costs - Owner, Accountant (Admin when a role grants it). */}
        <Route path="billing/approvals" element={<RequirePermission permission="additional_costs:approve"><LazyPage><AdditionalCostApprovals /></LazyPage></RequirePermission>} />
        <Route path="billing/returns" element={<RequirePermission permission="invoices:update"><LazyPage><ProcedureReturns /></LazyPage></RequirePermission>} />
        <Route path="billing/collections" element={<RequirePermission permission="payments:read"><LazyPage><MyCollections /></LazyPage></RequirePermission>} />
        <Route path="billing/income" element={<RequirePermission permission="income:read"><LazyPage><MyIncome /></LazyPage></RequirePermission>} />
        {/* T139: the marketing workspace is a tool module, so a clinic that switches it off loses the pages as well as the menu entry - without the guard
            the entry disappeared and a typed address still opened, which is the screen the guard exists to prevent. `canOpen` answers false for a tool
            module that is off and true for a records module, which stays readable instead. */}
        <Route path="marketing/segments" element={<RequireFeature feature="core.segmentation"><RequirePermission permission="segmentation:read"><LazyPage><Segments /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="marketing/segments/new" element={<RequireFeature feature="core.segmentation"><RequirePermission permission="segmentation:read"><LazyPage><SegmentBuilder key="new" /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="marketing/segments/:id" element={<RequireFeature feature="core.segmentation"><RequirePermission permission="segmentation:read"><LazyPage><SegmentBuilder key="saved" /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="marketing/campaigns" element={<RequireFeature feature="core.segmentation"><RequirePermission permission="segmentation:read"><LazyPage><Campaigns /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="marketing/campaigns/:id" element={<RequireFeature feature="core.segmentation"><RequirePermission permission="segmentation:read"><LazyPage><Campaign /></LazyPage></RequirePermission></RequireFeature>} />
        <Route path="admin/audit-logs" element={<RequirePermission permission="audit_logs:read"><LazyPage><AdminAuditLog /></LazyPage></RequirePermission>} />
        <Route path="admin/branch" element={<RequirePermission permission="branches:read"><LazyPage><AdminBranchSettings /></LazyPage></RequirePermission>} />
        {/* 079 WP-14 T095: what this person is told. Self-service like the bell, so no permission gate: the server answers for the caller. */}
        <Route path="settings/notifications" element={<LazyPage><NotificationPreferences /></LazyPage>} />
        <Route path="settings/licence" element={<RequirePermission permission="organization:write"><LazyPage><ClinicLicence /></LazyPage></RequirePermission>} />
        <Route path="help" element={<LazyPage><Help /></LazyPage>} />
        <Route path="help/:topicId" element={<LazyPage><Help /></LazyPage>} />
        <Route path="licences" element={<LazyPage><Licences /></LazyPage>} />
        {/* Developer-only component gallery (not linked from navigation). */}
        <Route path="dev/gallery" element={<LazyPage><Gallery /></LazyPage>} />
        {/* Final walk 2026-10-23: an unknown address shows a not-found page inside the shell (it rendered nothing). */}
        <Route path="*" element={<LazyPage><NotFound /></LazyPage>} />
      </Route>
    </Routes>
  );
}

/**
 * 013 research R1: a data router, so pages can guard unsaved work with `useBlocker`. The route table stays
 * the declarative <AppRoutes/> under one catch-all route; the errorElement keeps route render errors on the
 * localised crash screen instead of React Router's English default.
 */
const router = createBrowserRouter([{ path: '*', element: <AppRoutes />, errorElement: <RouteCrashScreen /> }]);

// Language header, auth header and envelope handling live in src/api/client.ts.
function App() {
  return (
    <AuthProvider>
      <ThemeSync />
      <PrintContextSync />
      {/* Owner 2026-12-22: the shell's right-click menu, once for the whole app. Renders nothing in a browser. */}
      <DesktopContextMenu />
      {/* #448: the print preview, once for the whole app; it renders nothing until a document is shown. */}
      <PrintPreviewMount />
      <KitPreferences>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </KitPreferences>
    </AuthProvider>
  );
}

export default App;
