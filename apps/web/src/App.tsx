import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { Accounts } from './pages/Accounts';
import { Dashboard } from './pages/Dashboard';
import { Journal } from './pages/Journal';
import { NewEntry } from './pages/NewEntry';
import { Periods } from './pages/Periods';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';
import { TrialBalance } from './pages/TrialBalance';

const NAV: NavItem[] = [
  { to: '/', label: 'Overview' },
  { to: '/journal', label: 'Journal' },
  { to: '/journal/new', label: 'New entry' },
  { to: '/trial-balance', label: 'Trial balance' },
  { to: '/accounts', label: 'Accounts' },
  { to: '/periods', label: 'Periods' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Settings' },
];

export function App() {
  return (
    <Layout title="Ledgerline" nav={NAV}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/journal" element={<Journal />} />
        <Route path="/journal/new" element={<NewEntry />} />
        <Route path="/trial-balance" element={<TrialBalance />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/periods" element={<Periods />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
