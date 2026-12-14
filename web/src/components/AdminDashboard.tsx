import {
  AlertTriangle,
  CheckSquare,
  Eye,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  Menu,
  MessageSquareWarning,
  Navigation,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { getAdminToken, setAdminToken, webApi, type SmartLocationItem } from '../api';
import { formatEarlyDuration } from '../utils/errors';
import { LiveFleetMap } from './LiveFleetMap';

type AdminSection =
  | 'overview'
  | 'live-trips'
  | 'operators'
  | 'locations'
  | 'catalog'
  | 'reconciliation'
  | 'commissions'
  | 'complaints'
  | 'reviews'
  | 'promos'
  | 'config';

export const AdminDashboard: React.FC = () => {
  const [token, setTokenState] = useState<string | null>(getAdminToken());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [kycFilter, setKycFilter] = useState<'ALL' | 'pending' | 'active' | 'suspended'>('ALL');
  const [refundFilter, setRefundFilter] = useState<'ALL' | 'pending_admin' | 'refunded' | 'rejected'>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [section, setSection] = useState<AdminSection>('overview');
  const [operators, setOperators] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [passengers, setPassengers] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [reconciliation, setReconciliation] = useState<any[]>([]);
  const [refunds, setRefunds] = useState<any[]>([]);
  const [commRate, setCommRate] = useState<number>(10);
  const [complaints, setComplaints] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [liabilities, setLiabilities] = useState<any[]>([]);
  const [promos, setPromos] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<{
    buses: any[];
    routes: any[];
    schedules: any[];
    paymentOrders: any[];
    platformConfig?: any;
    ledgerEntries?: any[];
    auditLogs?: any[];
  }>({ buses: [], routes: [], schedules: [], paymentOrders: [] });
  const [platformCfg, setPlatformCfg] = useState<any | null>(null);
  const [ledgerAdj, setLedgerAdj] = useState({ operatorId: '', amount: '', description: '' });
  const [tripLifecycleFilter, setTripLifecycleFilter] = useState<string>('ALL');
  const [liveTripsMonitor, setLiveTripsMonitor] = useState<any[]>([]);
  const [liveMapScheduleId, setLiveMapScheduleId] = useState<string>('');
  const [report, setReport] = useState<any | null>(null);
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [pushForm, setPushForm] = useState({
    category: 'event' as 'anniversary' | 'event' | 'promo',
    title: '',
    body: '',
  });
  const [promoForm, setPromoForm] = useState({
    code: '',
    title: '',
    description: '',
    discountPercent: '15',
    maxDiscount: '50',
    minSpend: '60',
  });
  const [smartCities, setSmartCities] = useState<string[]>([]);
  const [smartLocations, setSmartLocations] = useState<SmartLocationItem[]>([]);
  const [locCityFilter, setLocCityFilter] = useState('ALL');
  const [locStatusFilter, setLocStatusFilter] = useState<'ALL' | 'POPULAR' | 'INACTIVE' | 'UNUSED'>('ALL');
  const [locSearch, setLocSearch] = useState('');
  const [newLocForm, setNewLocForm] = useState({
    name: '',
    city: 'Hyderabad',
    state: 'Telangana',
    country: 'India',
    address: '',
    landmark: '',
    lat: '17.3850',
    lng: '78.4867',
    category: 'pickup_point' as SmartLocationItem['category'],
    stationType: 'pickup_point' as SmartLocationItem['stationType'],
    aliasesText: '',
    isPopular: true,
    active: true,
    boardingEligible: true,
    droppingEligible: true,
  });
  const [editingLoc, setEditingLoc] = useState<SmartLocationItem | null>(null);
  const [editAliasesDraft, setEditAliasesDraft] = useState('');
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [notice, setNotice] = useState('');

  // Financial Overview & Date Filters
  const [finRange, setFinRange] = useState<string>('all');
  const [finCustomStart, setFinCustomStart] = useState<string>('');
  const [finCustomEnd, setFinCustomEnd] = useState<string>('');
  const [finOverview, setFinOverview] = useState<any | null>(null);
  const [settlementsList, setSettlementsList] = useState<any[]>([]);
  const [payoutModalOp, setPayoutModalOp] = useState<any | null>(null);
  const [payoutForm, setPayoutForm] = useState({
    amountPaid: '',
    paymentMethod: 'bank_transfer',
    transactionReference: '',
    notes: '',
    status: 'paid' as 'paid' | 'pending' | 'failed',
  });
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<string>('all');

  // Centralized Accounts Directory & Detail View
  const [accDirectory, setAccDirectory] = useState<{ counts: any; accounts: any[] } | null>(null);
  const [accRoleFilter, setAccRoleFilter] = useState<string>('all');
  const [accStatusFilter, setAccStatusFilter] = useState<string>('all');
  const [accSearch, setAccSearch] = useState<string>('');
  const [accountDetailModal, setAccountDetailModal] = useState<{
    role: 'customer' | 'operator' | 'agent';
    id: string;
    detail: any;
    tab: string;
  } | null>(null);
  const [accStatusReason, setAccStatusReason] = useState<string>('');
  const [accNoteInput, setAccNoteInput] = useState<string>('');

  // Refund Inspection & Reopen Modal
  const [refundModal, setRefundModal] = useState<any | null>(null);
  const [refundDecisionReason, setRefundDecisionReason] = useState<string>('');

  const loadAll = useCallback(async () => {
    if (!getAdminToken()) return;
    try {
      const [
        opR,
        agR,
        paxR,
        bkR,
        recR,
        refR,
        commR,
        cmpR,
        revListR,
        liabR,
        prR,
        revR,
        catR,
        locR,
        finR,
        stlR,
        accR,
      ] = await Promise.all([
        webApi.getAdminOperators(),
        webApi.getAdminAgents(),
        webApi.getAdminPassengers(),
        webApi.getAdminBookings(),
        webApi.getReconciliation(),
        webApi.getRefunds(),
        webApi.getCommissions(),
        webApi.getComplaints(),
        webApi.getAdminReviews(),
        webApi.getAdminLiabilities(),
        webApi.getPromos(),
        webApi.getRevenueReport(),
        webApi.getAdminCatalog(),
        webApi.getAdminLocations(),
        webApi.getAdminFinancialOverview({
          range: finRange,
          startDate: finRange === 'custom' ? finCustomStart : undefined,
          endDate: finRange === 'custom' ? finCustomEnd : undefined,
        }),
        webApi.getAdminSettlements(),
        webApi.getAdminAccountsDirectory({ role: 'all', status: 'all' }),
      ]);
      setOperators(opR.operators);
      setAgents(agR.agents);
      setPassengers(paxR.passengers);
      setBookings(bkR.bookings);
      setReconciliation(recR.records);
      setRefunds(refR.refunds);
      setCommRate(commR.commissionRatePct);
      setComplaints(cmpR.complaints);
      setReviews(revListR.reviews);
      setLiabilities(liabR.liabilities);
      setPromos(prR.promos);
      setReport(revR.report);
      setCatalog(catR);
      if (catR.platformConfig) setPlatformCfg(catR.platformConfig);
      setSmartCities(locR.cities || []);
      setSmartLocations(locR.locations || []);
      setFinOverview(finR);
      setSettlementsList(stlR.settlements || []);
      setAccDirectory(accR);
      webApi
        .getAdminLiveTrips()
        .then((lt) => setLiveTripsMonitor(lt.liveTrips || []))
        .catch(() => {});
    } catch {
      setAdminToken(null);
      setTokenState(null);
    }
  }, [finRange, finCustomStart, finCustomEnd]);

  useEffect(() => {
    loadAll();
  }, [loadAll, token]);

  useEffect(() => {
    if (!token || section !== 'live-trips') return;
    const poll = () => {
      webApi
        .getAdminLiveTrips()
        .then((res) => setLiveTripsMonitor(res.liveTrips || []))
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 5000);
    return () => window.clearInterval(id);
  }, [token, section]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await webApi.loginAdmin(email, password);
      setAdminToken(res.token);
      setTokenState(res.token);
      setPassword('');
    } catch (err) {
      setAuthError((err as Error).message);
    }
  };

  if (!token) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="brand-wrap" style={{ borderBottomColor: '#E2E8F0' }}>
            <img
              src="/safargo-logo.png"
              alt="SafarGo"
              style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', flexShrink: 0 }}
            />
            <div>
              <h1 style={{ color: '#0F172A' }}>SafarGo Admin Control Tower</h1>
              <span style={{ color: '#64748B' }}>
                Restricted Platform Governance Portal (/admin)
              </span>
            </div>
          </div>

          {authError && (
            <div className="notice" style={{ background: '#FEE2E2', color: '#991B1B', borderColor: '#FCA5A5' }}>
              {authError}
            </div>
          )}

          <form className="form-card" onSubmit={handleAdminLogin}>
            <label className="mini-label">Administrator Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@safargo.in"
              required
            />
            <label className="mini-label">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter administrator password"
              required
            />
            <button type="submit" className="btn-primary">
              Sign In to Admin Control Tower
            </button>
          </form>
        </div>
      </div>
    );
  }

  const pendingOpsCount = operators.filter(
    (o) => o.accountStatus === 'pending' || !o.verified
  ).length;

  const navItems: {
    id: AdminSection;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    { id: 'overview', label: 'Command Overview', icon: <LayoutDashboard size={16} /> },
    {
      id: 'live-trips',
      label: 'Live Trips Monitor',
      icon: <Navigation size={16} />,
      badge: liveTripsMonitor.length || undefined,
    },
    {
      id: 'operators',
      label: 'Accounts & KYC Control',
      icon: <ShieldCheck size={16} />,
      badge: pendingOpsCount || undefined,
    },
    {
      id: 'locations',
      label: 'Locations & Smart Points',
      icon: <MapPin size={16} />,
      badge: smartLocations.length || undefined,
    },
    {
      id: 'catalog',
      label: 'Catalog, Policies & Orders',
      icon: <CheckSquare size={16} />,
      badge: catalog.schedules.length || undefined,
    },
    { id: 'reconciliation', label: 'Bookings & Reconciliation', icon: <Receipt size={16} /> },
    { id: 'commissions', label: 'Payouts, Ledger & Commission', icon: <Wallet size={16} /> },
    {
      id: 'complaints',
      label: 'Refunds & Complaints',
      icon: <AlertTriangle size={16} />,
      badge:
        complaints.filter((c) => c.status !== 'resolved').length +
          refunds.filter(
            (r) => r.refundStatus === 'pending_admin' || r.refundStatus === 'processing'
          ).length || undefined,
    },
    {
      id: 'reviews',
      label: 'Reviews & Liabilities',
      icon: <MessageSquareWarning size={16} />,
      badge: reviews.filter((r) => r.requiresAttention && !r.operatorResponse).length || undefined,
    },
    { id: 'promos', label: 'Promos & Push Alerts', icon: <Megaphone size={16} /> },
    { id: 'config', label: 'Config & Audit Logs', icon: <Settings size={16} /> },
  ];

  return (
    <div className="saas-layout">
      {mobileNavOpen && (
        <div
          onClick={() => setMobileNavOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(7, 13, 25, 0.5)',
            zIndex: 30,
          }}
        />
      )}
      {mobileNavOpen && (
        <div
          className="mobile-backdrop"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <aside className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}>
        <div className="brand-wrap">
          <img
            src="/safargo-logo.png"
            alt="SafarGo"
            style={{ width: 38, height: 38, borderRadius: 10, objectFit: 'cover', flexShrink: 0 }}
          />
          <div>
            <h1>SafarGo</h1>
            <span>Admin Control Tower</span>
          </div>
        </div>

        <nav className="nav-list" style={{ marginTop: 18 }}>
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${section === item.id ? 'active' : ''}`}
              onClick={() => {
                setSection(item.id);
                setMobileNavOpen(false);
              }}
            >
              <span className="nav-left">
                {item.icon}
                {item.label}
              </span>
              {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
            </button>
          ))}
        </nav>

        <button
          className="btn-outline"
          style={{ marginTop: 16 }}
          onClick={() => {
            setAdminToken(null);
            setTokenState(null);
          }}
        >
          <LogOut size={14} /> Admin Sign Out
        </button>

        <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12 }}>
          <a href="/" style={{ color: '#5eead4', textDecoration: 'none' }}>Customer Web ↗</a>
          <a href="/operator" style={{ color: '#94a3b8', textDecoration: 'none' }}>Operator ↗</a>
          <a href="/agent" style={{ color: '#94a3b8', textDecoration: 'none' }}>Agent ↗</a>
        </div>
      </aside>

      <div className="content-area">
        <header className="topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              aria-label="Open navigation menu"
              className="collapse-btn mobile-nav-trigger"
              onClick={() => setMobileNavOpen((v) => !v)}
              style={{
                background: '#0f172a',
                color: '#fff',
                borderColor: '#1e293b',
              }}
            >
              <Menu size={16} />
            </button>
            <div>
              <h2 style={{ margin: 0 }}>
                {navItems.find((n) => n.id === section)?.label}
              </h2>
              <span className="muted">
                Operations Control Tower — Partner Approvals, Fleet Monitoring &amp; Financial Settlements
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="pill green">
              ● Live Platform Active
            </span>
            <button className="btn-primary" onClick={loadAll}>
              <RefreshCw size={14} /> Sync Platform Data
            </button>
          </div>
        </header>

        <main className="main-container">
          <div className="dash-stack">
            {notice && <div className="notice">{notice}</div>}

            {section === 'overview' && (
              <div className="exec-command-banner" style={{ marginBottom: 4 }}>
                <div style={{ flex: '1 1 360px' }}>
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      background: 'rgba(94, 234, 212, 0.14)',
                      border: '1px solid rgba(94, 234, 212, 0.3)',
                      borderRadius: 99,
                      padding: '4px 12px',
                      fontSize: 11,
                      fontWeight: 800,
                      color: '#5EEAD4',
                    }}
                  >
                    SAFARGO CONTROL TOWER • PLATFORM GOVERNANCE
                  </div>
                  <h3 style={{ margin: '10px 0 4px', fontSize: 22, fontWeight: 800, color: '#FFFFFF' }}>
                    Enterprise Operations &amp; Revenue Oversight
                  </h3>
                  <p style={{ margin: 0, fontSize: 13, color: '#CBD5E1' }}>
                    Monitor live active coaches, approve partner KYC applications, audit settlements, and resolve refund requests.
                  </p>
                  <div className="exec-stat-strip">
                    <div className="exec-stat-tile">
                      <span>Live Coaches</span>
                      <strong>{liveTripsMonitor.length}</strong>
                    </div>
                    <div className="exec-stat-tile">
                      <span>Active Operators</span>
                      <strong>{report?.activeOperators ?? operators.filter((o: any) => o.accountStatus === 'active').length}</strong>
                    </div>
                    <div className="exec-stat-tile">
                      <span>Passengers</span>
                      <strong>{passengers.length}</strong>
                    </div>
                    <div className="exec-stat-tile">
                      <span>Pending Refunds</span>
                      <strong>{finOverview?.metrics?.totalRefundsPendingCount ?? 0}</strong>
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-glass"
                    onClick={() => setSection('live-trips')}
                  >
                    Live Monitor ({liveTripsMonitor.length})
                  </button>
                  <button
                    type="button"
                    className="btn-glass"
                    onClick={() => setSection('reconciliation')}
                  >
                    Refund Queue ({finOverview?.metrics?.totalRefundsPendingCount ?? 0})
                  </button>
                </div>
              </div>
            )}

            {pendingOpsCount > 0 && section !== 'operators' && (
              <div className="lock-gate" style={{ padding: 16 }}>
                <div className="toolbar-line">
                  <strong>
                    {pendingOpsCount} New Operator Application(s) Waiting for Verification!
                  </strong>
                  <button
                    className="btn-primary"
                    onClick={() => setSection('operators')}
                  >
                    Review &amp; Approve Now →
                  </button>
                </div>
              </div>
            )}

            {section === 'overview' && (
              <>
                <div className="card" style={{ marginBottom: 16 }}>
                  <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <h3 style={{ margin: 0 }}>Platform Financial Overview</h3>
                      <p className="muted" style={{ margin: '2px 0 0' }}>
                        Live accounting figures reconciled directly from captured payments, issued refunds, commissions, and payouts • Window: <strong>{finOverview?.filter?.label || 'All Time'}</strong>
                      </p>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {(
                        [
                          { id: 'all', label: 'All Time' },
                          { id: 'today', label: 'Today' },
                          { id: 'yesterday', label: 'Yesterday' },
                          { id: '7d', label: 'Last 7 Days' },
                          { id: '30d', label: 'Last 30 Days' },
                          { id: 'this_month', label: 'This Month' },
                          { id: 'prev_month', label: 'Previous Month' },
                          { id: 'custom', label: 'Custom Range' },
                        ] as const
                      ).map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          className={`chip ${finRange === r.id ? 'active' : ''}`}
                          onClick={() => setFinRange(r.id)}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {finRange === 'custom' && (
                    <div className="inline-edit" style={{ marginTop: 10, maxWidth: 460 }}>
                      <label style={{ fontSize: 12 }}>From:</label>
                      <input
                        type="date"
                        value={finCustomStart}
                        onChange={(e) => setFinCustomStart(e.target.value)}
                      />
                      <label style={{ fontSize: 12 }}>To:</label>
                      <input
                        type="date"
                        value={finCustomEnd}
                        onChange={(e) => setFinCustomEnd(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                {finOverview?.metrics && (
                  <div className="kpi-grid" style={{ marginBottom: 16 }}>
                    <div className="kpi card">
                      <span>1. Gross Booking Revenue</span>
                      <strong>INR {finOverview.metrics.totalGrossBookingRevenue.toLocaleString()}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.explanations?.totalGrossBookingRevenue}
                      </div>
                    </div>
                    <div className="kpi card accent">
                      <span>2. SafarGo Commission ({finOverview.metrics.commissionRatePct}%)</span>
                      <strong>INR {finOverview.metrics.totalPlatformCommission.toLocaleString()}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.explanations?.totalPlatformCommission}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>3. Total Operator Earnings</span>
                      <strong>INR {finOverview.metrics.totalOperatorEarnings.toLocaleString()}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.explanations?.totalOperatorEarnings}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>4. Total Money Received</span>
                      <strong>INR {finOverview.metrics.totalMoneyReceived.toLocaleString()}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.metrics.totalMoneyReceivedCount} order(s) captured • {finOverview.explanations?.totalMoneyReceived}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>5. Total Refunds Issued</span>
                      <strong style={{ color: '#0F766E' }}>
                        INR {finOverview.metrics.totalRefundsIssued.toLocaleString()}
                      </strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.metrics.totalRefundsIssuedCount} approved • {finOverview.explanations?.totalRefundsIssued}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>6. Total Refunds Pending</span>
                      <strong style={{ color: '#B45309' }}>
                        INR {finOverview.metrics.totalRefundsPending.toLocaleString()}
                      </strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.metrics.totalRefundsPendingCount} awaiting review • {finOverview.explanations?.totalRefundsPending}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>7. Total Refunds Rejected</span>
                      <strong style={{ color: '#991B1B' }}>
                        INR {finOverview.metrics.totalRefundsRejected.toLocaleString()}
                      </strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.metrics.totalRefundsRejectedCount} declined • Reopenable anytime
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>8. Paid to Operators</span>
                      <strong style={{ color: '#065F46' }}>
                        INR {finOverview.metrics.totalPaidToOperators.toLocaleString()}
                      </strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.explanations?.totalPaidToOperators}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>9. Outstanding Operator Payable</span>
                      <strong style={{ color: '#0F172A' }}>
                        INR {finOverview.metrics.totalOutstandingOperatorPayments.toLocaleString()}
                      </strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.explanations?.totalOutstandingOperatorPayments}
                      </div>
                    </div>
                    <div className="kpi card">
                      <span>10. Total Failed Payments</span>
                      <strong style={{ color: '#B91C1C' }}>
                        INR {finOverview.metrics.totalFailedPayments.toLocaleString()}
                      </strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {finOverview.metrics.totalFailedPaymentsCount} failed payment order(s)
                      </div>
                    </div>
                  </div>
                )}

                {report && (
                  <div className="overview-split" style={{ marginBottom: 16 }}>
                    <div className="card">
                      <div className="toolbar-line" style={{ marginBottom: 10 }}>
                        <div>
                          <h3 style={{ margin: 0 }}>Daily Revenue Analytics</h3>
                          <p className="muted">
                            Real captured booking revenue across recent days ({bookings.length} total bookings • {passengers.length} passengers)
                          </p>
                        </div>
                        <span className="pill teal">{report.totalTrips ?? 0} Scheduled Trips</span>
                      </div>
                      {Array.isArray(report.dailyRevenue) && report.dailyRevenue.length > 0 ? (
                        (() => {
                          const maxAmt = Math.max(
                            1,
                            ...report.dailyRevenue.map((d: any) => Number(d.amount) || 0)
                          );
                          return (
                            <div className="analytics-bars">
                              {report.dailyRevenue.slice(-7).map((d: any) => {
                                const amt = Number(d.amount) || 0;
                                const pct = Math.max(4, Math.round((amt / maxAmt) * 100));
                                return (
                                  <div key={d.date} className="analytics-bar-row">
                                    <span style={{ fontWeight: 700, color: '#334155' }}>{d.date}</span>
                                    <div className="analytics-bar-track">
                                      <div className="analytics-bar-fill" style={{ width: `${pct}%` }} />
                                    </div>
                                    <strong style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                                      INR {amt.toLocaleString()}
                                    </strong>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()
                      ) : (
                        <div className="empty-box" style={{ marginTop: 10 }}>
                          <div>
                            <strong>No captured bookings in this window</strong>
                            <p className="muted">
                              Revenue bars appear automatically once passenger payments are confirmed.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="card">
                      <div className="toolbar-line" style={{ marginBottom: 10 }}>
                        <div>
                          <h3 style={{ margin: 0 }}>Ecosystem &amp; Trip Lifecycle</h3>
                          <p className="muted">
                            {report.activeOperators ?? 0} Active Ops • {agents.length} Agencies • {(bookings || []).filter((b: any) => b.status === 'confirmed' || b.status === 'onboarded').length} Active Bookings
                          </p>
                        </div>
                      </div>
                      {report.lifecycleCounts && (
                        <div className="analytics-bars" style={{ marginBottom: 14 }}>
                          {(() => {
                            const entries = Object.entries(report.lifecycleCounts);
                            const maxC = Math.max(1, ...entries.map(([, c]) => Number(c) || 0));
                            return entries.map(([state, count]) => {
                              const n = Number(count) || 0;
                              const pct = n > 0 ? Math.max(6, Math.round((n / maxC) * 100)) : 2;
                              return (
                                <div key={state} className="analytics-bar-row">
                                  <span style={{ fontWeight: 700, textTransform: 'uppercase', fontSize: 11 }}>{state.replace(/_/g, ' ')}</span>
                                  <div className="analytics-bar-track">
                                    <div
                                      className="analytics-bar-fill"
                                      style={{
                                        width: `${pct}%`,
                                        background: state === 'in_progress' ? '#16a34a' : state === 'cancelled' ? '#ef4444' : '#0f766e',
                                      }}
                                    />
                                  </div>
                                  <strong style={{ textAlign: 'right' }}>{n} trips</strong>
                                </div>
                              );
                            });
                          })()}
                        </div>
                      )}
                      <div className="quick-dispatch-grid">
                        <button
                          type="button"
                          className="quick-dispatch-tile"
                          onClick={() => setSection('operators')}
                        >
                          <div className="quick-dispatch-icon">
                            <Users size={16} />
                          </div>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: 12.5 }}>Accounts &amp; KYC</div>
                            <div className="muted" style={{ fontSize: 11 }}>{pendingOpsCount} pending approval</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="quick-dispatch-tile"
                          onClick={() => setSection('reconciliation')}
                        >
                          <div className="quick-dispatch-icon" style={{ background: '#fef3c7', color: '#92400e' }}>
                            <Receipt size={16} />
                          </div>
                          <div>
                            <div style={{ fontWeight: 800, fontSize: 12.5 }}>Refund Queue</div>
                            <div className="muted" style={{ fontSize: 11 }}>{finOverview?.metrics?.totalRefundsPendingCount ?? 0} awaiting review</div>
                          </div>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {finOverview?.failedPaymentOrders?.length > 0 && (
                  <div className="card" style={{ marginBottom: 16 }}>
                    <h3>Failed Payment Attempts ({finOverview.failedPaymentOrders.length})</h3>
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Order ID</th>
                            <th>Customer</th>
                            <th>Amount</th>
                            <th>Method</th>
                            <th>Failure Reason</th>
                            <th>Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {finOverview.failedPaymentOrders.map((f: any) => (
                            <tr key={f.orderId}>
                              <td><code>{f.orderId}</code></td>
                              <td>{f.passengerName} ({f.passengerPhone})</td>
                              <td><strong>{f.currency} {f.amount}</strong></td>
                              <td>{(f.paymentMethod || '').toUpperCase()}</td>
                              <td style={{ color: '#991B1B' }}>{f.failureReason || 'Declined'}</td>
                              <td>{new Date(f.createdAt).toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <LiveFleetMap />
              </>
            )}

            {section === 'operators' && (
              <>
              {/* CENTRALIZED ACCOUNT DIRECTORY */}
              <div className="card" style={{ marginBottom: 18 }}>
                <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <h3 style={{ margin: 0 }}>Centralized Account Directory ({accDirectory?.counts?.all ?? 0})</h3>
                    <p className="muted" style={{ margin: '2px 0 0' }}>
                      Search &amp; manage Customers, Operators, Agencies, Drivers &amp; Admin accounts. Click any account to inspect complete financial, trip, ticket, and KYC history.
                    </p>
                  </div>
                  <input
                    style={{ maxWidth: 280 }}
                    placeholder="Search name, email, phone, ID..."
                    value={accSearch}
                    onChange={(e) => setAccSearch(e.target.value)}
                  />
                </div>
                <div className="chip-row" style={{ marginTop: 10, marginBottom: 8 }}>
                  {(
                    [
                      { id: 'all', label: `All (${accDirectory?.counts?.all ?? 0})` },
                      { id: 'customer', label: `Customers (${accDirectory?.counts?.customers ?? 0})` },
                      { id: 'operator', label: `Operators (${accDirectory?.counts?.operators ?? 0})` },
                      { id: 'agent', label: `Agencies (${accDirectory?.counts?.agents ?? 0})` },
                      { id: 'driver', label: `Drivers (${accDirectory?.counts?.drivers ?? 0})` },
                      { id: 'admin', label: `Admins (${accDirectory?.counts?.admins ?? 0})` },
                    ] as const
                  ).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className={`chip ${accRoleFilter === r.id ? 'active' : ''}`}
                      onClick={() => setAccRoleFilter(r.id)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
                <div className="chip-row" style={{ marginBottom: 12 }}>
                  {(
                    [
                      { id: 'all', label: 'All Statuses' },
                      { id: 'pending', label: `Pending (${accDirectory?.counts?.pending ?? 0})` },
                      { id: 'approved', label: `Approved (${accDirectory?.counts?.approved ?? 0})` },
                      { id: 'suspended', label: `Suspended (${accDirectory?.counts?.suspended ?? 0})` },
                      { id: 'rejected', label: `Rejected (${accDirectory?.counts?.rejected ?? 0})` },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`chip ${accStatusFilter === s.id ? 'active' : ''}`}
                      onClick={() => setAccStatusFilter(s.id)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Account &amp; Role</th>
                        <th>Email / Phone</th>
                        <th>Summary</th>
                        <th>Status</th>
                        <th>Control</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(accDirectory?.accounts ?? [])
                        .filter((acc) => {
                          if (accRoleFilter !== 'all' && acc.role !== accRoleFilter) return false;
                          if (accStatusFilter !== 'all' && acc.status !== accStatusFilter) return false;
                          const q = accSearch.trim().toLowerCase();
                          if (q) {
                            const hay = `${acc.id} ${acc.name} ${acc.email} ${acc.phone} ${acc.subtitle}`.toLowerCase();
                            if (!hay.includes(q)) return false;
                          }
                          return true;
                        })
                        .slice(0, 60)
                        .map((acc) => (
                          <tr key={`${acc.role}-${acc.id}`}>
                            <td>
                              <strong>{acc.name}</strong>{' '}
                              <span className="pill">{acc.role.toUpperCase()}</span>
                              <div className="muted" style={{ fontSize: 11 }}>ID: <code>{acc.id}</code></div>
                            </td>
                            <td>
                              <div><code>{acc.email || '—'}</code></div>
                              <div className="muted">{acc.phone || '—'}</div>
                            </td>
                            <td className="muted">{acc.subtitle}</td>
                            <td>
                              <span
                                className={`pill ${
                                  acc.status === 'approved'
                                    ? 'green'
                                    : acc.status === 'suspended' || acc.status === 'rejected'
                                      ? 'red'
                                      : 'amber'
                                }`}
                              >
                                {acc.status.toUpperCase()}
                              </span>
                            </td>
                            <td className="action-cell">
                              {(acc.role === 'customer' || acc.role === 'operator' || acc.role === 'agent') && (
                                <button
                                  type="button"
                                  className="btn-sm"
                                  onClick={async () => {
                                    setBusyId(acc.id);
                                    try {
                                      const res = await webApi.getAdminAccountDetail(acc.role, acc.id);
                                      setAccountDetailModal({
                                        role: acc.role,
                                        id: acc.id,
                                        detail: res.detail,
                                        tab: 'overview',
                                      });
                                    } catch (err) {
                                      setNotice((err as Error).message);
                                    } finally {
                                      setBusyId(null);
                                    }
                                  }}
                                >
                                  <Eye size={12} /> View Account
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="two-col">
                <div className="card">
                  <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <h3>Operator Accounts &amp; KYC Verification ({operators.length})</h3>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(
                        [
                          { id: 'ALL', label: `All (${operators.length})` },
                          {
                            id: 'pending',
                            label: `Pending (${operators.filter((o) => (o.accountStatus || 'pending') === 'pending').length})`,
                          },
                          {
                            id: 'active',
                            label: `Approved (${operators.filter((o) => o.accountStatus === 'active').length})`,
                          },
                          {
                            id: 'suspended',
                            label: `Suspended (${operators.filter((o) => o.accountStatus === 'suspended').length})`,
                          },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`chip ${kycFilter === f.id ? 'active' : ''}`}
                          onClick={() => setKycFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {operators.length === 0 ? (
                    <p className="muted">
                      No operators have signed up yet. Operators sign up via the Operator Portal at `/operator`.
                    </p>
                  ) : (
                    <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Company &amp; License</th>
                          <th>App Login</th>
                          <th>Status</th>
                          <th>Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {operators
                          .filter((op) =>
                            kycFilter === 'ALL'
                              ? true
                              : (op.accountStatus || 'pending') === kycFilter
                          )
                          .map((op) => {
                            const st = op.accountStatus || 'pending';
                            const label =
                              st === 'active'
                                ? 'APPROVED'
                                : st === 'suspended'
                                  ? 'SUSPENDED'
                                  : 'PENDING';
                            return (
                              <tr key={op.id}>
                                <td>
                                  <strong>{op.name}</strong> ({op.code})
                                  <div className="muted">
                                    {op.hqCity || 'Hyderabad'} • {op.licenseNumber}
                                    {op.mobileVerified ? ' • SMS Verified ✓' : ''}
                                  </div>
                                </td>
                                <td><code>{op.loginEmail || op.contactEmail}</code></td>
                                <td>
                                  <span
                                    className={`pill ${
                                      st === 'active'
                                        ? 'green'
                                        : st === 'suspended'
                                          ? 'red'
                                          : 'amber'
                                    }`}
                                  >
                                    {label}
                                  </span>
                                </td>
                                <td className="action-cell">
                                  {st !== 'active' && (
                                    <button
                                      type="button"
                                      className="btn-sm green"
                                      disabled={busyId === op.id}
                                      onClick={async () => {
                                        setBusyId(op.id);
                                        try {
                                          await webApi.setOperatorStatus(op.id, 'active');
                                          setNotice(
                                            `Approved ${op.name}! Operator status changed to APPROVED.`
                                          );
                                          await loadAll();
                                        } catch (err) {
                                          setNotice((err as Error).message);
                                        } finally {
                                          setBusyId(null);
                                        }
                                      }}
                                    >
                                      <CheckSquare size={12} /> {st === 'suspended' ? 'Re-Approve' : 'Approve'}
                                    </button>
                                  )}
                                  {st !== 'suspended' && (
                                    <button
                                      type="button"
                                      className="btn-sm red"
                                      disabled={busyId === op.id}
                                      onClick={async () => {
                                        setBusyId(op.id);
                                        try {
                                          await webApi.setOperatorStatus(op.id, 'suspended');
                                          setNotice(`Suspended ${op.name}.`);
                                          await loadAll();
                                        } catch (err) {
                                          setNotice((err as Error).message);
                                        } finally {
                                          setBusyId(null);
                                        }
                                      }}
                                    >
                                      Suspend
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>

                <div className="card">
                  <h3>Registered Passenger Accounts ({passengers.length})</h3>
                  {passengers.length === 0 ? (
                    <p className="muted">
                      No passengers registered yet. Passengers sign up in the SafarGo Customer Portal.
                    </p>
                  ) : (
                    <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Passenger</th>
                          <th>Trips</th>
                          <th>Spent</th>
                          <th>Loyalty</th>
                          <th>Account Control</th>
                        </tr>
                      </thead>
                      <tbody>
                        {passengers.map((p) => (
                          <tr key={p.id}>
                            <td>
                              <strong>{p.name}</strong>
                              <div className="muted">
                                {p.email} • {p.phone}
                              </div>
                            </td>
                            <td>{p.totalBookings}</td>
                            <td>INR {p.totalSpent}</td>
                            <td>{p.loyaltyPoints} pts ({p.tier})</td>
                            <td className="action-cell">
                              <span
                                className={`pill ${p.accountStatus === 'suspended' ? 'red' : 'green'}`}
                              >
                                {p.accountStatus || 'active'}
                              </span>
                              <button
                                type="button"
                                className={`btn-sm ${p.accountStatus === 'suspended' ? 'green' : 'red'}`}
                                disabled={busyId === p.id}
                                onClick={async () => {
                                  setBusyId(p.id);
                                  try {
                                    const next =
                                      p.accountStatus === 'suspended' ? 'active' : 'suspended';
                                    await webApi.updateAdminPassengerStatus(p.id, next);
                                    setNotice(`Customer ${p.name} marked ${next}.`);
                                    await loadAll();
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                              >
                                {p.accountStatus === 'suspended' ? 'Activate' : 'Suspend'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>
              </div>

              {agents.length > 0 && (
                <div className="card" style={{ marginTop: 18 }}>
                  <h3>
                    <Users size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                    Registered Travel Agencies / Agents ({agents.length})
                  </h3>
                  <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Agency Name</th>
                        <th>Email / Code</th>
                        <th>Contact</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {agents.map((ag) => (
                        <tr key={ag.id}>
                          <td>
                            <strong>{ag.agencyName}</strong>
                            <div className="muted">License: {ag.licenseNumber}</div>
                          </td>
                          <td>
                            <code>{ag.email}</code> ({ag.agencyCode})
                          </td>
                          <td>
                            {ag.contactName} • {ag.phone}
                          </td>
                          <td>
                            <span className={`pill ${ag.accountStatus === 'active' ? 'green' : ag.accountStatus === 'suspended' ? 'red' : 'amber'}`}>
                              {ag.accountStatus === 'active' ? 'APPROVED' : ag.accountStatus === 'suspended' ? 'SUSPENDED' : 'PENDING'}
                            </span>
                          </td>
                          <td className="action-cell">
                            {ag.accountStatus !== 'active' && (
                              <button
                                type="button"
                                className="btn-sm green"
                                disabled={busyId === ag.id}
                                onClick={async () => {
                                  setBusyId(ag.id);
                                  try {
                                    await webApi.setAgentStatus(ag.id, 'active');
                                    setNotice(`Approved travel agency ${ag.agencyName}.`);
                                    await loadAll();
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                              >
                                Approve
                              </button>
                            )}
                            {ag.accountStatus !== 'suspended' && (
                              <button
                                type="button"
                                className="btn-sm red"
                                disabled={busyId === ag.id}
                                onClick={async () => {
                                  setBusyId(ag.id);
                                  try {
                                    await webApi.setAgentStatus(ag.id, 'suspended');
                                    setNotice(`Suspended travel agency ${ag.agencyName}.`);
                                    await loadAll();
                                  } finally {
                                    setBusyId(null);
                                  }
                                }}
                              >
                                Suspend
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              )}
              </>
            )}

            {section === 'reconciliation' && (
              <div className="card">
                <h3>Payment Reconciliation &amp; All Bookings ({bookings.length})</h3>
                {reconciliation.length === 0 ? (
                  <p className="muted">No bookings recorded yet.</p>
                ) : (
                  <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Txn ID</th>
                        <th>PNR</th>
                        <th>Method</th>
                        <th>Operator</th>
                        <th>Gross</th>
                        <th>Commission</th>
                        <th>Refund</th>
                        <th>Net Cleared</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reconciliation.map((r) => (
                        <tr key={r.bookingId}>
                          <td><code>{r.transactionId}</code></td>
                          <td><strong>{r.pnr}</strong></td>
                          <td>{r.paymentMethod.toUpperCase()}</td>
                          <td>{r.operatorName}</td>
                          <td>INR {r.grossAmount}</td>
                          <td>INR {r.commissionAmount}</td>
                          <td>INR {r.refundAmount}</td>
                          <td><strong>INR {r.netCleared}</strong></td>
                          <td><span className="pill green">{r.reconciledStatus}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </div>
            )}

            {section === 'commissions' && (
              <div className="dash-stack">
                <div className="card">
                  <div className="toolbar-line">
                    <h3>Commission Calculations &amp; Financial Ledger</h3>
                    <button
                      className="btn-outline"
                      onClick={() => {
                        const rows = (catalog.ledgerEntries || []).map((e) => [
                          e.id,
                          e.createdAt,
                          e.eventType,
                          e.bookingId || '',
                          e.grossAmount,
                          e.taxAmount,
                          e.commissionAmount,
                          e.operatorNetAmount,
                          e.refundAmount,
                          e.status,
                          `"${(e.description || '').replace(/"/g, '""')}"`,
                        ]);
                        const csv = [
                          [
                            'LedgerId',
                            'Timestamp',
                            'Event',
                            'BookingId',
                            'Gross',
                            'Tax',
                            'Commission',
                            'OperatorNet',
                            'Refund',
                            'Status',
                            'Description',
                          ].join(','),
                          ...rows.map((r) => r.join(',')),
                        ].join('\n');
                        const blob = new Blob([csv], { type: 'text/csv' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `safargo-financial-ledger.csv`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      Download Financial Statement (CSV)
                    </button>
                  </div>
                  <div className="inline-edit" style={{ marginBottom: 14, maxWidth: 420 }}>
                    <label style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>
                      Platform Commission %:
                    </label>
                    <input
                      type="number"
                      value={commRate}
                      onChange={(e) => setCommRate(Number(e.target.value))}
                    />
                    <button
                      onClick={async () => {
                        await webApi.setCommissionRate(commRate);
                        setNotice(`Updated global commission rate to ${commRate}%.`);
                        loadAll();
                      }}
                    >
                      Update Rate
                    </button>
                  </div>
                  <div className="table-wrap">
                    <table className="data-table">
                    <thead>
                      <tr>
                        <th>Operator</th>
                        <th>Bookings</th>
                        <th>Gross Sales</th>
                        <th>Platform Commission</th>
                        <th>Refunds / Penalties</th>
                        <th>Operator Earnings</th>
                        <th>Already Paid</th>
                        <th>Remaining Due</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(report?.settlements ?? []).map((s: any) => (
                        <tr key={s.operatorId}>
                          <td><strong>{s.operatorName}</strong></td>
                          <td>{s.bookingCount}</td>
                          <td>{s.currency || 'INR'} {s.grossSales}</td>
                          <td>{s.currency || 'INR'} {s.commissionDeducted}</td>
                          <td>{s.currency || 'INR'} {(s.refundDeductions ?? 0) + (s.otherCharges ?? 0)}</td>
                          <td><strong>{s.currency || 'INR'} {s.netSettlement}</strong></td>
                          <td style={{ color: '#065F46' }}>{s.currency || 'INR'} {s.alreadyPaid ?? 0}</td>
                          <td><strong style={{ color: '#0F766E' }}>{s.currency || 'INR'} {s.remainingPayable ?? s.netSettlement}</strong></td>
                          <td className="action-cell">
                            <button
                              type="button"
                              className="btn-sm green"
                              disabled={(s.remainingPayable ?? s.netSettlement) <= 0}
                              onClick={() => {
                                setPayoutModalOp(s);
                                setPayoutForm({
                                  amountPaid: String(s.remainingPayable ?? s.netSettlement),
                                  paymentMethod: 'bank_transfer',
                                  transactionReference: '',
                                  notes: `Settlement payout to ${s.operatorName}`,
                                  status: 'paid',
                                });
                              }}
                            >
                              Pay Settlement
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    </table>
                  </div>
                </div>

                {/* OPERATOR SETTLEMENT PAYOUT HISTORY & RETRY */}
                <div className="card">
                  <h3>Operator Settlement Payout Records ({settlementsList.length})</h3>
                  {settlementsList.length === 0 ? (
                    <p className="muted">No operator settlement disbursements recorded yet.</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Settlement Ref</th>
                            <th>Operator</th>
                            <th>Amount Paid</th>
                            <th>Method</th>
                            <th>Remaining Balance</th>
                            <th>Status</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {settlementsList.map((stl) => (
                            <tr key={stl.id}>
                              <td>
                                <code>{stl.settlementRef}</code>
                                <div className="muted">{new Date(stl.paidAt || stl.createdAt).toLocaleString()}</div>
                              </td>
                              <td><strong>{stl.operatorName}</strong></td>
                              <td><strong>{stl.currency} {stl.amountPaid}</strong></td>
                              <td>{stl.paymentMethod.toUpperCase()}</td>
                              <td>{stl.currency} {stl.remainingBalanceAfter}</td>
                              <td>
                                <span
                                  className={`pill ${
                                    stl.status === 'paid'
                                      ? 'green'
                                      : stl.status === 'failed'
                                        ? 'red'
                                        : 'amber'
                                  }`}
                                >
                                  {stl.status.toUpperCase()}
                                </span>
                                {stl.failureReason && (
                                  <div className="muted" style={{ color: '#991B1B', fontSize: 11 }}>
                                    {stl.failureReason}
                                  </div>
                                )}
                              </td>
                              <td>
                                {stl.status !== 'paid' ? (
                                  <button
                                    type="button"
                                    className="btn-sm green"
                                    disabled={busyId === stl.id}
                                    onClick={async () => {
                                      setBusyId(stl.id);
                                      try {
                                        await webApi.retryAdminSettlement(stl.id);
                                        setNotice(`Retried and settled ${stl.settlementRef}!`);
                                        await loadAll();
                                      } catch (err) {
                                        setNotice((err as Error).message);
                                      } finally {
                                        setBusyId(null);
                                      }
                                    }}
                                  >
                                    <RefreshCw size={12} /> Retry &amp; Pay
                                  </button>
                                ) : (
                                  <span className="muted" style={{ fontSize: 11 }}>
                                    Paid ({stl.createdBy})
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="card">
                  <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <h3>Immutable Platform Financial Ledger ({(catalog.ledgerEntries || []).length})</h3>
                    <select
                      value={ledgerTypeFilter}
                      onChange={(e) => setLedgerTypeFilter(e.target.value)}
                      style={{ maxWidth: 220 }}
                    >
                      <option value="all">All Event Types</option>
                      <option value="payment_captured">Payment Captured</option>
                      <option value="payment_failed">Payment Failed</option>
                      <option value="refund_requested">Refund Requested</option>
                      <option value="refund_rejected">Refund Rejected</option>
                      <option value="refund_reopened">Refund Reopened</option>
                      <option value="refund_issued">Refund Issued</option>
                      <option value="settlement_payout">Settlement Payout</option>
                      <option value="settlement_failed">Settlement Failed</option>
                      <option value="operator_penalty">Operator Penalty</option>
                      <option value="manual_adjustment">Manual Adjustment</option>
                    </select>
                  </div>
                  <form
                    className="inline-edit"
                    style={{ marginBottom: 14, flexWrap: 'wrap' }}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await webApi.addAdminLedgerAdjustment({
                        operatorId: ledgerAdj.operatorId || undefined,
                        amount: Number(ledgerAdj.amount),
                        description: ledgerAdj.description,
                      });
                      setLedgerAdj({ operatorId: '', amount: '', description: '' });
                      setNotice('Recorded manual financial ledger adjustment.');
                      loadAll();
                    }}
                  >
                    <select
                      value={ledgerAdj.operatorId}
                      onChange={(e) => setLedgerAdj({ ...ledgerAdj, operatorId: e.target.value })}
                    >
                      <option value="">Platform / Unassigned</option>
                      {operators.map((op) => (
                        <option key={op.id} value={op.id}>{op.name}</option>
                      ))}
                    </select>
                    <input
                      required
                      type="number"
                      placeholder="Net delta (+/- INR)"
                      value={ledgerAdj.amount}
                      onChange={(e) => setLedgerAdj({ ...ledgerAdj, amount: e.target.value })}
                    />
                    <input
                      required
                      placeholder="Adjustment reason"
                      value={ledgerAdj.description}
                      onChange={(e) => setLedgerAdj({ ...ledgerAdj, description: e.target.value })}
                    />
                    <button type="submit" className="btn-primary">Post Adjustment</button>
                  </form>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Event</th>
                          <th>Description</th>
                          <th>Gross</th>
                          <th>Tax</th>
                          <th>Commission</th>
                          <th>Operator Net</th>
                          <th>Refund</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(catalog.ledgerEntries || [])
                          .filter((e: any) =>
                            ledgerTypeFilter === 'all' ? true : e.eventType === ledgerTypeFilter
                          )
                          .slice(0, 60)
                          .map((e: any) => (
                          <tr key={e.id}>
                            <td>
                              <span className="pill">{e.eventType}</span>
                              {e.transactionId && (
                                <div className="muted" style={{ fontSize: 10 }}>
                                  <code>{e.transactionId}</code>
                                </div>
                              )}
                            </td>
                            <td>
                              {e.description}
                              <div className="muted">{new Date(e.createdAt).toLocaleString()}</div>
                            </td>
                            <td>INR {e.grossAmount}</td>
                            <td>INR {e.taxAmount}</td>
                            <td>INR {e.commissionAmount}</td>
                            <td><strong>INR {e.operatorNetAmount}</strong></td>
                            <td>INR {e.refundAmount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {section === 'complaints' && (
              <div className="dash-stack">
                <div className="card">
                  <h3>Customer Complaints &amp; Support Tickets</h3>
                  {complaints.length === 0 ? (
                    <p className="muted">No support tickets submitted yet.</p>
                  ) : (
                    complaints.map((c) => (
                      <div key={c.id} className="complaint-box">
                        <div className="toolbar-line">
                          <strong>{c.subject}</strong>
                          <span className={`pill ${c.status === 'resolved' ? 'green' : 'amber'}`}>{c.status}</span>
                        </div>
                        <p className="muted">{c.message}</p>
                        {c.status === 'resolved' ? (
                          <div style={{ fontSize: 12, color: '#166534', fontWeight: 600 }}>
                            ✓ Resolved{c.adminReply ? `: ${c.adminReply}` : ''}
                          </div>
                        ) : (
                          <div className="inline-edit">
                            <input
                              placeholder="Write resolution reply..."
                              value={replyDraft[c.id] ?? ''}
                              onChange={(e) =>
                                setReplyDraft({ ...replyDraft, [c.id]: e.target.value })
                              }
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                if (!replyDraft[c.id]) return;
                                await webApi.replyComplaint(c.id, replyDraft[c.id], 'resolved');
                                setReplyDraft({ ...replyDraft, [c.id]: '' });
                                setNotice(`Resolved complaint ${c.id}.`);
                                loadAll();
                              }}
                            >
                              Resolve
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="card">
                  <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
                    <h3>Refunds Approval &amp; Tracker ({refunds.length})</h3>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(
                        [
                          { id: 'ALL', label: `All (${refunds.length})` },
                          {
                            id: 'pending_admin',
                            label: `Pending Approval (${
                              refunds.filter(
                                (r) =>
                                  r.refundStatus === 'pending_admin' ||
                                  r.refundStatus === 'processing'
                              ).length
                            })`,
                          },
                          {
                            id: 'refunded',
                            label: `Approved (${
                              refunds.filter((r) => r.refundStatus === 'refunded').length
                            })`,
                          },
                          {
                            id: 'rejected',
                            label: `Declined (${
                              refunds.filter((r) => r.refundStatus === 'rejected').length
                            })`,
                          },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={`chip ${refundFilter === f.id ? 'active' : ''}`}
                          onClick={() => setRefundFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {refunds.length === 0 ? (
                    <p className="muted">No refund requests recorded yet.</p>
                  ) : (
                    <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>PNR</th>
                          <th>Passenger &amp; Reason</th>
                          <th>Eligible Refund</th>
                          <th>Status</th>
                          <th>Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {refunds
                          .filter((r) => {
                            if (refundFilter === 'ALL') return true;
                            if (refundFilter === 'pending_admin') {
                              return (
                                r.refundStatus === 'pending_admin' ||
                                r.refundStatus === 'processing'
                              );
                            }
                            return r.refundStatus === refundFilter;
                          })
                          .map((r) => {
                            const isPending =
                              r.refundStatus === 'pending_admin' ||
                              r.refundStatus === 'processing';
                            const statusLabel = isPending
                              ? 'PENDING APPROVAL'
                              : r.refundStatus === 'refunded'
                                ? 'APPROVED & REFUNDED'
                                : r.refundStatus === 'rejected'
                                  ? 'DECLINED'
                                  : (r.refundStatus || 'NONE').toUpperCase();
                            return (
                              <tr key={r.id}>
                                <td>
                                  <strong>{r.pnr}</strong>
                                  <div className="muted">{r.cancelledBy || 'customer'}</div>
                                </td>
                                <td>
                                  {r.passengerName}
                                  {r.cancellationReason && (
                                    <div className="muted" style={{ fontSize: 11, color: '#991B1B' }}>
                                      Reason: {r.cancellationReason}
                                    </div>
                                  )}
                                  {r.refundRejectedReason && (
                                    <div className="muted" style={{ fontSize: 11, color: '#991B1B' }}>
                                      Decline note: {r.refundRejectedReason}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  INR {r.refundAmount ?? 0}
                                  {(r.cancellationFee ?? 0) > 0 && (
                                    <div className="muted" style={{ fontSize: 11 }}>
                                      Fee: INR {r.cancellationFee}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <span
                                    className={`pill ${
                                      r.refundStatus === 'refunded'
                                        ? 'green'
                                        : isPending
                                          ? 'amber'
                                          : 'red'
                                    }`}
                                  >
                                    {statusLabel}
                                  </span>
                                </td>
                                <td className="action-cell">
                                  <button
                                    type="button"
                                    className="btn-sm"
                                    onClick={() => {
                                      setRefundModal(r);
                                      setRefundDecisionReason('');
                                    }}
                                  >
                                    <Eye size={12} /> Inspect
                                  </button>
                                  {isPending ? (
                                    <>
                                      <button
                                        type="button"
                                        className="btn-sm green"
                                        disabled={busyId === r.id}
                                        onClick={async () => {
                                          setBusyId(r.id);
                                          try {
                                            await webApi.decideAdminRefund(r.id, 'approve');
                                            setNotice(
                                              `Approved & processed refund INR ${r.requestedRefundAmount ?? r.refundAmount ?? 0} for ${r.pnr}.`
                                            );
                                            await loadAll();
                                          } catch (err) {
                                            setNotice((err as Error).message);
                                          } finally {
                                            setBusyId(null);
                                          }
                                        }}
                                      >
                                        <CheckSquare size={12} /> Approve Refund
                                      </button>
                                      <button
                                        type="button"
                                        className="btn-sm red"
                                        disabled={busyId === r.id}
                                        onClick={async () => {
                                          setBusyId(r.id);
                                          try {
                                            await webApi.decideAdminRefund(
                                              r.id,
                                              'reject',
                                              'Declined after policy review'
                                            );
                                            setNotice(`Declined refund request for ${r.pnr}. You can reopen it anytime.`);
                                            await loadAll();
                                          } catch (err) {
                                            setNotice((err as Error).message);
                                          } finally {
                                            setBusyId(null);
                                          }
                                        }}
                                      >
                                        Reject
                                      </button>
                                    </>
                                  ) : r.refundStatus === 'rejected' ? (
                                    <button
                                      type="button"
                                      className="btn-sm amber"
                                      disabled={busyId === r.id}
                                      onClick={async () => {
                                        setBusyId(r.id);
                                        try {
                                          await webApi.decideAdminRefund(
                                            r.id,
                                            'reopen',
                                            'Reopened by Admin for review'
                                          );
                                          setNotice(
                                            `Reopened previously rejected refund for ${r.pnr} (INR ${r.requestedRefundAmount ?? 0}).`
                                          );
                                          await loadAll();
                                        } catch (err) {
                                          setNotice((err as Error).message);
                                        } finally {
                                          setBusyId(null);
                                        }
                                      }}
                                    >
                                      <RefreshCw size={12} /> Reopen
                                    </button>
                                  ) : r.refundStatus === 'failed' ? (
                                    <button
                                      type="button"
                                      className="btn-sm green"
                                      disabled={busyId === r.id}
                                      onClick={async () => {
                                        setBusyId(r.id);
                                        try {
                                          await webApi.retryAdminRefund(r.id, 'Retried from Refund Queue');
                                          setNotice(`Retried and processed refund for ${r.pnr}.`);
                                          await loadAll();
                                        } catch (err) {
                                          setNotice((err as Error).message);
                                        } finally {
                                          setBusyId(null);
                                        }
                                      }}
                                    >
                                      <RefreshCw size={12} /> Retry Payout
                                    </button>
                                  ) : (
                                    <span className="muted" style={{ fontSize: 11 }}>
                                      {r.refundApprovedAt
                                        ? `Approved ${new Date(r.refundApprovedAt).toLocaleDateString()}`
                                        : 'Completed'}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'reviews' && (
              <div className="two-col">
                <div className="card">
                  <h3>Bus Operator Reviews &amp; Escalations ({reviews.length})</h3>
                  <p className="muted" style={{ marginBottom: 12 }}>
                    If a review requires attention and the operator has not responded yet, SafarGo escalates and alerts the operator immediately.
                  </p>
                  {reviews.length === 0 ? (
                    <p className="muted">No passenger reviews recorded yet.</p>
                  ) : (
                    <div className="dash-stack">
                      {reviews.map((rev) => (
                        <div key={rev.id} className="complaint-box">
                          <div className="toolbar-line">
                            <div>
                              <strong>{rev.operatorName}</strong> • {rev.passengerName} •{' '}
                              <span style={{ color: '#D97706', fontWeight: 800 }}>
                                {rev.rating}★
                              </span>
                            </div>
                            <span
                              className={`pill ${
                                rev.operatorResponse
                                  ? 'green'
                                  : rev.escalationStatus === 'escalated_by_safargo'
                                    ? 'red'
                                    : rev.requiresAttention
                                      ? 'amber'
                                      : ''
                              }`}
                            >
                              {rev.operatorResponse
                                ? 'RESOLVED'
                                : rev.escalationStatus === 'escalated_by_safargo'
                                  ? 'ESCALATED'
                                  : rev.requiresAttention
                                    ? 'NEEDS ATTENTION'
                                    : 'OK'}
                            </span>
                          </div>
                          <p className="muted" style={{ marginTop: 4 }}>
                            {rev.comment || '(Star rating only)'}
                          </p>
                          {rev.operatorResponse ? (
                            <div style={{ fontSize: 12, color: '#166534', marginTop: 6 }}>
                              <strong>Operator Reply:</strong> {rev.operatorResponse}
                            </div>
                          ) : (
                            rev.requiresAttention && (
                              <button
                                className="btn-sm red"
                                style={{ marginTop: 8 }}
                                onClick={async () => {
                                  const escRes = await webApi.escalateAdminReview(rev.id);
                                  const mailMsg = escRes.emailNotification?.sent
                                    ? ` Email sent to ${escRes.emailNotification.to} (${escRes.emailNotification.provider}).`
                                    : escRes.emailNotification?.error
                                      ? ` Email failed: ${escRes.emailNotification.error}`
                                      : '';
                                  setNotice(
                                    `Escalated review ${rev.id} — SafarGo informed ${rev.operatorName} to look into it immediately.${mailMsg}`
                                  );
                                  loadAll();
                                }}
                              >
                                Inform Operator Immediately (Escalate)
                              </button>
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="card">
                  <h3>Operator Late-Cancellation Liabilities ({liabilities.length})</h3>
                  <p className="muted" style={{ marginBottom: 12 }}>
                    Operators failing to cancel low-occupancy trips 24+ hours prior are liable for affected customer bookings &amp; penalties.
                  </p>
                  {liabilities.length === 0 ? (
                    <p className="muted">No late operator trip cancellation liabilities recorded.</p>
                  ) : (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Operator &amp; Route</th>
                          <th>Notice</th>
                          <th>Bookings</th>
                          <th>Customer Refunded</th>
                          <th>Liability Penalty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {liabilities.map((l) => (
                          <tr key={l.id}>
                            <td>
                              <strong>{l.operatorName}</strong>
                              <div className="muted">{l.route}</div>
                            </td>
                            <td>
                              <span className="pill red">{l.hoursBeforeDeparture}h before dep.</span>
                            </td>
                            <td>{l.affectedBookingsCount}</td>
                            <td>
                              {l.currency} {l.totalRefundedToCustomers}
                            </td>
                            <td>
                              <strong style={{ color: '#DC2626' }}>
                                {l.currency} {l.penaltyAmount}
                              </strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {section === 'promos' && (
              <div className="two-col">
              <div className="card">
                <h3>Promotional Campaigns</h3>
                <form
                  className="form-card"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await webApi.createPromo({
                      code: promoForm.code,
                      title: promoForm.title,
                      description: promoForm.description,
                      discountPercent: Number(promoForm.discountPercent),
                      maxDiscount: Number(promoForm.maxDiscount),
                      minSpend: Number(promoForm.minSpend),
                      active: true,
                    });
                    setPromoForm({
                      code: '',
                      title: '',
                      description: '',
                      discountPercent: '15',
                      maxDiscount: '250',
                      minSpend: '400',
                    });
                    loadAll();
                  }}
                >
                  <div className="row-2">
                    <input
                      placeholder="Code (e.g. KSA15)"
                      value={promoForm.code}
                      onChange={(e) =>
                        setPromoForm({ ...promoForm, code: e.target.value })
                      }
                      required
                    />
                    <input
                      placeholder="Campaign Title"
                      value={promoForm.title}
                      onChange={(e) =>
                        setPromoForm({ ...promoForm, title: e.target.value })
                      }
                      required
                    />
                  </div>
                  <input
                    placeholder="Campaign description"
                    value={promoForm.description}
                    onChange={(e) =>
                      setPromoForm({ ...promoForm, description: e.target.value })
                    }
                    required
                  />
                  <div className="row-2">
                    <input
                      placeholder="Discount %"
                      type="number"
                      value={promoForm.discountPercent}
                      onChange={(e) =>
                        setPromoForm({ ...promoForm, discountPercent: e.target.value })
                      }
                    />
                    <input
                      placeholder="Max Discount INR"
                      type="number"
                      value={promoForm.maxDiscount}
                      onChange={(e) =>
                        setPromoForm({ ...promoForm, maxDiscount: e.target.value })
                      }
                    />
                  </div>
                  <button type="submit" className="btn-primary">
                    Launch Campaign
                  </button>
                </form>

                <div className="mini-list" style={{ marginTop: 14 }}>
                  {promos.map((p) => (
                    <div key={p.code} className="toolbar-line mini-item">
                      <span>
                        <strong>{p.code}</strong> — {p.title} ({p.discountPercent}% off up to INR{' '}
                        {p.maxDiscount}){' '}
                        <span className={`pill ${p.active ? 'green' : 'amber'}`}>
                          {p.active ? 'ACTIVE' : 'PAUSED'}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={async () => {
                          await webApi.togglePromo(p.code);
                          loadAll();
                        }}
                      >
                        {p.active ? 'Pause' : 'Activate'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card">
                <h3>Customer Push Notification Broadcasts</h3>
                <p className="muted" style={{ marginBottom: 12 }}>
                  Send periodic push notifications for account anniversaries, national events, or holiday promotions to all SafarGo customer accounts ({passengers.length}).
                </p>
                <form
                  className="form-card"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = await webApi.broadcastPushCampaign(pushForm);
                    setNotice(
                      `Push notification (${pushForm.category}) delivered to ${res.sentCount} customer account(s)!`
                    );
                    setPushForm({ ...pushForm, title: '', body: '' });
                  }}
                >
                  <label className="mini-label">Notification Category</label>
                  <select
                    value={pushForm.category}
                    onChange={(e) =>
                      setPushForm({
                        ...pushForm,
                        category: e.target.value as 'anniversary' | 'event' | 'promo',
                      })
                    }
                  >
                    <option value="anniversary">Anniversary Celebration</option>
                    <option value="event">Special Event / Holiday</option>
                    <option value="promo">Promotional Offer</option>
                  </select>
                  <label className="mini-label">Push Title</label>
                  <input
                    placeholder="e.g. Republic Day — 20% Off Executive Coaches!"
                    value={pushForm.title}
                    onChange={(e) => setPushForm({ ...pushForm, title: e.target.value })}
                    required
                  />
                  <label className="mini-label">Message Body</label>
                  <textarea
                    rows={3}
                    placeholder="Write message delivered to customer phones..."
                    value={pushForm.body}
                    onChange={(e) => setPushForm({ ...pushForm, body: e.target.value })}
                    required
                  />
                  <button type="submit" className="btn-primary">
                    Send Push Notification to All Customers
                  </button>
                </form>
              </div>
              </div>
            )}

            {section === 'catalog' && (
              <div className="dash-stack">
                <div className="card">
                  <h3>Platform Buses ({catalog.buses.length})</h3>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Bus Name / Plate</th>
                          <th>Type &amp; Amenities</th>
                          <th>Capacity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {catalog.buses.map((b) => (
                          <tr key={b.id}>
                            <td>
                              <strong>{b.busName}</strong> ({b.registrationNumber})
                              <div className="muted">{b.operatorName}</div>
                            </td>
                            <td>
                              {b.category} • {(b.amenities || []).join(', ')}
                            </td>
                            <td>{b.totalSeats} seats</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <h3>Route Authorizations ({catalog.routes.length})</h3>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Operator &amp; Route</th>
                          <th>Distance / ETA</th>
                          <th>Approval Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {catalog.routes.map((rt) => (
                          <tr key={rt.id}>
                            <td>
                              <strong>{rt.origin} → {rt.destination}</strong>
                              <div className="muted">{rt.operatorName}</div>
                            </td>
                            <td>{rt.distanceKm} km • {rt.estimatedMinutes} min</td>
                            <td className="action-cell">
                              <span className={`pill ${rt.approved ? 'green' : rt.approvalStatus === 'rejected' ? 'red' : 'amber'}`}>
                                {(rt.approvalStatus || (rt.approved ? 'approved' : 'pending')).toUpperCase()}
                              </span>
                              {!rt.approved && (
                                <button
                                  type="button"
                                  className="btn-sm green"
                                  onClick={async () => {
                                    await webApi.updateAdminRouteApproval(rt.id, 'approved');
                                    setNotice(`Approved route ${rt.origin} -> ${rt.destination}`);
                                    loadAll();
                                  }}
                                >
                                  Approve
                                </button>
                              )}
                              {rt.approvalStatus !== 'rejected' && (
                                <button
                                  type="button"
                                  className="btn-sm red"
                                  onClick={async () => {
                                    await webApi.updateAdminRouteApproval(rt.id, 'rejected');
                                    setNotice(`Rejected route ${rt.origin} -> ${rt.destination}`);
                                    loadAll();
                                  }}
                                >
                                  Reject
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <div className="toolbar-line">
                    <h3>Global Trips, Lifecycle &amp; Policies ({catalog.schedules.length})</h3>
                    <select
                      value={tripLifecycleFilter}
                      onChange={(e) => setTripLifecycleFilter(e.target.value)}
                    >
                      <option value="ALL">All Lifecycles</option>
                      <option value="upcoming">Upcoming</option>
                      <option value="boarding">Boarding</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                      <option value="expired">Expired</option>
                      <option value="cancelled">Cancelled</option>
                      <option value="draft">Draft</option>
                    </select>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Operator &amp; Route</th>
                          <th>Lifecycle</th>
                          <th>Fare &amp; Policy</th>
                          <th>Admin Controls</th>
                        </tr>
                      </thead>
                      <tbody>
                        {catalog.schedules
                          .filter(
                            (s) =>
                              tripLifecycleFilter === 'ALL' ||
                              s.lifecycleState === tripLifecycleFilter
                          )
                          .map((s) => (
                            <tr key={s.id}>
                              <td>
                                <strong>{s.operatorName}</strong>
                                <div className="muted">
                                  {s.origin} → {s.destination} • {s.busType}
                                </div>
                              </td>
                              <td>
                                <span className="pill">{(s.lifecycleState || 'upcoming').toUpperCase()}</span>
                              </td>
                              <td>
                                ₹{s.price}{' '}
                                {s.discountPercent ? `(${s.discountPercent}% OFF)` : ''}
                              </td>
                              <td>
                                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                  <button
                                    className="btn-outline"
                                    onClick={async () => {
                                      await webApi.updateAdminSchedulePolicy(s.id, {
                                        freeCancellation: !s.freeCancellation,
                                      });
                                      await loadAll();
                                      setNotice('Updated schedule cancellation policy.');
                                    }}
                                  >
                                    Free Cancel: {s.freeCancellation ? 'ON' : 'OFF'}
                                  </button>
                                  <button
                                    className="btn-outline"
                                    onClick={async () => {
                                      await webApi.updateAdminSchedulePolicy(s.id, {
                                        liveTrackingEnabled: !s.liveTrackingEnabled,
                                      });
                                      await loadAll();
                                      setNotice('Updated live tracking availability.');
                                    }}
                                  >
                                    GPS: {s.liveTrackingEnabled === false ? 'OFF' : 'ON'}
                                  </button>
                                  <button
                                    className="btn-sm red"
                                    onClick={async () => {
                                      await webApi.interveneAdminSchedule(
                                        s.id,
                                        'cancel',
                                        'Admin operational intervention'
                                      );
                                      await loadAll();
                                      setNotice('Admin cancelled trip cleanly & triggered auto-refunds.');
                                    }}
                                  >
                                    Cancel Trip
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="card">
                  <h3>Gateway Payment Orders ({catalog.paymentOrders.length})</h3>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Order ID</th>
                          <th>Passenger & Method</th>
                          <th>Amount</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {catalog.paymentOrders.map((po) => (
                          <tr key={po.orderId || po.id}>
                            <td><code>{po.orderId || po.id}</code></td>
                            <td>{po.passengerName} • {po.paymentMethod}</td>
                            <td>₹{po.amount}</td>
                            <td>{po.status.toUpperCase()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {section === 'live-trips' && (
              <div className="dash-stack">
                <div className="card">
                  <div className="toolbar">
                    <div>
                      <h3>Platform-Wide Live Trips Monitor ({liveTripsMonitor.length})</h3>
                      <p className="muted">
                        Tracks every currently active LIVE bus across all operators with early departure audit details and real GPS status. Completed trips disappear automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() =>
                        webApi
                          .getAdminLiveTrips()
                          .then((res) => setLiveTripsMonitor(res.liveTrips || []))
                          .catch(() => {})
                      }
                    >
                      <RefreshCw size={14} /> Refresh Live Trips
                    </button>
                  </div>

                  {liveTripsMonitor.length === 0 ? (
                    <div className="empty-box" style={{ marginTop: 12 }}>
                      <strong>No Active Live Trips Across SafarGo</strong>
                      <p className="muted">Trips appear here once an operator clicks Live Trip.</p>
                    </div>
                  ) : (
                    <div className="table-wrap" style={{ marginTop: 12 }}>
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Trip ID &amp; Operator</th>
                            <th>Bus &amp; Driver</th>
                            <th>Route</th>
                            <th>Scheduled vs Actual Start</th>
                            <th>Early Departure</th>
                            <th>Passengers</th>
                            <th>GPS Status</th>
                            <th>Map</th>
                          </tr>
                        </thead>
                        <tbody>
                          {liveTripsMonitor.map((lt) => (
                            <tr key={lt.scheduleId}>
                              <td>
                                <code>{lt.scheduleId}</code>
                                <div>
                                  <strong>{lt.operatorName}</strong>
                                </div>
                              </td>
                              <td>
                                <strong>{lt.busNumber}</strong>
                                <div className="muted">{lt.busName}</div>
                                <div className="muted" style={{ fontSize: 11.5 }}>
                                  Driver: {lt.driverName || 'Assigned Crew'}
                                  {lt.driverPhone ? ` • ${lt.driverPhone}` : ''}
                                </div>
                              </td>
                              <td>
                                <strong>
                                  {lt.origin} → {lt.destination}
                                </strong>
                              </td>
                              <td>
                                <div>Sched: {new Date(lt.scheduledDeparture).toLocaleString()}</div>
                                {lt.actualStartedAt && (
                                  <div className="muted">
                                    Actual: {new Date(lt.actualStartedAt).toLocaleString()}
                                  </div>
                                )}
                              </td>
                              <td>
                                {lt.earlyDeparture ? (
                                  <div>
                                    <span className="pill amber">
                                      Departed {formatEarlyDuration(lt.earlyDepartureMinutes, lt.scheduledDeparture, lt.actualStartedAt)}
                                    </span>
                                    <div style={{ fontSize: 11.5, color: '#92400E', marginTop: 4 }}>
                                      {lt.earlyDepartureReason || 'Reason recorded'}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="pill green">On Time</span>
                                )}
                              </td>
                              <td>
                                <strong>
                                  {lt.onboardedCount}/{lt.totalBookedCount}
                                </strong>{' '}
                                onboarded
                              </td>
                              <td>
                                <span
                                  className={`pill ${lt.gpsStatus === 'LIVE' ? 'green' : 'amber'}`}
                                >
                                  {lt.gpsStatus === 'LIVE' ? 'LIVE' : 'LOCATION UNAVAILABLE'}
                                </span>
                                {lt.lastRealGpsAtMs && (
                                  <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                                    {new Date(lt.lastRealGpsAtMs).toLocaleTimeString()}
                                  </div>
                                )}
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="btn-sm"
                                  onClick={() => setLiveMapScheduleId(lt.scheduleId)}
                                >
                                  Focus
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {liveTripsMonitor.length > 0 && (
                  <div className="card">
                    <LiveFleetMap
                      selectedScheduleId={liveMapScheduleId || liveTripsMonitor[0]?.scheduleId}
                    />
                  </div>
                )}
              </div>
            )}

            {section === 'config' && (
              <div className="dash-stack">
                {platformCfg && (
                  <div className="card">
                    <h3>Platform Business Rules &amp; Configuration</h3>
                    <div className="grid-2" style={{ marginTop: 12 }}>
                      <label>
                        Seat Hold Duration (seconds)
                        <input
                          type="number"
                          value={platformCfg.holdDurationSeconds}
                          onChange={(e) =>
                            setPlatformCfg({ ...platformCfg, holdDurationSeconds: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label>
                        Customer Free Cancellation Cutoff (hours before dep)
                        <input
                          type="number"
                          min={1}
                          max={168}
                          value={platformCfg.customerFreeCancelHours ?? 24}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              customerFreeCancelHours: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Customer Late Cancellation Fee (% between urgent &amp; free cutoff)
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={platformCfg.customerLateCancelFeePct ?? 30}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              customerLateCancelFeePct: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Urgent Last-Minute Window (hours before dep)
                        <input
                          type="number"
                          min={0}
                          max={72}
                          value={platformCfg.customerUrgentCancelHours ?? 4}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              customerUrgentCancelHours: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Last-Minute Urgent Cancellation Fee (% within urgent window)
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={platformCfg.customerUrgentCancelFeePct ?? 50}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              customerUrgentCancelFeePct: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Operator Cancellation Cutoff Rule
                        <select
                          value={platformCfg.operatorCancelRuleMode}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              operatorCancelRuleMode: e.target.value,
                            })
                          }
                        >
                          <option value="at_least_24h_before">
                            Must cancel at least {platformCfg.operatorCutoffHours}h before departure
                          </option>
                          <option value="within_24h_of_departure">
                            Allow free cancel within {platformCfg.operatorCutoffHours}h of departure
                          </option>
                        </select>
                      </label>
                      <label>
                        Late Operator Cancellation Penalty (%)
                        <input
                          type="number"
                          value={platformCfg.lateOperatorPenaltyPct}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              lateOperatorPenaltyPct: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        Travel Agent Min Advance Booking (hours, default 72h = 3 days)
                        <input
                          type="number"
                          value={platformCfg.agentMinAdvanceHours}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              agentMinAdvanceHours: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        GST / Tax (%)
                        <input
                          type="number"
                          value={platformCfg.taxPercent}
                          onChange={(e) =>
                            setPlatformCfg({ ...platformCfg, taxPercent: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(platformCfg.requireRouteApproval)}
                          onChange={(e) =>
                            setPlatformCfg({
                              ...platformCfg,
                              requireRouteApproval: e.target.checked,
                            })
                          }
                        />
                        Require explicit Admin Route Approval before publishing
                      </label>
                    </div>
                    <div
                      style={{
                        marginTop: 14,
                        padding: '10px 14px',
                        borderRadius: 10,
                        background: '#f0fdfa',
                        border: '1px solid #99f6e4',
                        fontSize: 12.5,
                        color: '#0f766e',
                        fontWeight: 600,
                      }}
                    >
                      Customer Cancellation Fee Preview: Free ({0}%) if ≥ {platformCfg.customerFreeCancelHours ?? 24}h before departure •{' '}
                      {platformCfg.customerLateCancelFeePct ?? 30}% late fee between {platformCfg.customerUrgentCancelHours ?? 4}h–{platformCfg.customerFreeCancelHours ?? 24}h •{' '}
                      {platformCfg.customerUrgentCancelFeePct ?? 50}% urgent fee within &lt;{platformCfg.customerUrgentCancelHours ?? 4}h
                    </div>
                    <button
                      className="btn-primary"
                      style={{ marginTop: 14 }}
                      onClick={async () => {
                        const res = await webApi.updateAdminConfig(platformCfg);
                        setPlatformCfg(res.config);
                        setNotice('Saved global platform configuration & logged to Admin Audit Trail.');
                        loadAll();
                      }}
                    >
                      Save Global Configuration
                    </button>
                  </div>
                )}

                <div className="card">
                  <h3>Super Admin Audit Trail ({(catalog.auditLogs || []).length})</h3>
                  {(catalog.auditLogs || []).length === 0 ? (
                    <p className="muted">No administrative actions audited yet.</p>
                  ) : (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Actor</th>
                          <th>Action</th>
                          <th>Target</th>
                          <th>Details</th>
                          <th>Timestamp</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(catalog.auditLogs || []).slice(0, 60).map((a: any) => (
                          <tr key={a.id}>
                            <td><code>{a.actor}</code></td>
                            <td><span className="pill">{a.action}</span></td>
                            <td>{a.targetType}: <code>{a.targetId}</code></td>
                            <td>{a.details}</td>
                            <td className="muted">{new Date(a.createdAt).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {section === 'locations' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="kpi-grid">
                  <div className="kpi-card">
                    <span>Covered Cities</span>
                    <strong>{smartCities.length}</strong>
                  </div>
                  <div className="kpi-card">
                    <span>Total Smart Points</span>
                    <strong>{smartLocations.length}</strong>
                  </div>
                  <div className="kpi-card">
                    <span>Popular Suggestions</span>
                    <strong>{smartLocations.filter((l) => l.isPopular && l.active).length}</strong>
                  </div>
                  <div className="kpi-card">
                    <span>Unused / Zero Trips</span>
                    <strong>{smartLocations.filter((l) => (l.usageCount || 0) === 0).length}</strong>
                  </div>
                </div>

                {/* Add / Edit Location */}
                <div className="card">
                  <h3>
                    {editingLoc
                      ? `Edit Smart Location: ${editingLoc.name} (${editingLoc.city})`
                      : 'Add Centralized Smart Location (India / Saudi Arabia / Global)'}
                  </h3>
                  <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                    <label>
                      Location Name
                      <input
                        placeholder="e.g. Gachibowli"
                        value={editingLoc ? editingLoc.name : newLocForm.name}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, name: e.target.value })
                            : setNewLocForm({ ...newLocForm, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      City
                      <input
                        placeholder="e.g. Hyderabad"
                        value={editingLoc ? editingLoc.city : newLocForm.city}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, city: e.target.value })
                            : setNewLocForm({ ...newLocForm, city: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      State / Region
                      <input
                        placeholder="e.g. Telangana"
                        value={editingLoc ? editingLoc.state : newLocForm.state}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, state: e.target.value })
                            : setNewLocForm({ ...newLocForm, state: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Country
                      <input
                        placeholder="India / Saudi Arabia"
                        value={editingLoc ? editingLoc.country : newLocForm.country}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, country: e.target.value })
                            : setNewLocForm({ ...newLocForm, country: e.target.value })
                        }
                      />
                    </label>
                    <label style={{ gridColumn: 'span 2' }}>
                      Complete Address
                      <input
                        placeholder="ORR Junction, Financial District..."
                        value={editingLoc ? editingLoc.address : newLocForm.address}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, address: e.target.value })
                            : setNewLocForm({ ...newLocForm, address: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Landmark
                      <input
                        placeholder="Near Outer Ring Road"
                        value={editingLoc ? editingLoc.landmark : newLocForm.landmark}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, landmark: e.target.value })
                            : setNewLocForm({ ...newLocForm, landmark: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Category
                      <select
                        value={editingLoc ? editingLoc.category : newLocForm.category}
                        onChange={(e) => {
                          const category = e.target.value as SmartLocationItem['category'];
                          if (editingLoc) {
                            setEditingLoc({ ...editingLoc, category, stationType: category });
                          } else {
                            setNewLocForm({ ...newLocForm, category, stationType: category });
                          }
                        }}
                      >
                        <option value="bus_terminal">Bus Terminal</option>
                        <option value="bus_station">Bus Station</option>
                        <option value="metro_station">Metro Station</option>
                        <option value="pickup_point">Pickup Point</option>
                        <option value="private_boarding">Private Boarding</option>
                        <option value="landmark">Landmark (Non-terminal)</option>
                      </select>
                    </label>
                    <label>
                      Latitude
                      <input
                        type="number"
                        step="0.0001"
                        value={editingLoc ? editingLoc.lat : newLocForm.lat}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, lat: Number(e.target.value) })
                            : setNewLocForm({ ...newLocForm, lat: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Longitude
                      <input
                        type="number"
                        step="0.0001"
                        value={editingLoc ? editingLoc.lng : newLocForm.lng}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, lng: Number(e.target.value) })
                            : setNewLocForm({ ...newLocForm, lng: e.target.value })
                        }
                      />
                    </label>
                    <label style={{ gridColumn: 'span 2' }}>
                      Search Aliases (comma separated, e.g. Lakdi Ka Pool, Lakdikapool)
                      <input
                        placeholder="Alias 1, Alias 2..."
                        value={editingLoc ? editAliasesDraft : newLocForm.aliasesText}
                        onChange={(e) =>
                          editingLoc
                            ? setEditAliasesDraft(e.target.value)
                            : setNewLocForm({ ...newLocForm, aliasesText: e.target.value })
                        }
                      />
                    </label>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 10 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={editingLoc ? editingLoc.isPopular : newLocForm.isPopular}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, isPopular: e.target.checked })
                            : setNewLocForm({ ...newLocForm, isPopular: e.target.checked })
                        }
                      />
                      Popular Suggestion
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={editingLoc ? editingLoc.active : newLocForm.active}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, active: e.target.checked })
                            : setNewLocForm({ ...newLocForm, active: e.target.checked })
                        }
                      />
                      Active
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={editingLoc ? editingLoc.boardingEligible : newLocForm.boardingEligible}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, boardingEligible: e.target.checked })
                            : setNewLocForm({ ...newLocForm, boardingEligible: e.target.checked })
                        }
                      />
                      Boarding Eligible
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={editingLoc ? editingLoc.droppingEligible : newLocForm.droppingEligible}
                        onChange={(e) =>
                          editingLoc
                            ? setEditingLoc({ ...editingLoc, droppingEligible: e.target.checked })
                            : setNewLocForm({ ...newLocForm, droppingEligible: e.target.checked })
                        }
                      />
                      Dropping Eligible
                    </label>
                  </div>

                  <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={async () => {
                        try {
                          if (editingLoc) {
                            await webApi.updateAdminLocation(editingLoc.id, {
                              ...editingLoc,
                              aliases: editAliasesDraft
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            });
                            setNotice(`Updated smart location "${editingLoc.name}".`);
                            setEditingLoc(null);
                          } else {
                            await webApi.createAdminLocation({
                              name: newLocForm.name,
                              city: newLocForm.city,
                              state: newLocForm.state,
                              country: newLocForm.country,
                              address: newLocForm.address,
                              landmark: newLocForm.landmark,
                              lat: Number(newLocForm.lat),
                              lng: Number(newLocForm.lng),
                              category: newLocForm.category,
                              stationType: newLocForm.stationType,
                              aliases: newLocForm.aliasesText
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                              isPopular: newLocForm.isPopular,
                              active: newLocForm.active,
                              boardingEligible: newLocForm.boardingEligible,
                              droppingEligible: newLocForm.droppingEligible,
                            });
                            setNotice(`Created smart location "${newLocForm.name}".`);
                            setNewLocForm((prev) => ({
                              ...prev,
                              name: '',
                              address: '',
                              landmark: '',
                              aliasesText: '',
                            }));
                          }
                          loadAll();
                        } catch (err) {
                          setNotice((err as Error).message);
                        }
                      }}
                    >
                      {editingLoc ? 'Save Location Changes' : 'Add Smart Location'}
                    </button>
                    {editingLoc && (
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setEditingLoc(null)}
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>
                </div>

                {/* Merge Duplicate Locations */}
                <div className="card">
                  <h3>Merge Duplicate Locations (Preserves Aliases & Rewrites Operator Routes)</h3>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 10, alignItems: 'end' }}>
                    <label>
                      Duplicate Source Location (Will be removed)
                      <select
                        value={mergeSourceId}
                        onChange={(e) => setMergeSourceId(e.target.value)}
                      >
                        <option value="">Select duplicate location...</option>
                        {smartLocations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.city} — {l.name} ({l.usageCount || 0} trips)
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Canonical Target Location (Will keep all aliases)
                      <select
                        value={mergeTargetId}
                        onChange={(e) => setMergeTargetId(e.target.value)}
                      >
                        <option value="">Select canonical target...</option>
                        {smartLocations
                          .filter((l) => l.id !== mergeSourceId)
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.city} — {l.name} ({l.usageCount || 0} trips)
                            </option>
                          ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!mergeSourceId || !mergeTargetId || mergeSourceId === mergeTargetId}
                      onClick={async () => {
                        try {
                          const res = await webApi.mergeAdminLocations(mergeSourceId, mergeTargetId);
                          setNotice(
                            `Merged duplicate location into canonical "${res.location.name}" and logged to Admin Audit Trail.`
                          );
                          setMergeSourceId('');
                          setMergeTargetId('');
                          loadAll();
                        } catch (err) {
                          setNotice((err as Error).message);
                        }
                      }}
                    >
                      Merge Duplicate
                    </button>
                  </div>
                </div>

                {/* Filter & Directory Table */}
                <div className="card">
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                    <h3>City & Smart Location Directory</h3>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <input
                        placeholder="Search name, city, alias..."
                        value={locSearch}
                        onChange={(e) => setLocSearch(e.target.value)}
                        style={{ minWidth: 200 }}
                      />
                      <select value={locCityFilter} onChange={(e) => setLocCityFilter(e.target.value)}>
                        <option value="ALL">All Cities ({smartCities.length})</option>
                        {smartCities.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <select
                        value={locStatusFilter}
                        onChange={(e) => setLocStatusFilter(e.target.value as any)}
                      >
                        <option value="ALL">All Statuses</option>
                        <option value="POPULAR">Popular Only</option>
                        <option value="INACTIVE">Inactive Only</option>
                        <option value="UNUSED">Unused by Operators (0 trips)</option>
                      </select>
                    </div>
                  </div>

                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>City / Country</th>
                        <th>Location & Landmark</th>
                        <th>Category / Eligibility</th>
                        <th>Search Aliases</th>
                        <th>Operator Usage</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {smartLocations
                        .filter((l) => (locCityFilter === 'ALL' ? true : l.city === locCityFilter))
                        .filter((l) => {
                          if (locStatusFilter === 'POPULAR') return l.isPopular;
                          if (locStatusFilter === 'INACTIVE') return !l.active;
                          if (locStatusFilter === 'UNUSED') return (l.usageCount || 0) === 0;
                          return true;
                        })
                        .filter((l) => {
                          if (!locSearch.trim()) return true;
                          const q = locSearch.toLowerCase();
                          return (
                            l.name.toLowerCase().includes(q) ||
                            l.city.toLowerCase().includes(q) ||
                            l.landmark.toLowerCase().includes(q) ||
                            l.aliases.some((a) => a.toLowerCase().includes(q))
                          );
                        })
                        .map((loc) => (
                          <tr key={loc.id} style={{ opacity: loc.active ? 1 : 0.6 }}>
                            <td>
                              <strong>{loc.city}</strong>
                              <div className="muted" style={{ fontSize: 12 }}>
                                {loc.state ? `${loc.state}, ` : ''}
                                {loc.country}
                              </div>
                            </td>
                            <td>
                              <strong>{loc.name}</strong>
                              {loc.isPopular && (
                                <span className="pill" style={{ marginLeft: 6, background: '#CCFBF1', color: '#0F766E' }}>
                                  Popular
                                </span>
                              )}
                              {!loc.active && (
                                <span className="pill" style={{ marginLeft: 6, background: '#FEE2E2', color: '#991B1B' }}>
                                  Inactive
                                </span>
                              )}
                              <div className="muted" style={{ fontSize: 12 }}>
                                {loc.landmark || loc.address}
                              </div>
                            </td>
                            <td>
                              <span className="pill">{loc.category}</span>
                              <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                                {loc.boardingEligible ? 'Boarding ✓' : 'No Boarding'} •{' '}
                                {loc.droppingEligible ? 'Drop ✓' : 'No Drop'}
                              </div>
                            </td>
                            <td style={{ maxWidth: 220, fontSize: 12 }}>
                              {loc.aliases.length > 0 ? loc.aliases.join(', ') : <span className="muted">None</span>}
                            </td>
                            <td>
                              <strong>{loc.usageCount || 0}</strong>{' '}
                              <span className="muted" style={{ fontSize: 12 }}>
                                {(loc.usageCount || 0) === 0 ? '(unused)' : 'trips/routes'}
                              </span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={async () => {
                                    await webApi.updateAdminLocation(loc.id, { isPopular: !loc.isPopular });
                                    loadAll();
                                  }}
                                >
                                  {loc.isPopular ? 'Unstar' : 'Popular'}
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={async () => {
                                    await webApi.updateAdminLocation(loc.id, { active: !loc.active });
                                    loadAll();
                                  }}
                                >
                                  {loc.active ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={() => {
                                    setEditingLoc(loc);
                                    setEditAliasesDraft(loc.aliases.join(', '));
                                    window.scrollTo({ top: 0, behavior: 'smooth' });
                                  }}
                                >
                                  Edit
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      {/* OPERATOR SETTLEMENT PAYOUT MODAL */}
      {payoutModalOp && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.6)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setPayoutModalOp(null)}
        >
          <div
            className="card"
            style={{ width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="toolbar-line">
              <h3 style={{ margin: 0 }}>Issue Settlement Payout • {payoutModalOp.operatorName}</h3>
              <button type="button" className="btn-xs" onClick={() => setPayoutModalOp(null)}>
                <X size={14} />
              </button>
            </div>
            <p className="muted" style={{ marginTop: 6 }}>
              Net Earnings: <strong>{payoutModalOp.currency || 'INR'} {payoutModalOp.netSettlement}</strong> •
              Already Paid: <strong>{payoutModalOp.currency || 'INR'} {payoutModalOp.alreadyPaid ?? 0}</strong> •
              Remaining Due: <strong>{payoutModalOp.currency || 'INR'} {payoutModalOp.remainingPayable ?? payoutModalOp.netSettlement}</strong>
            </p>
            <form
              className="dash-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusyId(payoutModalOp.operatorId);
                try {
                  await webApi.createAdminSettlement({
                    operatorId: payoutModalOp.operatorId,
                    amountPaid: Number(payoutForm.amountPaid),
                    paymentMethod: payoutForm.paymentMethod,
                    transactionReference: payoutForm.transactionReference || undefined,
                    notes: payoutForm.notes || undefined,
                    status: payoutForm.status,
                  });
                  setNotice(
                    `Recorded ${payoutForm.status} settlement payout (${payoutForm.amountPaid}) for ${payoutModalOp.operatorName}.`
                  );
                  setPayoutModalOp(null);
                  await loadAll();
                } catch (err) {
                  setNotice((err as Error).message);
                } finally {
                  setBusyId(null);
                }
              }}
            >
              <label className="mini-label">Amount to Pay ({payoutModalOp.currency || 'INR'})</label>
              <input
                type="number"
                required
                min={1}
                max={Math.max(1, payoutModalOp.remainingPayable ?? payoutModalOp.netSettlement)}
                value={payoutForm.amountPaid}
                onChange={(e) => setPayoutForm({ ...payoutForm, amountPaid: e.target.value })}
              />
              <label className="mini-label">Payment Method</label>
              <select
                value={payoutForm.paymentMethod}
                onChange={(e) => setPayoutForm({ ...payoutForm, paymentMethod: e.target.value })}
              >
                <option value="bank_transfer">Bank Transfer (NEFT / IMPS)</option>
                <option value="neft_rtgs">NEFT / RTGS</option>
                <option value="upi">UPI Settlement</option>
                <option value="sarie_iban">SARIE / IBAN</option>
              </select>
              <label className="mini-label">Status</label>
              <select
                value={payoutForm.status}
                onChange={(e) => setPayoutForm({ ...payoutForm, status: e.target.value as any })}
              >
                <option value="paid">Paid Immediately (Reconciled)</option>
                <option value="pending">Pending Processing</option>
                <option value="failed">Simulate Bank Transfer Failure</option>
              </select>
              <label className="mini-label">Bank Reference / UTR (auto-generated if blank)</label>
              <input
                placeholder="e.g. UTR409981274"
                value={payoutForm.transactionReference}
                onChange={(e) => setPayoutForm({ ...payoutForm, transactionReference: e.target.value })}
              />
              <label className="mini-label">Notes</label>
              <input
                value={payoutForm.notes}
                onChange={(e) => setPayoutForm({ ...payoutForm, notes: e.target.value })}
              />
              <div className="action-cell" style={{ marginTop: 8 }}>
                <button type="submit" className="btn-primary">
                  Confirm Settlement Payout
                </button>
                <button type="button" className="btn-outline" onClick={() => setPayoutModalOp(null)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* INDIVIDUAL ACCOUNT FULL DETAIL MODAL (CUSTOMER / OPERATOR / AGENT) */}
      {accountDetailModal && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setAccountDetailModal(null)}
        >
          <div
            className="card"
            style={{ width: '100%', maxWidth: 960, maxHeight: '92vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="toolbar-line" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h3 style={{ margin: 0 }}>
                  {accountDetailModal.detail.account?.name || accountDetailModal.detail.account?.agencyName}{' '}
                  <span className="pill">{accountDetailModal.role.toUpperCase()}</span>{' '}
                  <span
                    className={`pill ${
                      accountDetailModal.detail.account?.status === 'active' ||
                      accountDetailModal.detail.account?.accountStatus === 'active'
                        ? 'green'
                        : accountDetailModal.detail.account?.status === 'suspended' ||
                            accountDetailModal.detail.account?.accountStatus === 'suspended' ||
                            accountDetailModal.detail.account?.status === 'rejected'
                          ? 'red'
                          : 'amber'
                    }`}
                  >
                    {(
                      accountDetailModal.detail.account?.status ||
                      accountDetailModal.detail.account?.accountStatus ||
                      'active'
                    ).toUpperCase()}
                  </span>
                </h3>
                <div className="muted" style={{ fontSize: 12 }}>
                  ID: <code>{accountDetailModal.id}</code> •{' '}
                  {accountDetailModal.detail.account?.email ||
                    accountDetailModal.detail.account?.loginEmail}{' '}
                  • {accountDetailModal.detail.account?.phone || 'N/A'}
                </div>
              </div>
              <button
                type="button"
                className="btn-xs"
                onClick={() => setAccountDetailModal(null)}
              >
                <X size={15} />
              </button>
            </div>

            {/* Suspension / Approval Action Bar */}
            <div
              className="inline-edit"
              style={{ marginTop: 12, flexWrap: 'wrap', background: '#F8FAFC', padding: 10, borderRadius: 8 }}
            >
              <input
                style={{ flex: 1, minWidth: 220 }}
                placeholder="Reason for approve / suspend / reject / unsuspend..."
                value={accStatusReason}
                onChange={(e) => setAccStatusReason(e.target.value)}
              />
              {(['approve', 'suspend', 'unsuspend', 'reject'] as const).map((act) => (
                <button
                  key={act}
                  type="button"
                  className={`btn-sm ${
                    act === 'approve' || act === 'unsuspend'
                      ? 'green'
                      : act === 'reject' || act === 'suspend'
                        ? 'red'
                        : ''
                  }`}
                  onClick={async () => {
                    try {
                      await webApi.setAdminAccountStatus(
                        accountDetailModal.role,
                        accountDetailModal.id,
                        act,
                        accStatusReason || undefined
                      );
                      const refreshed = await webApi.getAdminAccountDetail(
                        accountDetailModal.role,
                        accountDetailModal.id
                      );
                      setAccountDetailModal({
                        ...accountDetailModal,
                        detail: refreshed.detail,
                      });
                      setAccStatusReason('');
                      setNotice(`Account action "${act}" applied cleanly.`);
                      await loadAll();
                    } catch (err) {
                      setNotice((err as Error).message);
                    }
                  }}
                >
                  {act.charAt(0).toUpperCase() + act.slice(1)}
                </button>
              ))}
            </div>

            {/* Sub-tabs inside Account Detail */}
            <div className="chip-row" style={{ marginTop: 12, marginBottom: 14 }}>
              {(accountDetailModal.role === 'customer'
                ? [
                    { id: 'overview', label: 'Overview & Notes' },
                    { id: 'bookings', label: `Bookings (${accountDetailModal.detail.bookings?.length || 0})` },
                    { id: 'payments', label: `Payments & Refunds (${accountDetailModal.detail.payments?.length || 0})` },
                    { id: 'boarding', label: `Onboarding, Reviews & Complaints` },
                    { id: 'audit', label: 'Suspension & Audit Log' },
                  ]
                : [
                    { id: 'overview', label: 'Company, KYC & Financials' },
                    { id: 'fleet', label: `Fleet (${accountDetailModal.detail.buses?.length || 0}), Routes & Trips (${accountDetailModal.detail.trips?.length || 0})` },
                    { id: 'bookings', label: `Bookings (${accountDetailModal.detail.bookings?.length || 0}) & Boarding` },
                    { id: 'payouts', label: `Payouts & Ledger (${accountDetailModal.detail.paymentHistory?.length || 0})` },
                    { id: 'audit', label: 'Reviews, Complaints & Audit' },
                  ]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`chip ${accountDetailModal.tab === t.id ? 'active' : ''}`}
                  onClick={() => setAccountDetailModal({ ...accountDetailModal, tab: t.id })}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {accountDetailModal.role === 'customer' && accountDetailModal.tab === 'overview' && (
              <div className="dash-stack">
                <div className="kpi-grid">
                  <div className="kpi card">
                    <span>Bookings / Completed</span>
                    <strong>
                      {accountDetailModal.detail.summary.totalBookings} / {accountDetailModal.detail.summary.completedJourneys}
                    </strong>
                  </div>
                  <div className="kpi card">
                    <span>Cancelled / Seats</span>
                    <strong>
                      {accountDetailModal.detail.summary.cancelledBookings} / {accountDetailModal.detail.summary.totalSeatsBooked} seats
                    </strong>
                  </div>
                  <div className="kpi card">
                    <span>Total Paid / Refunded</span>
                    <strong>
                      INR {accountDetailModal.detail.summary.totalPaid} / INR {accountDetailModal.detail.summary.totalRefunded}
                    </strong>
                  </div>
                  <div className="kpi card">
                    <span>Verification &amp; Loyalty</span>
                    <strong>
                      {accountDetailModal.detail.account.mobileVerified ? 'SMS✓ ' : ''}
                      {accountDetailModal.detail.account.emailVerified ? 'Email✓ ' : ''}
                      • {accountDetailModal.detail.summary.loyaltyPoints} pts ({accountDetailModal.detail.summary.loyaltyTier})
                    </strong>
                  </div>
                </div>
                <form
                  className="inline-edit"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!accNoteInput.trim()) return;
                    await webApi.addAdminAccountNote('customer', accountDetailModal.id, accNoteInput);
                    setAccNoteInput('');
                    const refreshed = await webApi.getAdminAccountDetail('customer', accountDetailModal.id);
                    setAccountDetailModal({ ...accountDetailModal, detail: refreshed.detail });
                  }}
                >
                  <input
                    placeholder="Add internal Admin note about this customer..."
                    value={accNoteInput}
                    onChange={(e) => setAccNoteInput(e.target.value)}
                  />
                  <button type="submit" className="btn-primary">Save Note</button>
                </form>
                {(accountDetailModal.detail.account.adminNotes ?? []).map((n: any) => (
                  <div key={n.id} className="complaint-box">
                    <strong>{n.actor}</strong> <span className="muted">({new Date(n.createdAt).toLocaleString()})</span>
                    <div>{n.note}</div>
                  </div>
                ))}
              </div>
            )}

            {accountDetailModal.role === 'customer' && accountDetailModal.tab === 'bookings' && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>PNR</th>
                      <th>Route &amp; Operator</th>
                      <th>Seats</th>
                      <th>Total Paid</th>
                      <th>Status / Refund</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(accountDetailModal.detail.bookings ?? []).map((b: any) => (
                      <tr key={b.id}>
                        <td><code>{b.pnr}</code><div className="muted">{new Date(b.createdAt).toLocaleString()}</div></td>
                        <td>{b.outbound.origin} → {b.outbound.destination}<div className="muted">{b.outbound.operatorName}</div></td>
                        <td>{b.outbound.seats.join(', ')}</td>
                        <td>INR {b.totalPaid}</td>
                        <td>{b.status} ({b.refundStatus || 'none'})</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {accountDetailModal.role === 'customer' && accountDetailModal.tab === 'payments' && (
              <div className="dash-stack">
                <h4>Payment Orders ({accountDetailModal.detail.payments?.length || 0})</h4>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Order ID</th><th>Method</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
                    <tbody>
                      {(accountDetailModal.detail.payments ?? []).map((p: any) => (
                        <tr key={p.orderId}>
                          <td><code>{p.orderId}</code></td>
                          <td>{(p.paymentMethod || '').toUpperCase()}</td>
                          <td>{p.currency} {p.amount}</td>
                          <td><span className={`pill ${p.status === 'succeeded' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}`}>{p.status}</span></td>
                          <td>{new Date(p.createdAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <h4>Refund Requests ({accountDetailModal.detail.refunds?.length || 0})</h4>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>PNR</th><th>Requested</th><th>Approved Amt</th><th>Status</th></tr></thead>
                    <tbody>
                      {(accountDetailModal.detail.refunds ?? []).map((r: any) => (
                        <tr key={r.id}>
                          <td><strong>{r.pnr}</strong></td>
                          <td>INR {r.requestedRefundAmount ?? r.refundAmount ?? 0}</td>
                          <td>INR {r.refundAmount ?? 0}</td>
                          <td><span className="pill">{r.refundStatus}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {accountDetailModal.role === 'customer' && accountDetailModal.tab === 'boarding' && (
              <div className="dash-stack">
                <h4>Onboarding QR Scans ({accountDetailModal.detail.onboardingHistory?.length || 0})</h4>
                {(accountDetailModal.detail.onboardingHistory ?? []).map((o: any) => (
                  <div key={o.ticketId} className="complaint-box">
                    <strong>Seat {o.seat} ({o.pnr})</strong> — {o.route} • Boarded at {o.location} ({new Date(o.checkedInAt).toLocaleString()})
                  </div>
                ))}
                <h4>Reviews ({accountDetailModal.detail.reviews?.length || 0}) &amp; Complaints ({accountDetailModal.detail.complaints?.length || 0})</h4>
                {(accountDetailModal.detail.reviews ?? []).map((r: any) => (
                  <div key={r.id} className="complaint-box">
                    <strong>{r.rating}/5</strong>: {r.comment || 'No comment'}
                  </div>
                ))}
                {(accountDetailModal.detail.complaints ?? []).map((c: any) => (
                  <div key={c.id} className="complaint-box">
                    <strong>{c.subject}</strong> [{c.status}]: {c.message}
                  </div>
                ))}
              </div>
            )}

            {accountDetailModal.role === 'operator' && accountDetailModal.tab === 'overview' && (
              <div className="dash-stack">
                <div className="kpi-grid">
                  <div className="kpi card">
                    <span>Gross Sales</span>
                    <strong>{accountDetailModal.detail.financials.currency} {accountDetailModal.detail.financials.grossSales}</strong>
                  </div>
                  <div className="kpi card">
                    <span>SafarGo Commission ({accountDetailModal.detail.financials.commissionRatePct}%)</span>
                    <strong>{accountDetailModal.detail.financials.currency} {accountDetailModal.detail.financials.platformCommission}</strong>
                  </div>
                  <div className="kpi card">
                    <span>Net Operator Earnings</span>
                    <strong>{accountDetailModal.detail.financials.currency} {accountDetailModal.detail.financials.operatorEarnings}</strong>
                  </div>
                  <div className="kpi card">
                    <span>Paid / Outstanding Balance</span>
                    <strong>
                      {accountDetailModal.detail.financials.currency} {accountDetailModal.detail.financials.totalPaidOut} /{' '}
                      {accountDetailModal.detail.financials.outstandingBalance}
                    </strong>
                  </div>
                </div>
                <div className="card">
                  <h4>KYC Documents &amp; Company Profile</h4>
                  <div className="muted">
                    HQ: {accountDetailModal.detail.account.hqCity} • License: {accountDetailModal.detail.account.licenseNumber} • Tax ID: {accountDetailModal.detail.account.taxId || 'N/A'}
                  </div>
                  <div className="chip-row" style={{ marginTop: 8 }}>
                    {(accountDetailModal.detail.account.kycDocuments ?? []).map((k: any, i: number) => (
                      <span key={i} className={`pill ${k.verified ? 'green' : 'amber'}`}>
                        {k.type}: {k.reference}
                      </span>
                    ))}
                  </div>
                </div>
                <form
                  className="inline-edit"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!accNoteInput.trim()) return;
                    await webApi.addAdminAccountNote('operator', accountDetailModal.id, accNoteInput);
                    setAccNoteInput('');
                    const refreshed = await webApi.getAdminAccountDetail('operator', accountDetailModal.id);
                    setAccountDetailModal({ ...accountDetailModal, detail: refreshed.detail });
                  }}
                >
                  <input
                    placeholder="Add internal Admin note about this operator..."
                    value={accNoteInput}
                    onChange={(e) => setAccNoteInput(e.target.value)}
                  />
                  <button type="submit" className="btn-primary">Save Note</button>
                </form>
                {(accountDetailModal.detail.account.adminNotes ?? []).map((n: any) => (
                  <div key={n.id} className="complaint-box">
                    <strong>{n.actor}</strong> <span className="muted">({new Date(n.createdAt).toLocaleString()})</span>
                    <div>{n.note}</div>
                  </div>
                ))}
              </div>
            )}

            {accountDetailModal.role === 'operator' && accountDetailModal.tab === 'fleet' && (
              <div className="dash-stack">
                <h4>Buses ({accountDetailModal.detail.buses?.length || 0}) &amp; Routes ({accountDetailModal.detail.routes?.length || 0})</h4>
                <div className="chip-row">
                  {(accountDetailModal.detail.buses ?? []).map((b: any) => (
                    <span key={b.id} className="pill">{b.busNumber} ({b.totalSeats} seats)</span>
                  ))}
                  {(accountDetailModal.detail.routes ?? []).map((r: any) => (
                    <span key={r.id} className="pill green">{r.origin} → {r.destination} ({r.distanceKm} km)</span>
                  ))}
                </div>
                <h4>All Trips (Past, Upcoming, Completed &amp; Cancelled)</h4>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Bus &amp; Route</th><th>Category</th><th>Departure</th><th>Seats Booked</th><th>Gross</th><th>Settlement</th></tr></thead>
                    <tbody>
                      {(accountDetailModal.detail.trips ?? []).map((t: any) => (
                        <tr key={t.schedule.id}>
                          <td><strong>{t.schedule.busNumber}</strong> • {t.schedule.origin} → {t.schedule.destination}</td>
                          <td><span className="pill">{t.category.toUpperCase()}</span></td>
                          <td>{new Date(t.schedule.departureTime).toLocaleString()}</td>
                          <td>{t.bookedSeats}/{t.totalSeats} ({t.onboardedPassengers} boarded)</td>
                          <td>{t.currency} {t.grossRevenue}</td>
                          <td>{t.settlementStatus}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {accountDetailModal.role === 'operator' && accountDetailModal.tab === 'bookings' && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>PNR</th><th>Passenger &amp; Seat</th><th>Route</th><th>Status</th><th>Boarded</th></tr></thead>
                  <tbody>
                    {(accountDetailModal.detail.passengers ?? []).map((p: any, idx: number) => (
                      <tr key={`${p.bookingId}-${p.seat}-${idx}`}>
                        <td><code>{p.pnr}</code></td>
                        <td>{p.passengerName} • Seat {p.seat}</td>
                        <td>{p.route}</td>
                        <td>{p.bookingStatus}</td>
                        <td>{p.checkedIn ? `Yes (${new Date(p.checkedInAt).toLocaleString()})` : 'Pending'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {accountDetailModal.role === 'operator' && accountDetailModal.tab === 'payouts' && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Date</th><th>Txn ID</th><th>Type</th><th>Net Earn</th><th>Paid Out</th><th>Bal After</th><th>Status</th></tr></thead>
                  <tbody>
                    {(accountDetailModal.detail.paymentHistory ?? []).map((h: any) => (
                      <tr key={h.id}>
                        <td>{new Date(h.dateTime).toLocaleString()}</td>
                        <td><code>{h.transactionId}</code></td>
                        <td>{h.eventType}</td>
                        <td>{h.netOperatorAmount}</td>
                        <td>{h.amountPaid}</td>
                        <td><strong>{h.remainingBalanceAfter}</strong></td>
                        <td><span className="pill">{h.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {accountDetailModal.tab === 'audit' && (
              <div className="dash-stack">
                <h4>Suspension &amp; Status Change History</h4>
                {(accountDetailModal.detail.account?.suspensionHistory ?? []).length === 0 ? (
                  <p className="muted">No suspension/status events recorded yet.</p>
                ) : (
                  (accountDetailModal.detail.account?.suspensionHistory ?? []).map((s: any) => (
                    <div key={s.id} className="complaint-box">
                      <strong>{s.action.toUpperCase()}</strong> ({s.previousStatus} → {s.newStatus}) by {s.actor} •{' '}
                      {new Date(s.createdAt).toLocaleString()}
                      <div className="muted">Reason: {s.reason}</div>
                    </div>
                  ))
                )}
                <h4>Audit Trail ({accountDetailModal.detail.activityHistory?.length || 0})</h4>
                {(accountDetailModal.detail.activityHistory ?? []).slice(0, 20).map((a: any) => (
                  <div key={a.id} className="complaint-box">
                    <strong>{a.action}</strong> by {a.actor} • {new Date(a.createdAt).toLocaleString()}
                    <div className="muted">{a.details}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* REFUND DETAIL, AUDIT HISTORY & REOPEN/APPROVE MODAL */}
      {refundModal && (
        <div
          className="modal-backdrop"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setRefundModal(null)}
        >
          <div
            className="card"
            style={{ width: '100%', maxWidth: 680, maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="toolbar-line">
              <h3 style={{ margin: 0 }}>Refund Audit &amp; Decision Control • {refundModal.pnr}</h3>
              <button type="button" className="btn-xs" onClick={() => setRefundModal(null)}>
                <X size={15} />
              </button>
            </div>
            <div className="kpi-grid" style={{ marginTop: 12 }}>
              <div className="kpi card">
                <span>Original Paid</span>
                <strong>INR {refundModal.totalPaid}</strong>
                <div className="muted">Txn: {refundModal.paymentTransactionId}</div>
              </div>
              <div className="kpi card">
                <span>Eligible / Requested</span>
                <strong>INR {refundModal.requestedRefundAmount ?? refundModal.refundAmount ?? 0}</strong>
                <div className="muted">Cancel Fee: INR {refundModal.cancellationFee ?? 0}</div>
              </div>
              <div className="kpi card">
                <span>Current Status</span>
                <strong>{(refundModal.refundStatus || 'none').toUpperCase()}</strong>
                <div className="muted">Cancelled by {refundModal.cancelledBy || 'customer'}</div>
              </div>
            </div>
            <div style={{ marginTop: 12 }}>
              <strong>Passenger &amp; Journey:</strong> {refundModal.passengerName} ({refundModal.passengerPhone}) •{' '}
              {refundModal.outbound?.origin} → {refundModal.outbound?.destination} ({refundModal.outbound?.seats?.join(', ')})
              <div className="muted" style={{ marginTop: 4 }}>
                Cancellation Reason: {refundModal.cancellationReason || 'N/A'}
              </div>
            </div>

            <h4 style={{ marginTop: 14 }}>Complete Refund Decision History (Immutable Audit)</h4>
            {(refundModal.refundHistory ?? []).length === 0 ? (
              <p className="muted">No prior decisions logged.</p>
            ) : (
              (refundModal.refundHistory ?? []).map((h: any) => (
                <div key={h.id} className="complaint-box">
                  <strong>{h.decision.toUpperCase()}</strong> ({h.previousStatus} → {h.newStatus}) • INR {h.amount} by {h.actor} •{' '}
                  {new Date(h.createdAt).toLocaleString()}
                  {h.reason && <div className="muted">Note: {h.reason}</div>}
                  {h.transactionId && <div className="muted">Refund Txn: <code>{h.transactionId}</code></div>}
                </div>
              ))
            )}

            {refundModal.refundStatus !== 'refunded' && (
              <div style={{ marginTop: 14 }}>
                <label className="mini-label">Admin Decision Note / Reason</label>
                <input
                  style={{ width: '100%', marginBottom: 10 }}
                  placeholder="Enter reason for approval, rejection, reopening, or retry..."
                  value={refundDecisionReason}
                  onChange={(e) => setRefundDecisionReason(e.target.value)}
                />
                <div className="action-cell" style={{ flexWrap: 'wrap' }}>
                  {refundModal.refundStatus === 'rejected' && (
                    <button
                      type="button"
                      className="btn-sm amber"
                      onClick={async () => {
                        const res = await webApi.decideAdminRefund(
                          refundModal.id,
                          'reopen',
                          refundDecisionReason || 'Reopened from Refund Inspector'
                        );
                        setRefundModal(res.booking);
                        setNotice(`Reopened refund for ${refundModal.pnr}.`);
                        await loadAll();
                      }}
                    >
                      Reopen Rejected Refund
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-sm green"
                    onClick={async () => {
                      const res = await webApi.decideAdminRefund(
                        refundModal.id,
                        'approve',
                        refundDecisionReason || 'Approved by Admin'
                      );
                      setRefundModal(res.booking);
                      setNotice(`Approved & processed refund for ${refundModal.pnr}.`);
                      await loadAll();
                    }}
                  >
                    Approve &amp; Issue Refund
                  </button>
                  {refundModal.refundStatus !== 'rejected' && (
                    <button
                      type="button"
                      className="btn-sm red"
                      onClick={async () => {
                        const res = await webApi.decideAdminRefund(
                          refundModal.id,
                          'reject',
                          refundDecisionReason || 'Declined by Admin'
                        );
                        setRefundModal(res.booking);
                        setNotice(`Declined refund for ${refundModal.pnr}.`);
                        await loadAll();
                      }}
                    >
                      Reject Refund
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
