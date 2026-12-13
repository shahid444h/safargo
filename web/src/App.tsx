import { AdminDashboard } from './components/AdminDashboard';
import { AgentDashboard } from './components/AgentDashboard';
import { OperatorDashboard } from './components/OperatorDashboard';
import { CustomerPortal } from './components/customer/CustomerPortal';

export function App() {
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/admin')) return <AdminDashboard />;
  if (path.startsWith('/agent')) return <AgentDashboard />;
  if (path.startsWith('/operator')) return <OperatorDashboard />;
  return <CustomerPortal />;
}

export default App;
