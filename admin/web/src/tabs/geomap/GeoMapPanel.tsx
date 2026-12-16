/** Monitoring → Geo Map (MapLibre + dark OSM). */

import { useQuery } from "@tanstack/react-query";
import maplibregl, { type GeoJSONSource, type Map as MlMap } from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";

import "maplibre-gl/dist/maplibre-gl.css";

import { t } from "../../i18n";
import { fetchGeomap, qk } from "../../queryClient";
import { greatCircle, type LngLat } from "./arcs";
import type { GeoMapData, GeoMapMode, GeoMapNode } from "./types";

type Props = { active: boolean };

const MODE_KEY = "tunnel-ops-geomap-mode";
const DARK_STYLE = "https://tiles.openfreemap.org/styles/dark";
const MUTED = "#475569";

function readMode(): GeoMapMode {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    if (raw === "clients" || raw === "infra") return raw;
  } catch {
    /* ignore */
  }
  return "clients";
}

function GeoSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const label = options.find((o) => o.value === value)?.label ?? value;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("click", onDoc);
    return () => document.removeEventListener("click", onDoc);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={`fw-select geomap-select${open ? " is-open" : ""}`}
    >
      <button
        type="button"
        className="fw-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <span className="fw-select-label">{label}</span>
        <span className="fw-select-caret" aria-hidden />
      </button>
      <div className={`fw-select-menu${open ? "" : " hidden"}`} role="listbox">
        {options.map((o) => (
          <button
            key={o.value || "__all"}
            type="button"
            className={`fw-select-option${o.value === value ? " is-active" : ""}`}
            role="option"
            aria-selected={o.value === value}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onChange(o.value);
              setOpen(false);
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const EXIT_GROUP_MAX_ZOOM = 5.5;
const EXIT_GROUP_MAX_KM = 40;

function coordKey(lat: number | null | undefined, lon: number | null | undefined): string {
  if (lat == null || lon == null) return "";
  return `${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}`;
}

function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const toR = Math.PI / 180;
  const dLat = (bLat - aLat) * toR;
  const dLon = (bLon - aLon) * toR;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * toR) * Math.cos(bLat * toR) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(s)));
}

function offsetSameCoords(nodes: GeoMapNode[]): GeoMapNode[] {
  const groups = new Map<string, number[]>();
  nodes.forEach((n, i) => {
    const key = coordKey(n.lat, n.lon);
    if (!key) return;
    const list = groups.get(key);
    if (list) list.push(i);
    else groups.set(key, [i]);
  });
  const out = nodes.map((n) => ({ ...n }));
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    const r = 0.045;
    idxs.forEach((i, k) => {
      const n = out[i];
      const ang = (2 * Math.PI * k) / idxs.length - Math.PI / 2;
      const lat0 = Number(n.lat);
      const lon0 = Number(n.lon);
      const cos = Math.cos((lat0 * Math.PI) / 180) || 1;
      n.lat = lat0 + r * Math.cos(ang);
      n.lon = lon0 + (r * Math.sin(ang)) / cos;
    });
  }
  return out;
}

function groupNearbyExits(exits: GeoMapNode[], maxKm = EXIT_GROUP_MAX_KM): GeoMapNode[] {
  const pending = new Set(
    exits
      .map((n, i) => (n.lat != null && n.lon != null ? i : -1))
      .filter((i) => i >= 0),
  );
  const used = new Set<number>();
  const out: GeoMapNode[] = [];
  for (let seed = 0; seed < exits.length; seed++) {
    if (exits[seed]!.lat == null || exits[seed]!.lon == null) {
      out.push(exits[seed]!);
      continue;
    }
    if (used.has(seed) || !pending.has(seed)) continue;
    pending.delete(seed);
    used.add(seed);
    const cluster = [seed];
    let changed = true;
    while (changed) {
      changed = false;
      for (const i of [...pending]) {
        const a = exits[i]!;
        const hit = cluster.some((j) => {
          const b = exits[j]!;
          return (
            haversineKm(
              Number(a.lat),
              Number(a.lon),
              Number(b.lat),
              Number(b.lon),
            ) <= maxKm
          );
        });
        if (!hit) continue;
        pending.delete(i);
        used.add(i);
        cluster.push(i);
        changed = true;
      }
    }
    const members = cluster.map((i) => exits[i]!);
    members.sort((a, b) => a.label.localeCompare(b.label));
    if (members.length === 1) {
      out.push(members[0]!);
      continue;
    }
    const lat =
      members.reduce((s, m) => s + Number(m.lat), 0) / members.length;
    const lon =
      members.reduce((s, m) => s + Number(m.lon), 0) / members.length;
    const ids = members.map((m) => m.id).sort();
    out.push({
      id: `exit-group:${ids.join("+")}`,
      label: members.map((m) => m.label).join("\n"),
      kind: "exit",
      lat,
      lon,
      ip: members.map((m) => m.ip).filter(Boolean).join(", "),
      country: members[0]!.country,
      country_code: members[0]!.country_code,
      flag: members[0]!.flag || members[0]!.country_code,
      color: members[0]!.color,
      protocol: members[0]!.protocol,
      online: members.every((m) => m.online !== false),
      member_count: members.length,
      members: members.map((m) => ({
        id: m.id,
        label: m.label,
        exit_id: m.id.replace(/^exit:/, ""),
        online: m.online !== false,
      })),
    });
  }
  return out;
}

function groupClientNodes(clients: GeoMapNode[]): GeoMapNode[] {
  const byIp = new Map<string, GeoMapNode[]>();
  for (const c of clients) {
    const ip = String(c.ip || "").trim() || c.id;
    const list = byIp.get(ip);
    if (list) list.push(c);
    else byIp.set(ip, [c]);
  }
  const out: GeoMapNode[] = [];
  for (const [ip, members] of byIp) {
    members.sort((a, b) => a.label.localeCompare(b.label));
    const online = members.some((m) => m.online === true);
    const exits = [
      ...new Set(
        members.map((m) => String(m.exit_id || "").trim()).filter(Boolean),
      ),
    ];
    const label = members.length === 1 ? members[0].label : "";
    out.push({
      id: `client-ip:${ip}`,
      label,
      kind: "client",
      ip,
      lat: members[0].lat,
      lon: members[0].lon,
      country: members[0].country,
      country_code: members[0].country_code,
      color: online ? "#a78bfa" : "#64748b",
      online,
      exit_id: exits.length === 1 ? exits[0] : members[0].exit_id,
      member_count: members.length,
      members: members.map((m) => ({
        id: m.id,
        label: m.label,
        exit_id: m.exit_id,
        online: m.online === true,
      })),
    });
  }
  return offsetSameCoords(out);
}

function nudgeClientsFromEnter(
  clients: GeoMapNode[],
  enter: GeoMapNode | undefined,
): GeoMapNode[] {
  if (!enter || enter.lat == null || enter.lon == null) return clients;
  const eLat = Number(enter.lat);
  const eLon = Number(enter.lon);
  const overlapping = clients.filter(
    (c) =>
      c.lat != null &&
      c.lon != null &&
      haversineKm(Number(c.lat), Number(c.lon), eLat, eLon) < 5,
  );
  if (!overlapping.length) return clients;
  return clients.map((c) => {
    const idx = overlapping.findIndex((o) => o.id === c.id);
    if (idx < 0) return c;
    const ang = Math.PI / 2 + (idx * (2 * Math.PI)) / overlapping.length;
    const r = 0.35;
    const cos = Math.cos((eLat * Math.PI) / 180) || 1;
    return {
      ...c,
      lat: eLat + r * Math.cos(ang),
      lon: eLon + (r * Math.sin(ang)) / cos,
    };
  });
}

function withGroupedClients(
  nodes: GeoMapNode[],
  selectedClientId: string | null,
  groupExits: boolean,
): GeoMapNode[] {
  const enter = nodes.filter((n) => n.kind === "enter");
  const exits = nodes.filter((n) => n.kind === "exit");
  const infra = [
    ...enter,
    ...(groupExits ? groupNearbyExits(exits) : exits),
  ];
  const rawClients = nodes.filter((n) => {
    if (n.kind !== "client") return false;
    if (n.online === true) return true;
    if (!selectedClientId) return false;
    return (
      n.id === selectedClientId ||
      n.id === `client:${selectedClientId}` ||
      n.label === selectedClientId
    );
  });
  const clients = nudgeClientsFromEnter(
    groupClientNodes(rawClients),
    enter[0],
  );
  return [...infra, ...clients];
}

function isClientSelection(id: string | null): boolean {
  if (!id) return false;
  return (
    id.startsWith("client:") ||
    id.startsWith("client-ip:") ||
    (!id.startsWith("exit:") &&
      !id.startsWith("exit-group:") &&
      id !== "enter")
  );
}

function filterNodes(
  data: GeoMapData | null,
  mode: GeoMapMode,
  selectedClientId: string | null,
  mapZoom: number,
): GeoMapNode[] {
  const nodes = data?.nodes || [];
  const base =
    mode === "clients" ? nodes : nodes.filter((n) => n.kind !== "client");
  const groupExits = mapZoom < EXIT_GROUP_MAX_ZOOM;
  const clientSel = isClientSelection(selectedClientId) ? selectedClientId : null;
  const grouped = withGroupedClients(base, clientSel, groupExits);
  if (mode !== "clients" || !clientSel) return grouped;
  return grouped.flatMap((n) => {
    if (n.kind !== "client") return [n];
    const member = n.members?.find((m) => m.id === clientSel);
    if (!member && n.id !== clientSel) return [];
    if (!member) return [n];
    return [
      {
        ...n,
        label: member.label,
        online: member.online === true,
        exit_id: member.exit_id || n.exit_id,
        member_count: 1,
        members: [member],
        color: member.online === true ? "#a78bfa" : "#64748b",
      },
    ];
  });
}

function exitIdAlias(nodes: GeoMapNode[]): Map<string, string> {
  /** exit:frankfurt → exit-group:… когда схлопнуты. */
  const alias = new Map<string, string>();
  for (const n of nodes) {
    if (!n.id.startsWith("exit-group:") || !n.members?.length) continue;
    for (const m of n.members) {
      alias.set(m.id, n.id);
      const bare = String(m.exit_id || "").trim();
      if (bare) alias.set(`exit:${bare}`, n.id);
    }
  }
  return alias;
}

function edgesForNodes(
  data: GeoMapData | null,
  nodes: GeoMapNode[],
  mode: GeoMapMode,
): { from: string; to: string; kind?: string }[] {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const alias = exitIdAlias(nodes);
  const edges: { from: string; to: string; kind?: string }[] = [];
  const seen = new Set<string>();
  for (const e of data?.edges || []) {
    if (e.kind !== "tunnel") continue;
    const from = alias.get(e.from) || e.from;
    const to = alias.get(e.to) || e.to;
    if (!nodeIds.has(from) || !nodeIds.has(to)) continue;
    const key = `${from}>${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ ...e, from, to });
  }
  if (mode === "clients" && nodeIds.has("enter")) {
    for (const n of nodes) {
      if (n.kind !== "client") continue;
      edges.push({
        from: n.id,
        to: "enter",
        kind: n.online === false ? "client-off" : "client",
      });
    }
  }
  return edges;
}

function activeIdsForSelection(
  nodes: GeoMapNode[],
  selectedClientId: string | null,
  defaultExit: string,
): Set<string> | null {
  if (!isClientSelection(selectedClientId)) return null;
  if (!selectedClientId) return null;
  const group = nodes.find(
    (n) =>
      n.kind === "client" &&
      (n.id === selectedClientId ||
        n.members?.some((m) => m.id === selectedClientId)),
  );
  if (!group) return null;
  const member = group.members?.find((m) => m.id === selectedClientId);
  const exitId = String(
    member?.exit_id || group.exit_id || defaultExit || "",
  ).trim();
  const ids = new Set<string>([group.id, "enter"]);
  if (exitId) {
    const exitNodeId = `exit:${exitId}`;
    ids.add(exitNodeId);
    for (const n of nodes) {
      if (
        n.id.startsWith("exit-group:") &&
        n.members?.some(
          (m) => m.id === exitNodeId || m.exit_id === exitId,
        )
      ) {
        ids.add(n.id);
      }
    }
  }
  return ids;
}

function pointCollection(nodes: GeoMapNode[], active: Set<string> | null) {
  return {
    type: "FeatureCollection" as const,
    features: nodes
      .filter((n) => n.lat != null && n.lon != null)
      .map((n) => ({
        type: "Feature" as const,
        properties: {
          id: n.id,
          label: n.label,
          kind: n.kind,
          ip: n.ip || "",
          color: n.color || "#94a3b8",
          country: n.country || "",
          flag: n.flag || n.country_code || "",
          online: n.online === false ? 0 : 1,
          exit_id: n.exit_id || "",
          member_count: n.member_count || 1,
          members: (n.members || []).map((m) => m.label).join("\n"),
          member_ids: (n.members || []).map((m) => m.id).join("\n"),
          member_online: (n.members || [])
            .map((m) => (m.online === false ? "0" : "1"))
            .join("\n"),
          protocol: n.protocol || "",
          handshake_age_sec:
            n.handshake_age_sec == null ? "" : String(n.handshake_age_sec),
          dim: active && !active.has(n.id) ? 1 : 0,
        },
        geometry: {
          type: "Point" as const,
          coordinates: [Number(n.lon), Number(n.lat)] as LngLat,
        },
      })),
  };
}

function lineCollection(
  nodes: GeoMapNode[],
  edges: { from: string; to: string; kind?: string }[],
  active: Set<string> | null,
) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    type: "FeatureCollection" as const,
    features: edges
      .map((e) => {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (
          !a ||
          !b ||
          a.lat == null ||
          a.lon == null ||
          b.lat == null ||
          b.lon == null
        ) {
          return null;
        }
        let kind = e.kind || "tunnel";
        if (active) {
          const onPath = active.has(e.from) && active.has(e.to);
          if (!onPath) kind = "muted";
        }
        return {
          type: "Feature" as const,
          properties: { kind },
          geometry: {
            type: "LineString" as const,
            coordinates: greatCircle(
              [Number(a.lon), Number(a.lat)],
              [Number(b.lon), Number(b.lat)],
            ),
          },
        };
      })
      .filter(Boolean),
  };
}

type ClientLineFeat = {
  type: "Feature";
  properties: { kind: string };
  geometry: { type: "LineString"; coordinates: LngLat[] };
};

function clientLineKind(
  p: Record<string, unknown>,
  active: Set<string> | null,
  clustered: boolean,
): string {
  let kind = "client";
  if (!clustered && Number(p.online) === 0) kind = "client-off";
  if (active && !clustered) {
    const id = String(p.id || "");
    const memberIds = String(p.member_ids || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const onPath =
      active.has(id) || memberIds.some((m) => active.has(m));
    if (!onPath) kind = "muted";
  }
  return kind;
}

function clientLinesFromNodes(
  enter: GeoMapNode,
  clients: GeoMapNode[],
  active: Set<string> | null,
): ClientLineFeat[] {
  if (enter.lat == null || enter.lon == null) return [];
  const enterLL: LngLat = [Number(enter.lon), Number(enter.lat)];
  const out: ClientLineFeat[] = [];
  for (const n of clients) {
    if (n.lat == null || n.lon == null) continue;
    const coords: LngLat = [Number(n.lon), Number(n.lat)];
    const memberIds = (n.members || []).map((m) => m.id);
    const kind = clientLineKind(
      {
        id: n.id,
        online: n.online === false ? 0 : 1,
        member_ids: memberIds.join("\n"),
      },
      active,
      false,
    );
    out.push({
      type: "Feature",
      properties: { kind },
      geometry: {
        type: "LineString",
        coordinates: greatCircle(coords, enterLL),
      },
    });
  }
  return out;
}

function clientLinesFromVisible(
  map: MlMap,
  enter: GeoMapNode,
  active: Set<string> | null,
): ClientLineFeat[] {
  if (enter.lat == null || enter.lon == null) return [];
  const enterLL: LngLat = [Number(enter.lon), Number(enter.lat)];
  const feats = map.querySourceFeatures("geomap-clients");
  const seen = new Set<string>();
  const out: ClientLineFeat[] = [];
  for (const f of feats) {
    if (f.geometry?.type !== "Point") continue;
    const coords = f.geometry.coordinates as LngLat;
    const p = (f.properties || {}) as Record<string, unknown>;
    const clustered = Boolean(p.cluster);
    const key = clustered
      ? `c:${p.cluster_id}`
      : `p:${String(p.id || coords.join(","))}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      type: "Feature",
      properties: { kind: clientLineKind(p, active, clustered) },
      geometry: {
        type: "LineString",
        coordinates: greatCircle(coords, enterLL),
      },
    });
  }
  return out;
}

function ensureLayers(map: MlMap) {
  if (map.getSource("geomap-clients") && !map.getLayer("geomap-clusters")) {
    for (const id of [
      "geomap-client-labels",
      "geomap-client-count",
      "geomap-client-circles",
    ]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    if (map.getSource("geomap-clients")) map.removeSource("geomap-clients");
  }
  if (!map.getSource("geomap-lines")) {
    map.addSource("geomap-lines", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: "geomap-arcs",
      type: "line",
      source: "geomap-lines",
      paint: {
        "line-color": [
          "match",
          ["get", "kind"],
          "client",
          "#a78bfa",
          "client-off",
          "#64748b",
          "tunnel-off",
          "#64748b",
          "muted",
          "#334155",
          "#4ade80",
        ],
        "line-width": ["match", ["get", "kind"], "muted", 1, "tunnel-off", 1.5, 2],
        "line-opacity": [
          "match",
          ["get", "kind"],
          "client-off",
          0.4,
          "tunnel-off",
          0.35,
          "muted",
          0.18,
          0.8,
        ],
      },
    });
  }
  if (!map.getSource("geomap-infra")) {
    map.addSource("geomap-infra", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    map.addLayer({
      id: "geomap-infra-circles",
      type: "circle",
      source: "geomap-infra",
      paint: {
        "circle-radius": ["match", ["get", "kind"], "enter", 7, 6],
        "circle-color": ["get", "color"],
        "circle-opacity": [
          "case",
          ["==", ["get", "dim"], 1],
          0.35,
          ["==", ["get", "online"], 0],
          0.45,
          1,
        ],
        "circle-stroke-width": [
          "case",
          ["all", ["==", ["get", "kind"], "exit"], ["==", ["get", "online"], 0]],
          2,
          1.5,
        ],
        "circle-stroke-color": [
          "case",
          ["all", ["==", ["get", "kind"], "exit"], ["==", ["get", "online"], 0]],
          "#f87171",
          "#0f172a",
        ],
      },
    });
    map.addLayer({
      id: "geomap-infra-labels",
      type: "symbol",
      source: "geomap-infra",
      layout: {
        "text-field": [
          "case",
          ["all", ["==", ["get", "kind"], "exit"], ["==", ["get", "online"], 0]],
          ["concat", ["get", "label"], " ↓"],
          ["get", "label"],
        ],
        "text-size": 11,
        "text-offset": [0, 1.85],
        "text-anchor": "top",
        "text-line-height": 1.15,
        "text-max-width": 18,
        "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
        "text-optional": true,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
      },
      paint: {
        "text-color": [
          "case",
          ["==", ["get", "dim"], 1],
          "#64748b",
          ["==", ["get", "online"], 0],
          "#f87171",
          "#e2e8f0",
        ],
        "text-halo-color": "#0f172a",
        "text-halo-width": 1.2,
      },
    });
  }
  if (!map.getSource("geomap-clients")) {
    map.addSource("geomap-clients", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      cluster: true,
      clusterMaxZoom: 10,
      clusterRadius: 52,
      clusterProperties: {
        clients: ["+", ["get", "member_count"]],
      },
    });
    map.addLayer({
      id: "geomap-clusters",
      type: "circle",
      source: "geomap-clients",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": "#818cf8",
        "circle-radius": ["step", ["get", "clients"], 14, 4, 18, 8, 22],
        "circle-stroke-width": 2,
        "circle-stroke-color": "#0f172a",
      },
    });
    map.addLayer({
      id: "geomap-cluster-count",
      type: "symbol",
      source: "geomap-clients",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["to-string", ["get", "clients"]],
        "text-size": 12,
        "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: { "text-color": "#0f172a" },
    });
    map.addLayer({
      id: "geomap-client-circles",
      type: "circle",
      source: "geomap-clients",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-radius": [
          "case",
          [">", ["get", "member_count"], 1],
          8,
          5,
        ],
        "circle-color": ["get", "color"],
        "circle-opacity": [
          "case",
          ["==", ["get", "online"], 0],
          0.5,
          1,
        ],
        "circle-stroke-width": 1.5,
        "circle-stroke-color": "#0f172a",
      },
    });
    map.addLayer({
      id: "geomap-client-count",
      type: "symbol",
      source: "geomap-clients",
      filter: [
        "all",
        ["!", ["has", "point_count"]],
        [">", ["get", "member_count"], 1],
      ],
      layout: {
        "text-field": ["to-string", ["get", "member_count"]],
        "text-size": 12,
        "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: { "text-color": "#0f172a" },
    });
    map.addLayer({
      id: "geomap-client-labels",
      type: "symbol",
      source: "geomap-clients",
      filter: [
        "all",
        ["!", ["has", "point_count"]],
        ["==", ["get", "member_count"], 1],
        ["==", ["get", "online"], 1],
      ],
      layout: {
        "text-field": ["get", "label"],
        "text-size": 11,
        "text-offset": [0, 1.35],
        "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
        "text-optional": true,
      },
      paint: {
        "text-color": "#e2e8f0",
        "text-halo-color": "#0f172a",
        "text-halo-width": 1.2,
      },
    });
  }
  if (map.getLayer("geomap-infra-circles")) {
    map.moveLayer("geomap-infra-circles");
  }
  if (map.getLayer("geomap-infra-labels")) {
    map.moveLayer("geomap-infra-labels");
  }
}

function showPopup(
  map: MlMap,
  lngLat: maplibregl.LngLatLike,
  p: Record<string, unknown>,
) {
  const members = String(p.members || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const memberOnline = String(p.member_online || "")
    .split("\n")
    .map((s) => s.trim());
  const list =
    members.length > 1
      ? `<ul class="geomap-popup-list">${members
          .map((m, i) => {
            const off = memberOnline[i] === "0";
            return `<li class="${off ? "is-off" : "is-on"}">${m}</li>`;
          })
          .join("")}</ul>`
      : "";
  const kind = String(p.kind || "");
  const isExit = kind === "exit" || kind === "enter";
  const title = isExit
    ? String(p.label || "").trim() || members[0] || ""
    : String(p.country || "").trim() ||
      String(p.label || "").trim() ||
      members[0] ||
      "";
  const flag = String(p.flag || "").trim().toLowerCase();
  const flagHtml =
    flag.length === 2
      ? `<img class="exit-flag-round geomap-popup-flag" src="https://flagcdn.com/w80/${flag}.png" width="18" height="18" alt="" /> `
      : "";
  const down =
    kind === "exit" && Number(p.online) === 0
      ? `<div class="geomap-popup-down">down</div>`
      : "";
  const proto = String(p.protocol || "").trim();
  const hsRaw = String(p.handshake_age_sec || "").trim();
  const hs =
    hsRaw && Number.isFinite(Number(hsRaw))
      ? `<div class="geomap-popup-meta">handshake ${Math.round(Number(hsRaw))}s</div>`
      : "";
  const protoHtml = proto
    ? `<div class="geomap-popup-meta">${proto}</div>`
    : "";
  const meta = isExit ? `${protoHtml}${hs}` : "";
  const html = `${title ? `<strong>${flagHtml}${title}</strong><br/>` : ""}${down}${meta}<code>${String(
    p.ip || "",
  )}</code>${list}`;
  new maplibregl.Popup({
    offset: 12,
    className: "geomap-popup",
    maxWidth: "280px",
    closeButton: false,
    closeOnClick: true,
  })
    .setLngLat(lngLat)
    .setHTML(html)
    .addTo(map);
}

export function GeoMapPanel({ active }: Props) {
  const [mode, setMode] = useState<GeoMapMode>(readMode);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapZoom, setMapZoom] = useState(3.2);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const fitted = useRef(false);
  const flagMarkersRef = useRef<maplibregl.Marker[]>([]);
  const selectedRef = useRef<string | null>(null);
  const linePaintRef = useRef<{
    enter: GeoMapNode | null;
    activeSet: Set<string> | null;
    tunnelFeatures: ClientLineFeat[];
    leafLines: ClientLineFeat[];
  }>({
    enter: null,
    activeSet: null,
    tunnelFeatures: [],
    leafLines: [],
  });
  selectedRef.current = selectedId;

  const q = useQuery({
    queryKey: qk.geomap,
    queryFn: fetchGeomap,
    enabled: active,
    refetchInterval: active ? 30_000 : false,
  });

  const data = q.data;
  const defaultExit = String(data?.default_exit || "");
  const visibleNodes = useMemo(
    () => filterNodes(data || null, mode, selectedId, mapZoom),
    [data, mode, selectedId, mapZoom],
  );
  const clientSel = isClientSelection(selectedId) ? selectedId : null;
  const visibleEdges = useMemo(() => {
    const all = edgesForNodes(data || null, visibleNodes, mode);
    if (!clientSel) return all;
    const active = activeIdsForSelection(
      visibleNodes,
      clientSel,
      defaultExit,
    );
    if (!active) return all;
    return all.filter((e) => active.has(e.from) && active.has(e.to));
  }, [data, visibleNodes, mode, clientSel, defaultExit]);
  const clientOptions = useMemo(() => {
    const opts = [{ value: "", label: t("geomap.pick_client_all") }];
    for (const n of data?.nodes || []) {
      if (n.kind !== "client") continue;
      opts.push({ value: n.id, label: n.label });
    }
    opts.sort((a, b) => {
      if (!a.value) return -1;
      if (!b.value) return 1;
      return a.label.localeCompare(b.label);
    });
    return opts;
  }, [data]);
  const unresolved = useMemo(() => {
    const base = data?.unresolved || [];
    if (mode === "clients") return base;
    return base.filter((n) => n.kind !== "client");
  }, [data, mode]);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }, [mode]);

  useEffect(() => {
    setSelectedId(null);
  }, [mode]);

  useEffect(() => {
    if (!active || !hostRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: hostRef.current,
      style: DARK_STYLE,
      center: [20, 45],
      zoom: 3.2,
      pitch: 0,
      maxPitch: 0,
      bearing: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    mapRef.current = map;
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.addControl(
      new maplibregl.NavigationControl({
        showCompass: false,
        visualizePitch: false,
      }),
      "bottom-right",
    );
    map.on("load", () => {
      ensureLayers(map);
      requestAnimationFrame(() => {
        map.resize();
        map.redraw();
      });
    });

    const setPtr = (on: boolean) => {
      map.getCanvas().style.cursor = on ? "pointer" : "";
    };
    for (const layer of [
      "geomap-infra-circles",
      "geomap-client-circles",
      "geomap-clusters",
    ]) {
      map.on("mouseenter", layer, () => setPtr(true));
      map.on("mouseleave", layer, () => setPtr(false));
    }

    map.on("click", "geomap-clusters", (e) => {
      const f = e.features?.[0];
      if (!f || f.geometry.type !== "Point") return;
      const src = map.getSource("geomap-clients") as GeoJSONSource;
      const clusterId = Number(f.properties?.cluster_id);
      if (!Number.isFinite(clusterId)) return;
      const center = f.geometry.coordinates as [number, number];
      void src.getClusterExpansionZoom(clusterId).then((zoom) => {
        map.easeTo({ center, zoom });
      });
    });

    map.on("click", "geomap-client-circles", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = (f.properties || {}) as Record<string, unknown>;
      const memberIds = String(p.member_ids || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      const pick = memberIds[0] || String(p.id || "");
      setSelectedId((cur) => {
        if (!pick) return null;
        if (cur && (cur === pick || memberIds.includes(cur))) return null;
        return pick;
      });
      showPopup(map, e.lngLat, p);
    });

    map.on("click", "geomap-infra-circles", (e) => {
      const f = e.features?.[0];
      if (!f) return;
      if (selectedRef.current) setSelectedId(null);
      showPopup(
        map,
        e.lngLat,
        (f.properties || {}) as Record<string, unknown>,
      );
    });

    map.on("click", (e) => {
      const hits = map.queryRenderedFeatures(e.point, {
        layers: [
          "geomap-client-circles",
          "geomap-clusters",
          "geomap-infra-circles",
        ],
      });
      if (!hits.length) setSelectedId(null);
    });

    const syncExitGroupZoom = () => {
      const z = map.getZoom();
      setMapZoom((prev) => {
        const was = prev < EXIT_GROUP_MAX_ZOOM;
        const now = z < EXIT_GROUP_MAX_ZOOM;
        return was !== now ? z : prev;
      });
    };
    const repaintClientLines = () => {
      const ctx = linePaintRef.current;
      if (!ctx.enter || ctx.enter.lat == null || ctx.enter.lon == null) return;
      const visible = clientLinesFromVisible(map, ctx.enter, ctx.activeSet);
      const clientFeats = visible.length ? visible : ctx.leafLines;
      (map.getSource("geomap-lines") as GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features: [...ctx.tunnelFeatures, ...clientFeats],
      } as never);
    };
    const onZoomEnd = () => {
      syncExitGroupZoom();
      map.once("idle", repaintClientLines);
    };
    map.on("zoomend", onZoomEnd);
    map.on("load", syncExitGroupZoom);

    return () => {
      map.off("zoomend", onZoomEnd);
      map.off("load", syncExitGroupZoom);
      for (const m of flagMarkersRef.current) m.remove();
      flagMarkersRef.current = [];
      map.remove();
      mapRef.current = null;
      fitted.current = false;
    };
  }, [active]);

  useEffect(() => {
    const map = mapRef.current;
    if (!active || !map) return;
    const apply = () => {
      if (!map.isStyleLoaded()) return;
      ensureLayers(map);

      const activeSet = activeIdsForSelection(
        visibleNodes,
        clientSel,
        defaultExit,
      );
      const infraNodes = visibleNodes.filter(
        (n) => n.kind === "enter" || n.kind === "exit",
      );
      const clientNodes = visibleNodes.filter((n) => n.kind === "client");
      const painted = visibleNodes.map((n) => {
        if (!activeSet) return n;
        if (activeSet.has(n.id)) return n;
        return { ...n, color: MUTED };
      });
      const infraPainted = painted.filter(
        (n) => n.kind === "enter" || n.kind === "exit",
      );
      const clientPainted = painted.filter((n) => n.kind === "client");

      (map.getSource("geomap-infra") as GeoJSONSource | undefined)?.setData(
        pointCollection(infraPainted, activeSet) as never,
      );
      (map.getSource("geomap-clients") as GeoJSONSource | undefined)?.setData(
        pointCollection(clientPainted, activeSet) as never,
      );
      const infraEdges = visibleEdges.filter(
        (e) => !String(e.kind || "").startsWith("client"),
      );
      const tunnelFc = lineCollection(painted, infraEdges, activeSet);
      const enterNode = painted.find((n) => n.id === "enter") || null;
      const tunnelFeatures = (tunnelFc.features || []) as ClientLineFeat[];
      const leafLines = enterNode
        ? clientLinesFromNodes(enterNode, clientPainted, activeSet)
        : [];
      linePaintRef.current = {
        enter: enterNode,
        activeSet,
        tunnelFeatures,
        leafLines,
      };
      (map.getSource("geomap-lines") as GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features: [...tunnelFeatures, ...leafLines],
      } as never);
      map.once("idle", () => {
        if (!enterNode) return;
        const visible = clientLinesFromVisible(map, enterNode, activeSet);
        const clientFeats = visible.length ? visible : leafLines;
        (map.getSource("geomap-lines") as GeoJSONSource | undefined)?.setData({
          type: "FeatureCollection",
          features: [...tunnelFeatures, ...clientFeats],
        } as never);
      });

      map.setFilter("geomap-infra-circles", ["==", ["get", "flag"], ""]);

      for (const m of flagMarkersRef.current) m.remove();
      flagMarkersRef.current = [];
      for (const n of infraPainted) {
        const code = String(n.flag || n.country_code || "")
          .trim()
          .toLowerCase();
        if (
          (n.kind !== "exit" && n.kind !== "enter") ||
          code.length !== 2 ||
          n.lat == null ||
          n.lon == null
        ) {
          continue;
        }
        const wrap = document.createElement("button");
        wrap.type = "button";
        wrap.className = "geomap-node-marker";
        if (activeSet && !activeSet.has(n.id)) wrap.classList.add("is-dim");
        if (n.kind === "exit" && n.online === false) {
          wrap.classList.add("is-down");
        }
        wrap.style.setProperty("--node-color", n.color || "#94a3b8");
        wrap.title = n.label || n.id;
        wrap.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (selectedRef.current) setSelectedId(null);
          showPopup(map, [Number(n.lon), Number(n.lat)], {
            id: n.id,
            label: n.label,
            kind: n.kind,
            ip: n.ip || "",
            protocol: n.protocol || "",
            country: n.country || "",
            flag: code,
            online: n.online === false ? 0 : 1,
            handshake_age_sec:
              n.handshake_age_sec == null ? "" : String(n.handshake_age_sec),
            members: (n.members || []).map((m) => m.label).join("\n"),
            member_online: (n.members || [])
              .map((m) => (m.online === false ? "0" : "1"))
              .join("\n"),
          });
        });
        const img = document.createElement("img");
        img.src = `https://flagcdn.com/w80/${code}.png`;
        img.alt = "";
        img.draggable = false;
        wrap.appendChild(img);
        flagMarkersRef.current.push(
          new maplibregl.Marker({ element: wrap, anchor: "center" })
            .setLngLat([Number(n.lon), Number(n.lat)])
            .addTo(map),
        );
      }

      const coords = [...infraNodes, ...clientNodes]
        .filter((n) => n.lat != null && n.lon != null)
        .map((n) => [Number(n.lon), Number(n.lat)] as LngLat);
      if (coords.length && !fitted.current) {
        const bounds = coords.reduce(
          (b, c) => b.extend(c),
          new maplibregl.LngLatBounds(coords[0], coords[0]),
        );
        map.fitBounds(bounds, { padding: 72, maxZoom: 6, duration: 600 });
        fitted.current = true;
      }
      map.resize();
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
  }, [
    active,
    visibleNodes,
    visibleEdges,
    clientSel,
    defaultExit,
    q.dataUpdatedAt,
  ]);

  useEffect(() => {
    fitted.current = false;
  }, [mode]);

  if (!active) return null;

  return (
    <div className="geomap-panel">
      <div className="panel-head geomap-head">
        <h2 className="panel-title">{t("nav.geomap")}</h2>
        <div className="geomap-mode" role="tablist" aria-label={t("nav.geomap")}>
          <button
            type="button"
            className={`geomap-mode-btn${mode === "infra" ? " is-active" : ""}`}
            onClick={() => setMode("infra")}
          >
            {t("geomap.mode_infra")}
          </button>
          <button
            type="button"
            className={`geomap-mode-btn${mode === "clients" ? " is-active" : ""}`}
            onClick={() => setMode("clients")}
          >
            {t("geomap.mode_clients")}
          </button>
        </div>
      </div>
      {mode === "clients" ? (
        <div className="geomap-client-bar">
          <label className="geomap-client-pick">
            <span>{t("geomap.pick_client")}</span>
            <GeoSelect
              value={clientSel || ""}
              options={clientOptions}
              onChange={(v) => setSelectedId(v || null)}
            />
          </label>
        </div>
      ) : null}
      {q.isError ? (
        <p className="hint error">{(q.error as Error)?.message || "error"}</p>
      ) : null}
      <div className="geomap-frame">
        <div ref={hostRef} className="geomap-canvas" />
        {q.isLoading ? (
          <p className="geomap-loading hint">{t("geomap.loading")}</p>
        ) : null}
      </div>
      {unresolved.length ? (
        <div className="geomap-unresolved">
          <div className="geomap-unresolved-title">{t("geomap.no_coords")}</div>
          <ul>
            {unresolved.map((n) => (
              <li key={n.id}>
                <strong>{n.label}</strong>
                {n.ip ? (
                  <>
                    {" "}
                    <code>{n.ip}</code>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
