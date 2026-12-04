/** Ответ GET /api/routing и фасеты журнала. */

import type { ColFacet } from "../../ui/ColFilterTh";

export type FilterKey = "client" | "source_real" | "type" | "route";

export type RoutingFacets = {
  client: ColFacet[];
  source_real: ColFacet[];
  source_vpn: ColFacet[];
  type: ColFacet[];
  route: ColFacet[];
};

export type RoutingEvent = {
  time?: string;
  source_name?: string;
  source_vpn?: string;
  source_real?: string;
  destination?: string;
  dns?: string;
  sniffed?: string;
  traffic_type?: string;
  route?: string;
};

export type RoutingLogResponse = {
  date: string;
  offset: number;
  limit: number;
  total: number;
  events: RoutingEvent[];
  facets?: RoutingFacets;
  error?: string;
  hint?: string;
};
