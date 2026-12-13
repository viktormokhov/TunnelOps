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

function coordKey(lat: number | null | undefined, lon: number | null | undefined): string {
  if (lat == null || lon == null) return "";
  return `${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}`;
}

/** Развести совпадающие geo разных IP — иначе маркеры в одной точке. */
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

/** Одна точка на публичный IP; несколько клиентов на IP — число в круге. */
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

function withGroupedClients(
  nodes: GeoMapNode[],
  selectedClientId: string | null,
): GeoMapNode[] {
  const infra = nodes.filter((n) => n.kind === "enter" || n.kind === "exit");
  // Офлайн-клиенты скрыты: stale real_ip часто «липнет» к enter и перекрывает подпись.
  const clients = nodes.filter((n) => {
    if (n.kind !== "client") return false;
    if (n.online === true) return true;
    if (!selectedClientId) return false;
    return (
      n.id === selectedClientId ||
      n.id === `client:${selectedClientId}` ||
      n.label === selectedClientId
    );
  });
  return [...infra, ...groupClientNodes(clients)];
}

function filterNodes(
  data: GeoMapData | null,
  mode: GeoMapMode,
  selectedClientId: string | null,
): GeoMapNode[] {
  const nodes = data?.nodes || [];
  const base =
    mode === "clients" ? nodes : nodes.filter((n) => n.kind !== "client");
  const grouped = withGroupedClients(base, selectedClientId);
  if (mode !== "clients" || !selectedClientId) return grouped;
  return grouped.flatMap((n) => {
    if (n.kind !== "client") return [n];
    const member = n.members?.find((m) => m.id === selectedClientId);
    if (!member && n.id !== selectedClientId) return [];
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

function edgesForNodes(
  data: GeoMapData | null,
  nodes: GeoMapNode[],
  mode: GeoMapMode,
): { from: string; to: string; kind?: string }[] {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: { from: string; to: string; kind?: string }[] = [];
  for (const e of data?.edges || []) {
    if (e.kind === "tunnel" && nodeIds.has(e.from) && nodeIds.has(e.to)) {
      edges.push(e);
    }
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
  if (exitId) ids.add(`exit:${exitId}`);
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
          online: n.online === false ? 0 : 1,
          exit_id: n.exit_id || "",
          member_count: n.member_count || 1,
          members: (n.members || []).map((m) => m.label).join("\n"),
          member_ids: (n.members || []).map((m) => m.id).join("\n"),
          member_online: (n.members || [])
            .map((m) => (m.online === false ? "0" : "1"))
            .join("\n"),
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
          // не схлопывать client-off → client: офлайн-линия остаётся серой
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

function ensureLayers(map: MlMap) {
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
        "text-offset": [0, 1.2],
        "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
        "text-optional": true,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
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
      // В кластере — сумма клиентов по IP, не число «точек-адресов».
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
          4.5,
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
  // Enter/exit поверх клиентских маркеров — иначе подпись enter перекрывается.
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
  const title =
    String(p.country || "").trim() ||
    String(p.label || "").trim() ||
    members[0] ||
    "";
  const down =
    p.kind === "exit" && Number(p.online) === 0
      ? `<div class="geomap-popup-down">down</div>`
      : "";
  const html = `${title ? `<strong>${title}</strong><br/>` : ""}${down}<code>${String(
    p.ip || "",
  )}</code>${list}`;
  new maplibregl.Popup({
    offset: 12,
    className: "geomap-popup",
    maxWidth: "260px",
  })
    .setLngLat(lngLat)
    .setHTML(html)
    .addTo(map);
}

export function GeoMapPanel({ active }: Props) {
  const [mode, setMode] = useState<GeoMapMode>(readMode);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const fitted = useRef(false);
  const selectedRef = useRef<string | null>(null);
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
    () => filterNodes(data || null, mode, selectedId),
    [data, mode, selectedId],
  );
  const visibleEdges = useMemo(() => {
    const all = edgesForNodes(data || null, visibleNodes, mode);
    if (!selectedId) return all;
    const active = activeIdsForSelection(
      visibleNodes,
      selectedId,
      defaultExit,
    );
    if (!active) return all;
    return all.filter((e) => active.has(e.from) && active.has(e.to));
  }, [data, visibleNodes, mode, selectedId, defaultExit]);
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

    return () => {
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
        selectedId,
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
      (map.getSource("geomap-lines") as GeoJSONSource | undefined)?.setData(
        lineCollection(painted, visibleEdges, activeSet) as never,
      );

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
    selectedId,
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
              value={selectedId || ""}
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
