/** Ответ GET /api/traffic. */

export type TrafficPeriod = "day" | "week" | "month" | "all";

export type TrafficStats = {
  rx: number;
  tx: number;
  total: number;
};

export type TrafficRow = {
  id?: string;
  label?: string;
  name?: string;
  vpn_ip?: string;
  flag?: string;
  current?: TrafficStats;
  periods?: Partial<Record<TrafficPeriod, TrafficStats>>;
};

export type TrafficData = {
  updated_at?: string;
  snapshots_count?: number;
  interfaces?: TrafficRow[];
  clients?: TrafficRow[];
};
