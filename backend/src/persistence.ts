import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(__dirname, '../data');
const DB_FILE = path.join(DATA_DIR, 'safargo-db.json');

export interface PersistedState {
  operators: any[];
  passengers: any[];
  agents?: any[];
  buses?: any[];
  seatTemplates?: any[];
  approvedRoutes: any[];
  schedules: any[];
  bookedSeatsMap: Record<string, string[]>;
  bookings: any[];
  paymentOrders?: any[];
  ledgerEntries?: any[];
  settlements?: any[];
  auditLogs?: any[];
  platformConfig?: any;
  smartLocations?: any[];
  reviews: any[];
  operatorLiabilities?: any[];
  operatorAlerts?: any[];
  notifications: any[];
  tickets: any[];
  promos: any[];
  rewards: any[];
  sessions: any[];
  otpChallenges?: any[];
  commissionRate: number;
  syncVersion: number;
}

export function loadPersistedState(): PersistedState | null {
  try {
    if (!fs.existsSync(DB_FILE)) return null;
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    return JSON.parse(raw) as PersistedState;
  } catch {
    return null;
  }
}

export function savePersistedState(state: PersistedState): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, DB_FILE);
  } catch {
    // Non-fatal in restricted envs
  }
}
