# Mobile admin (phone-first) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Phone-first shell (bottom tabs + More sheet), fix client modal bottom clip, show AWG exit IP:port; desktop sidebar unchanged.

**Architecture:** Same React SPA. `Shell` switches chrome at `max-width: 768px` via `matchMedia`. Primary tabs map to existing `TabId`s; secondary tabs live in `MoreSheet`. Bugfixes are independent and land first so mobile work sits on a clean base.

**Tech Stack:** React 19, Vite, existing CSS (`mobile.css` / `clients.css` / `polish.css`), FastAPI unchanged unless AWG endpoint still missing after UI fallback.

**Spec:** `docs/specs/2026-12-05-mobile-admin-design.md`

## Global Constraints

- Breakpoint phone: `max-width: 768px` (match existing `mobile.css`).
- Bottom tabs: Клиенты / Обзор / Exits / Сервер / Ещё → `clients` / `overview` / `exits` / `health` + More sheet.
- More sheet tabs: `routing`, `traffic`, `domains`, `ip-cidr`, `geo`, `settings`.
- Desktop ≥769: keep sidebar + hamburger collapse; no bottom bar.
- Secrets never in API responses; endpoint host:port is public.
- Docstrings new public TS modules: short Russian comments at file top (match repo).
- No `ponytail:` comments; minimal diff; OCP via new shell modules.
- AGENTS.md: no new deps for nav.

## File map

| File | Role |
|------|------|
| `admin/web/src/routing/badges.tsx` | `exitEndpointRaw` fallback to `tunnel_status.endpoint` |
| `admin/web/src/routing/exitEndpoint.selfcheck.mjs` | Node self-check for host/port parsing |
| `admin/web/assets/css/clients.css` | Modal flex scroll contract |
| `admin/web/assets/css/polish.css` | `client-detail-body` flex/min-height |
| `admin/web/assets/css/mobile.css` | Tab bar, hide drawer chrome, sheet z-index, content padding |
| `admin/web/src/shell/mobileNav.ts` | Primary / more tab lists + helpers |
| `admin/web/src/shell/MobileTabBar.tsx` | Bottom tab bar UI |
| `admin/web/src/shell/MoreSheet.tsx` | «Ещё» bottom sheet |
| `admin/web/src/shell/Shell.tsx` | Wire mobile chrome; hide nav-toggle on phone when tab bar used |
| `admin/web/assets/i18n/ru.json` + `en.json` | `nav.more` if missing |
| `admin/web/src/ui/Modal.tsx` | Optional: `modal-body` wrap — only if CSS alone insufficient |

---

### Task 1: Client detail modal — stop bottom clip

**Files:**
- Modify: `admin/web/assets/css/clients.css` (`.modal-card`, `.modal-footer`)
- Modify: `admin/web/assets/css/polish.css` (`.client-detail-body`)
- Modify: `admin/web/assets/css/mobile.css` (modal sheet + safe-area if needed)

**Interfaces:**
- Consumes: existing Modal markup (`modal-card` > `modal-header` + `client-detail-body` + `modal-footer`)
- Produces: scrollable body; sticky footer always visible

- [ ] **Step 1: Fix flex scroll on desktop modal card**

In `clients.css`, ensure `.modal-card` stays `display: flex; flex-direction: column;` and add:

```css
.modal-card > .modal-header,
.modal-card > .modal-footer {
  flex-shrink: 0;
}
.modal-card > .client-detail-body,
.modal-card > .modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}
```

In `polish.css`, update `.client-detail-body` so it does not fight the parent (keep gap/padding; set `min-height: 0` and `overflow-y: auto` if not already).

- [ ] **Step 2: Align mobile sheet with same contract**

In `mobile.css` `@media (max-width: 768px)` block for `.modal` / `.modal-card`:

- Keep bottom-sheet alignment (`align-items: flex-end`).
- Set `.modal-card` `max-height: min(92dvh, 100%)` and `overflow: hidden` (scroll only inside body).
- Footer `padding-bottom: max(0.9rem, env(safe-area-inset-bottom))`.

Do **not** scroll the whole `.modal` overlay and the body at once — one scroll owner: the body.

- [ ] **Step 3: Manual verify**

Run: `cd admin/web && npm run build`  
Expected: build OK.

In browser (narrow or phone): open client card «Mama» — scroll to Sites / Limit / Config; Delete + Done stay visible; no content trapped under footer.

- [ ] **Step 4: Commit**

```bash
git add admin/web/assets/css/clients.css admin/web/assets/css/polish.css admin/web/assets/css/mobile.css
git commit -m "fix: let client detail modal body scroll above sticky footer."
```

---

### Task 2: AWG exits — show IP and port

**Files:**
- Modify: `admin/web/src/routing/badges.tsx` (`exitEndpointRaw`, keep host/port helpers)
- Create: `admin/web/src/routing/exitEndpoint.selfcheck.mjs`
- Modify backend only if self-check + UI still empty when `tunnel_status.endpoint` absent: then hydrate in `admin/app/services/routing_settings.py` from `et.parse_wg_show` / `all_tunnel_statuses` onto each exit row as public `endpoint` (no keys). Prefer UI-only first.

**Interfaces:**
- Consumes: `ExitRow.tunnel?.endpoint`, `ExitRow.tunnel_status?.endpoint`, `listen_port` / `port`
- Produces: `exitEndpointHost` / `exitEndpointPort` non-empty for AWG when wg status has `endpoint`

- [ ] **Step 1: Write failing self-check**

Create `admin/web/src/routing/exitEndpoint.selfcheck.mjs` that duplicates the intended pure logic (or imports after build — prefer inline copy of parse rules mirroring `badges.tsx` to avoid TS import friction):

```js
function exitEndpointRaw(ex) {
  if (ex.tunnel?.endpoint) return String(ex.tunnel.endpoint);
  if (ex.tunnel_status?.endpoint) return String(ex.tunnel_status.endpoint);
  return String(ex.endpoint || "");
}
function exitEndpointHost(ex) {
  const s = exitEndpointRaw(ex).trim();
  if (!s) return "—";
  if (s.startsWith("[")) {
    const m = s.match(/^\[([^\]]+)\]/);
    return m ? m[1] : s;
  }
  const idx = s.lastIndexOf(":");
  return idx > 0 ? s.slice(0, idx) : s;
}
function exitEndpointPort(ex) {
  const explicit = ex.listen_port || ex.port || ex.tunnel?.listen_port;
  if (explicit) return String(explicit);
  const s = exitEndpointRaw(ex).trim();
  if (!s) return "—";
  const idx = s.lastIndexOf(":");
  if (idx <= 0) return "—";
  const port = s.slice(idx + 1);
  return /^\d+$/.test(port) ? port : "—";
}

const awg = {
  protocol: "awg",
  tunnel: {},
  tunnel_status: { endpoint: "94.250.252.11:45123", up: true },
};
console.assert(exitEndpointHost(awg) === "94.250.252.11", exitEndpointHost(awg));
console.assert(exitEndpointPort(awg) === "45123", exitEndpointPort(awg));
console.log("exitEndpoint.selfcheck: ok");
```

- [ ] **Step 2: Run self-check (expect fail before code change if asserting against old logic)**

Run: `node admin/web/src/routing/exitEndpoint.selfcheck.mjs`  
After Step 3 implementation, expected: `exitEndpoint.selfcheck: ok`

- [ ] **Step 3: Update `exitEndpointRaw` in `badges.tsx`**

```ts
export function exitEndpointRaw(ex: ExitRow): string {
  const tunnel = ex.tunnel;
  if (tunnel?.endpoint) return String(tunnel.endpoint);
  const fromStatus = ex.tunnel_status?.endpoint;
  if (fromStatus) return String(fromStatus);
  return String((ex as { endpoint?: string }).endpoint || "");
}
```

Keep `exitEndpointHost` / `exitEndpointPort` as-is (they already call `exitEndpointRaw` and listen_port).

- [ ] **Step 4: Re-run self-check + build**

```bash
node admin/web/src/routing/exitEndpoint.selfcheck.mjs
cd admin/web && npm run build
```

Expected: ok + build success.

If Moscow UI still shows `—` for AWG after deploy (status endpoint empty and no tunnel.endpoint), add Task 2b: in `get_routing_settings`, for each non-vless exit copy `tunnel_status["endpoint"]` onto `row["endpoint"]` for the `exits` list (public field only).

- [ ] **Step 5: Commit**

```bash
git add admin/web/src/routing/badges.tsx admin/web/src/routing/exitEndpoint.selfcheck.mjs
git commit -m "fix: show AWG exit IP:port from tunnel_status endpoint."
```

---

### Task 3: Mobile nav data + i18n

**Files:**
- Create: `admin/web/src/shell/mobileNav.ts`
- Modify: `admin/web/assets/i18n/ru.json`, `admin/web/assets/i18n/en.json`
- Modify: `admin/web/src/shell/navItems.tsx` only if reusing icons (prefer import icons from navItems or duplicate SVG paths in MobileTabBar — keep icons next to items in `mobileNav.ts` as React nodes by importing shared Icon helper)

**Interfaces:**
- Produces:
  - `MOBILE_PRIMARY_TABS: { tab: TabId; labelKey: string }[]`
  - `MOBILE_MORE_TABS: { tab: TabId; labelKey: string }[]`
  - `isMobileMoreTab(tab: TabId): boolean`
  - `PRIMARY_TAB_SET: Set<TabId>`

- [ ] **Step 1: Add i18n key**

`ru.json` / `en.json`:

```json
"nav.more": "Ещё"
```

```json
"nav.more": "More"
```

(exact placement near other `nav.*` keys)

- [ ] **Step 2: Create `mobileNav.ts`**

```ts
/** Primary bottom tabs and More-sheet secondary tabs (≤768). */

import type { TabId } from "./tabs";
import { TAB_TITLE_KEYS } from "./tabs";

export const MOBILE_PRIMARY_TABS: TabId[] = [
  "clients",
  "overview",
  "exits",
  "health",
];

export const MOBILE_MORE_TABS: TabId[] = [
  "routing",
  "traffic",
  "domains",
  "ip-cidr",
  "geo",
  "settings",
];

export const MOBILE_PRIMARY_SET = new Set<TabId>(MOBILE_PRIMARY_TABS);
export const MOBILE_MORE_SET = new Set<TabId>(MOBILE_MORE_TABS);

export function isMobileMoreTab(tab: TabId): boolean {
  return MOBILE_MORE_SET.has(tab);
}

export function mobileTabLabelKey(tab: TabId): string {
  return TAB_TITLE_KEYS[tab];
}
```

- [ ] **Step 3: Commit**

```bash
git add admin/web/src/shell/mobileNav.ts admin/web/assets/i18n/ru.json admin/web/assets/i18n/en.json
git commit -m "Add mobile primary/more tab lists and nav.more i18n."
```

---

### Task 4: `MobileTabBar` + `MoreSheet` components

**Files:**
- Create: `admin/web/src/shell/MobileTabBar.tsx`
- Create: `admin/web/src/shell/MoreSheet.tsx`
- Modify: `admin/web/assets/css/mobile.css`

**Interfaces:**
- Consumes: `MOBILE_PRIMARY_TABS`, `MOBILE_MORE_TABS`, `t`, `TabId`, gate flags from Shell
- Produces:
  - `<MobileTabBar tab moreOpen onTab onMore />`
  - `<MoreSheet open tab onClose onSelect gated? />`

- [ ] **Step 1: Implement `MobileTabBar.tsx`**

Props:

```ts
type Props = {
  tab: TabId;
  moreOpen: boolean;
  moreActive: boolean; // true when current tab is in MORE set
  onTab: (tab: TabId) => void;
  onMore: () => void;
};
```

Render `<nav className="mobile-tabbar" aria-label={t("nav.menu")}>` with 4 tab buttons + More button. Active: `tab === id` or (`moreActive` && more button). Use icons from `NAV_GROUPS` by building a `Map<TabId, ReactNode>` once from `NAV_GROUPS` flat items; More icon = simple `⋯` or grid SVG.

- [ ] **Step 2: Implement `MoreSheet.tsx`**

```ts
type Props = {
  open: boolean;
  tab: TabId;
  onClose: () => void;
  onSelect: (tab: TabId) => void;
  isGated: (tab: TabId) => boolean;
};
```

When `open`: backdrop + sheet listing `MOBILE_MORE_TABS` (label via `t(TAB_TITLE_KEYS[id])`). Gated rows `disabled` + muted. Selecting calls `onSelect` then `onClose`. Esc/backdrop closes.

- [ ] **Step 3: CSS for tab bar + more sheet**

In `mobile.css` inside `@media (max-width: 768px)`:

```css
.mobile-tabbar {
  position: fixed;
  left: 0; right: 0; bottom: 0;
  z-index: 45;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 0;
  padding: 0.35rem 0.25rem max(0.35rem, env(safe-area-inset-bottom));
  background: rgba(2, 6, 23, 0.94);
  border-top: 1px solid rgba(148, 163, 184, 0.18);
  backdrop-filter: blur(12px);
}
.mobile-tabbar-btn { /* column, min-height 2.75rem, font ~0.65rem */ }
.mobile-tabbar-btn.is-active { color: #7dd3fc; }
.mobile-more-sheet { /* fixed bottom above tabbar, z-index 50 */ }
.mobile-more-backdrop { z-index: 49; }
.content {
  padding-bottom: max(5.5rem, calc(env(safe-area-inset-bottom) + 4.5rem));
}
/* Hide drawer chrome when using tab bar */
.nav-toggle { display: none !important; }
.sidebar,
.sidebar-backdrop { display: none !important; }
```

Outside media query: `.mobile-tabbar, .mobile-more-sheet, .mobile-more-backdrop { display: none; }` and inside media show them.

- [ ] **Step 4: Build**

`cd admin/web && npm run build` — expect success.

- [ ] **Step 5: Commit**

```bash
git add admin/web/src/shell/MobileTabBar.tsx admin/web/src/shell/MoreSheet.tsx admin/web/assets/css/mobile.css
git commit -m "Add mobile bottom tab bar and More sheet components."
```

---

### Task 5: Wire Shell to mobile chrome

**Files:**
- Modify: `admin/web/src/shell/Shell.tsx`

**Interfaces:**
- Consumes: `MobileTabBar`, `MoreSheet`, `MOBILE_PRIMARY_SET`, `isMobileMoreTab`
- Produces: phone layout without drawer; desktop unchanged

- [ ] **Step 1: Phone media hook state**

```ts
const [isPhone, setIsPhone] = useState(
  () => window.matchMedia("(max-width: 768px)").matches,
);
const [moreOpen, setMoreOpen] = useState(false);

useEffect(() => {
  const mq = window.matchMedia("(max-width: 768px)");
  const apply = () => setIsPhone(mq.matches);
  apply();
  mq.addEventListener("change", apply);
  return () => mq.removeEventListener("change", apply);
}, []);
```

When `!isPhone`, force `setMoreOpen(false)`.

- [ ] **Step 2: Render branch**

- If `isPhone`: do not render sidebar / backdrop / nav-toggle (or leave in DOM but CSS-hidden — prefer not rendering toggle to avoid focus). Render `MobileTabBar` + `MoreSheet`.
- `onTab` → existing `goTab` / `persistTab` path; close more.
- More button → `setMoreOpen(true)`.
- Keep account menu in topbar.

Reuse existing gate logic (`EXIT_GATED_TABS`, `CLIENT_GATED_TABS`) inside `isGated` for MoreSheet and when selecting primary tabs.

- [ ] **Step 3: Escape handling**

Extend existing Escape effect: if `moreOpen`, close more first.

- [ ] **Step 4: Build + manual**

`npm run build`. Narrow viewport: 5 tabs; Ещё opens sheet; Domains gated without exits; desktop width restores sidebar.

- [ ] **Step 5: Commit**

```bash
git add admin/web/src/shell/Shell.tsx
git commit -m "Wire phone shell to bottom tabs and More sheet."
```

---

### Task 6: Modal z-index vs More sheet + exits table mobile polish

**Files:**
- Modify: `admin/web/assets/css/mobile.css`
- Modify: `admin/web/src/tabs/exits/ExitsPanel.tsx` — add `data-label` on `<td>` if missing for card layout (mirror clients table pattern) only if exits table is not already cardified

**Interfaces:** none new

- [ ] **Step 1: Stacking**

Ensure `.modal { z-index: 100 }` above `.mobile-more-sheet` (50) and tabbar (45). When a modal opens, More sheet should not sit on top — closing more on modal open is optional YAGNI; z-index enough.

- [ ] **Step 2: Exits phone readability**

If exits table still wide-only: either add card CSS like `.dashboard-exits-table` or ensure `table-scroll` horizontal scroll works with tab bar padding. Prefer reuse of existing exits table-scroll rules; add `data-label={t("common.ip")}` etc. on ExitsPanel cells if converting to cards (optional — only if horizontal scroll is painful).

Minimum: confirm IP/Port columns visible after Task 2 on phone via horizontal scroll inside `.table-scroll`.

- [ ] **Step 3: Commit if CSS/JSX changed**

```bash
git add admin/web/assets/css/mobile.css admin/web/src/tabs/exits/ExitsPanel.tsx
git commit -m "Polish mobile exits table and modal stacking over tab bar."
```

---

### Task 7: Verification + deploy notes

**Files:** none required (optional push / Moscow rebuild — only if user asks)

- [ ] **Step 1: Full frontend check**

```bash
cd admin/web && npm run build
node admin/web/src/routing/exitEndpoint.selfcheck.mjs
```

Expected: both OK.

- [ ] **Step 2: Checklist against spec**

- [ ] ≤768 bottom tabs A; More sheet secondary
- [ ] ≥769 sidebar intact
- [ ] Client modal scroll + sticky footer
- [ ] AWG IP:port in Exit servers
- [ ] Safari/Chrome safe-area on tab bar
- [ ] No secrets in exit endpoint fields

- [ ] **Step 3: Stop — ask user before push/deploy**

Do not push or rebuild Moscow unless explicitly requested.

---

## Spec coverage (self-review)

| Spec item | Task |
|-----------|------|
| Bottom tabs variant A | 3–5 |
| More sheet secondary | 4–5 |
| Desktop sidebar unchanged | 5 |
| Client/QR sheet UX | 1 (+ existing mobile sheet) |
| AWG IP/Port bug | 2 |
| Client modal bottom clip | 1 |
| Out of scope hubs B / PWA | not planned |
| iPhone + Android | CSS safe-area + 16px inputs already; tab bar Task 4 |

## Placeholder scan

No TBD steps; backend Task 2b only if UI fallback insufficient (explicit gate).
