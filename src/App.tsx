import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import ApiStatus from './components/ApiStatus';
import AppShell from './components/AppShell';
import Dashboard from './pages/Dashboard';
import Upload from './pages/Upload';
import Catalogue from './pages/Catalogue';
import DatasetDetail from './pages/DatasetDetail';
import CoverageMap from './pages/CoverageMap';
import Login from './pages/Login';
import { ForgotPassword, ResetPassword } from './pages/ResetPassword';
import Account from './pages/Account';
import DataRequests from './pages/DataRequests';
import Notifications from './pages/Notifications';
import Organisation from './pages/Organisation';
import Join from './pages/Join';
import { ThemeProvider } from './theme';
import { AuthProvider, RequireAuth } from './auth';

function ShellLayout() {
  return (
    <>
      <AppShell />
      <main className="app-content" id="main-content">
        <ApiStatus />
        <Outlet />
      </main>
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login mode="login" />} />
          <Route path="/register" element={<Login mode="register" />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route element={<ShellLayout />}>
            {/* Discovery is public, as in most open data portals */}
            <Route path="/" element={<Dashboard />} />
            <Route path="/catalogue" element={<Catalogue />} />
            <Route path="/datasets/:id" element={<DatasetDetail />} />
            <Route path="/coverage" element={<CoverageMap />} />
            <Route path="/join" element={<Join />} />
            {/* Contributing and account management require sign-in */}
            <Route path="/upload" element={<RequireAuth role="publisher"><Upload /></RequireAuth>} />
            <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
            <Route path="/requests" element={<RequireAuth role="publisher"><DataRequests /></RequireAuth>} />
            <Route path="/notifications" element={<RequireAuth><Notifications /></RequireAuth>} />
            <Route path="/organisation" element={<RequireAuth role="orgAdmin"><Organisation /></RequireAuth>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AuthProvider>
    </ThemeProvider>
  );
}
