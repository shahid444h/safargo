import { AdminDashboard } from './components/AdminDashboard';
import { AgentDashboard } from './components/AgentDashboard';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { OperatorDashboard } from './components/OperatorDashboard';
import { CustomerPortal } from './components/customer/CustomerPortal';

export function App() {
  const path = window.location.pathname.toLowerCase();
  const content = path.startsWith('/admin') ? (
    <AdminDashboard />
  ) : path.startsWith('/agent') ? (
    <AgentDashboard />
  ) : path.startsWith('/operator') ? (
    <OperatorDashboard />
  ) : (
    <CustomerPortal />
  );
  return <AppErrorBoundary>{content}</AppErrorBoundary>;
}

export default App;
