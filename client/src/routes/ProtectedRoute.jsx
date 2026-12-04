import { Navigate, useLocation } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { canAccessPayroll, canWriteModule, roleAllowed } from '../utils/access';

const roleHome = () => '/dashboard';

export default function ProtectedRoute({ children, requiredRoles, requiredPayroll, requiredWriteModule, requiredEmployeeGrant }) {
  const { isAuthenticated, user } = useSelector((state) => state.auth);
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to="/auth/login" state={{ from: location }} replace />;
  }

  if (requiredRoles && user && !roleAllowed(requiredRoles, user.role)) {
    return <Navigate to={roleHome(user.role)} replace />;
  }

  // Same rule as the server: a plain employee opens this module only with a read-only grant.
  if (requiredEmployeeGrant && ['employee', 'hr'].includes(user?.role) && !user.readOnlyModules?.includes(requiredEmployeeGrant)) {
    return <Navigate to={roleHome(user.role)} replace />;
  }

  if (requiredPayroll && !canAccessPayroll(user)) {
    return <Navigate to={roleHome(user.role)} replace />;
  }

  if (requiredWriteModule && !canWriteModule(user, requiredWriteModule)) {
    return <Navigate to={`/${requiredWriteModule}`} replace />;
  }

  return children;
}
