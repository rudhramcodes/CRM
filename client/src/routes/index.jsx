import { createBrowserRouter, Navigate } from 'react-router-dom';
import MainLayout from '../layouts/MainLayout';
import AuthLayout from '../layouts/AuthLayout';
import ProtectedRoute from './ProtectedRoute';

import Login from '../pages/auth/Login';
import ForgotPassword from '../pages/auth/ForgotPassword';
import ResetPassword from '../pages/auth/ResetPassword';
import ChangePassword from '../pages/auth/ChangePassword';
import VerifyEmailScreen from '../pages/VerifyEmailScreen';
import Dashboard from '../pages/Dashboard';
import VentureDashboard from '../pages/VentureDashboard';
import NotFound from '../pages/NotFound';
import TaskRedirect from './TaskRedirect';
import LeadList from '../modules/leads/pages/LeadList';
import LeadDetail from '../modules/leads/pages/LeadDetail';
import LeadForm from '../modules/leads/components/LeadForm';
import ClientList from '../modules/clients/pages/ClientList';
import ClientDetail from '../modules/clients/pages/ClientDetail';
import ClientForm from '../modules/clients/components/ClientForm';
import MeetingList from '../modules/meetings/pages/MeetingList';
import MeetingDetail from '../modules/meetings/pages/MeetingDetail';
import ProjectList from '../modules/projects/pages/ProjectList';
import ProjectDetail from '../modules/projects/pages/ProjectDetail';
import TaskList from '../modules/tasks/pages/TaskList';
import InvoiceList from '../modules/invoices/pages/InvoiceList';
import InvoiceCreate from '../modules/invoices/pages/InvoiceCreate';
import InvoiceDetail from '../modules/invoices/pages/InvoiceDetail';
import QuotationList from '../modules/quotations/pages/QuotationList';
import QuotationCreate from '../modules/quotations/pages/QuotationCreate';
import QuotationDetail from '../modules/quotations/pages/QuotationDetail';
import PaymentList from '../modules/payments/pages/PaymentList';
import PaymentDetail from '../modules/payments/pages/PaymentDetail';
import ReportsPage from '../modules/reports/pages/ReportsPage';
import NotificationList from '../modules/notifications/pages/NotificationList';
import AttendanceCalendar from '../modules/attendance/pages/AttendanceCalendar';
import AttendanceLayout from '../modules/attendance/pages/AttendanceLayout';
import AttendanceList from '../modules/attendance/pages/AttendanceList';
import AttendanceRegularization from '../modules/attendance/pages/AttendanceRegularization';
import AttendanceShifts from '../modules/attendance/pages/AttendanceShifts';
import AttendanceLeaves from '../modules/attendance/pages/AttendanceLeaves';
import AttendanceHolidays from '../modules/attendance/pages/AttendanceHolidays';
import AttendanceReports from '../modules/attendance/pages/AttendanceReports';
import SettingsPage from '../modules/settings/pages/SettingsPage';
import EmailPreviewStudio from '../pages/EmailPreviewStudio';
import UserManagement from '../modules/users/pages/UserManagement';
import PayrollRuns from '../modules/payroll/pages/PayrollRuns';
import PayrollRunDetail from '../modules/payroll/pages/PayrollRunDetail';
import MyPayslips from '../modules/payroll/pages/MyPayslips';
import FreelancerList from '../modules/freelancers/pages/FreelancerList';
import FreelancerForm from '../modules/freelancers/pages/FreelancerForm';
import FreelancerDetail from '../modules/freelancers/pages/FreelancerDetail';
import FreelancerPortalForm from '../modules/freelancers/pages/FreelancerPortalForm';
import FreelancerPortalSuccess from '../modules/freelancers/pages/FreelancerPortalSuccess';
import FreelancerPortalLayout from '../layouts/FreelancerPortalLayout';

import InquiryPortalLayout from '../layouts/InquiryPortalLayout';
import InquirySelection from '../modules/portal/pages/InquirySelection';
import InquiryForm from '../modules/portal/pages/InquiryForm';

const router = createBrowserRouter([
  {
    path: '/auth',
    element: <AuthLayout />,
    children: [
      { index: true, element: <Navigate to="/auth/login" replace /> },
      { path: 'login', element: <Login /> },
      { path: 'forgot-password', element: <ForgotPassword /> },
      { path: 'reset-password', element: <ResetPassword /> },
      { path: 'change-password', element: <ChangePassword /> },
    ],
  },
  {
    path: '/verify-email',
    element: (
      <ProtectedRoute>
        <VerifyEmailScreen />
      </ProtectedRoute>
    ),
  },
  {
    path: '/',
    element: (
      <ProtectedRoute>
        <MainLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      { path: 'dashboard', element: <Dashboard /> },
      { path: 'dashboard/venture/:brand', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']}><VentureDashboard /></ProtectedRoute> },
      { path: 'leads', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']} requiredEmployeeGrant="leads"><LeadList /></ProtectedRoute> },
      { path: 'leads/new', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']} requiredWriteModule="leads"><LeadForm /></ProtectedRoute> },
      { path: 'leads/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']} requiredEmployeeGrant="leads"><LeadDetail /></ProtectedRoute> },
      { path: 'clients', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']} requiredEmployeeGrant="clients"><ClientList /></ProtectedRoute> },
      { path: 'clients/new', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']} requiredWriteModule="clients"><ClientForm /></ProtectedRoute> },
      { path: 'clients/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']} requiredEmployeeGrant="clients"><ClientDetail /></ProtectedRoute> },
      { path: 'meetings', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><MeetingList /></ProtectedRoute> },
      { path: 'meetings/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><MeetingDetail /></ProtectedRoute> },
      { path: 'projects', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><ProjectList /></ProtectedRoute> },
      { path: 'projects/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><ProjectDetail /></ProtectedRoute> },
      { path: 'tasks', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><TaskList /></ProtectedRoute> },
      { path: 'tasks/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><TaskList /></ProtectedRoute> },
      { path: 'invoices', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><InvoiceList /></ProtectedRoute> },
      { path: 'invoices/new', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><InvoiceCreate /></ProtectedRoute> },
      { path: 'invoices/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><InvoiceDetail /></ProtectedRoute> },
      { path: 'quotations', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><QuotationList /></ProtectedRoute> },
      { path: 'quotations/new', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><QuotationCreate /></ProtectedRoute> },
      { path: 'quotations/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><QuotationDetail /></ProtectedRoute> },
      { path: 'payments', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><PaymentList /></ProtectedRoute> },
      { path: 'payments/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><PaymentDetail /></ProtectedRoute> },
      { path: 'reports', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><ReportsPage /></ProtectedRoute> },
      {
        path: 'attendance',
        element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><AttendanceLayout /></ProtectedRoute>,
        children: [
          { index: true, element: <AttendanceCalendar /> },
          { path: 'list', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'hr']}><AttendanceList /></ProtectedRoute> },
          { path: 'regularization', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'hr']}><AttendanceRegularization /></ProtectedRoute> },
          { path: 'shifts', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><AttendanceShifts /></ProtectedRoute> },
          { path: 'leaves', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><AttendanceLeaves /></ProtectedRoute> },
          { path: 'holidays', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><AttendanceHolidays /></ProtectedRoute> },
          { path: 'reports', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'hr']}><AttendanceReports /></ProtectedRoute> },
        ],
      },
      { path: 'notifications', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']}><NotificationList /></ProtectedRoute> },
      { path: 'users', element: <ProtectedRoute requiredRoles={['super_admin', 'admin']}><UserManagement /></ProtectedRoute> },
      { path: 'payroll', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']} requiredPayroll><PayrollRuns /></ProtectedRoute> },
      { path: 'payroll/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead', 'employee']} requiredPayroll><PayrollRunDetail /></ProtectedRoute> },
      { path: 'my-payslips', element: <ProtectedRoute requiredRoles={['admin', 'team_lead', 'employee']}><MyPayslips /></ProtectedRoute> },

      { path: 'freelancers', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']}><FreelancerList /></ProtectedRoute> },

      { path: 'freelancers/new', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']}><FreelancerForm /></ProtectedRoute> },
      { path: 'freelancers/:id/edit', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']}><FreelancerForm /></ProtectedRoute> },
      { path: 'freelancers/:id', element: <ProtectedRoute requiredRoles={['super_admin', 'admin', 'team_lead']}><FreelancerDetail /></ProtectedRoute> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'email-previews', element: <EmailPreviewStudio /> },
    ],
  },
  {
    path: '/freelancer-portal',
    element: <FreelancerPortalLayout />,
    children: [
      { index: true, element: <FreelancerPortalForm /> },
      { path: 'success', element: <FreelancerPortalSuccess /> },
    ],
  },
  {
    path: '/inquiry',
    element: <InquiryPortalLayout />,
    children: [
      { index: true, element: <InquirySelection /> },
      { path: ':brand', element: <InquiryForm /> },
    ],
  },
  {
    path: '*',
    element: <NotFound />,
  },
]);

export default router;
