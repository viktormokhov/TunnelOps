/** Ответ GET /api/geomap. */

export type GeoMapNode = {
  id: string;
  label: string;
  kind: "enter" | "exit" | "client" | string;
  ip?: string;
  lat?: number | null;
  lon?: number | null;
  country?: string;
  country_code?: string;
  flag?: string;
  color?: string;
  protocol?: string;
  online?: boolean;
  healthy?: boolean;
  handshake_age_sec?: number | null;
  exit_id?: string;
  /** Клиенты за одним IP / exits в одном кластере на отдалении. */
  members?: { id: string; label: string; exit_id?: string; online?: boolean }[];
  member_count?: number;
};

export type GeoMapEdge = {
  from: string;
  to: string;
  kind?: string;
};

export type GeoMapData = {
  enter_ip?: string;
  default_exit?: string;
  nodes?: GeoMapNode[];
  unresolved?: GeoMapNode[];
  edges?: GeoMapEdge[];
};

export type GeoMapMode = "infra" | "clients";
