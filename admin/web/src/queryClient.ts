/** QueryClient и ключи read-GET'ов админки. */

import { QueryClient } from "@tanstack/react-query";

import { api } from "./api";
import type { Boot } from "./boot";
import type { ClientsSnapshot } from "./tabs/clients/types";
import type { DashboardData } from "./tabs/overview/types";
import type { GeoMapData } from "./tabs/geomap/types";
import type { TrafficData } from "./tabs/traffic/types";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: false,
      staleTime: 10_000,
    },
  },
});

export const qk = {
  boot: ["boot"] as const,
  dashboard: ["dashboard"] as const,
  traffic: ["traffic"] as const,
  geo: ["lists", "geo"] as const,
  geomap: ["geomap"] as const,
  clients: ["clients"] as const,
};

export async function fetchBoot(): Promise<Boot | null> {
  return (await api("/api/boot")) as Boot | null;
}

export async function fetchDashboard(): Promise<DashboardData> {
  const data = (await api("/api/dashboard")) as DashboardData | null;
  if (!data?.health) {
    throw new Error("dashboard health missing");
  }
  return data;
}

export async function fetchTraffic(): Promise<TrafficData | null> {
  return (await api("/api/traffic")) as TrafficData | null;
}

export async function fetchGeoList(): Promise<string[]> {
  const data = (await api("/api/lists/geo")) as { items?: string[] } | null;
  return data?.items || [];
}

export async function fetchClients(): Promise<ClientsSnapshot | null> {
  return (await api("/api/clients")) as ClientsSnapshot | null;
}

export async function fetchGeomap(): Promise<GeoMapData | null> {
  return (await api("/api/geomap")) as GeoMapData | null;
}
