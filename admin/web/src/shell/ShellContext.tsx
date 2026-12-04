/** Состояние оболочки для вкладок и модалок. */

import { createContext, useContext } from "react";

import type { Boot } from "../boot";
import type { RoutingSnapshot } from "../routing/types";

export type ProtocolCfg = {
  enabled?: boolean;
  listen_port?: number;
  endpoint_host?: string;
  dns_primary?: string;
  dns_secondary?: string;
  server_name?: string;
  dest?: string;
};

export type ProtocolsMap = Record<string, ProtocolCfg | undefined>;

export type { RoutingSnapshot };

export type ShellContextValue = {
  boot: Boot | null;
  protocols: ProtocolsMap;
  setProtocols: (next: ProtocolsMap) => void;
  routing: RoutingSnapshot | null;
  setRouting: (next: RoutingSnapshot) => void;
  openPassword: () => void;
  showError: (msg: string) => void;
};

const ShellContext = createContext<ShellContextValue | null>(null);

export function useShell(): ShellContextValue {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error("useShell outside provider");
  return ctx;
}

export { ShellContext };