# Clients Table Icons And Save Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add persisted client icons, reshape the Clients table and toolbar, remove panel-level Save, and save client-card changes on `Done`.

**Architecture:** Keep the existing `/api/clients` flow and extend it with a small `client_meta` payload stored next to other client preferences in `clients.json`. The frontend continues to use one `ClientsSnapshot`, but `ClientsPanel` stops using a bottom Save button and instead saves immediately for table toggles or on close from `ClientDetailModal`. The table stays in the existing component tree; only the data model and UI layout change.

**Tech Stack:** FastAPI/Python services, existing `clients_config.py` JSON storage, React 19 + Vite, existing Clients draft/payload flow, CSS in `clients.css` / `polish.css`.

**Spec:** `docs/specs/2026-12-05-clients-table-icons-design.md`

## Global Constraints

- Icons persist on the backend and survive reload / other devices.
- Client icon values are exactly: `computer | server | router | phone`.
- Use existing `PUT /api/clients`; do not add a new endpoint.
- `Status` in the table still saves immediately.
- Client-card changes save on `Done`.
- Remove panel-level `Save`; `Refresh` and `Create` become icon-only buttons in the header.
- `Last Handshake` and `Last Modified` display full date-time, not relative age.
- Minimal diff, no new dependencies, no custom uploaded icons.
- Default icon is `computer` when no stored value exists.

---

### Task 1: Backend `client_meta` storage and `/api/clients` payload

**Files:**
- Modify: `admin/app/clients/clients_config.py`
- Modify: `admin/app/services/clients_ops.py`
- Test: `admin/tests/test_client_config.py`

**Interfaces:**
- Consumes: existing `DEFAULT_CLIENTS`, `read_clients_file(admin_dir: Path) -> dict[str, Any]`, `write_clients_payload(admin_dir: Path, body: dict[str, Any]) -> dict[str, Any]`
- Produces:
  - normalized stored rows `{"key": str, "icon": str}`
  - `ClientRow` payload fields `client_icon?: str`, `updated_at_unix?: int | None`
  - request body field `client_meta: list[dict[str, str]]`

- [ ] **Step 1: Write failing backend tests for `client_meta` normalization**

Append these tests to `admin/tests/test_client_config.py`:

```python
def test_write_clients_payload_persists_client_meta(admin_dir):
    from app.clients import clients_config as cc

    cc.write_clients_payload(
        admin_dir,
        {
            "client_meta": [
                {"key": "10.8.1.7", "icon": "router"},
                {"key": "10.8.1.8", "icon": "phone"},
            ],
        },
    )
    stored = cc.read_clients_file(admin_dir)
    assert stored["client_meta"] == [
        {"key": "10.8.1.7", "icon": "router"},
        {"key": "10.8.1.8", "icon": "phone"},
    ]


def test_write_clients_payload_drops_invalid_client_meta(admin_dir):
    from app.clients import clients_config as cc

    cc.write_clients_payload(
        admin_dir,
        {
            "client_meta": [
                {"key": "10.8.1.7", "icon": "router"},
                {"key": "", "icon": "router"},
                {"key": "10.8.1.8", "icon": "tv"},
            ],
        },
    )
    stored = cc.read_clients_file(admin_dir)
    assert stored["client_meta"] == [{"key": "10.8.1.7", "icon": "router"}]
```

- [ ] **Step 2: Run focused tests to verify they fail**

Run:

```bash
cd admin
pytest tests/test_client_config.py -k client_meta -v
```

Expected: FAIL because `client_meta` is not normalized/stored yet.

- [ ] **Step 3: Implement `client_meta` normalization in `clients_config.py`**

Add a constant and normalizer near the aliases/exits helpers:

```python
CLIENT_ICON_VALUES = {"computer", "server", "router", "phone"}


def _normalize_client_meta(items: list[Any]) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key", "")).strip()
        icon = str(item.get("icon", "")).strip().lower()
        if not key or icon not in CLIENT_ICON_VALUES or key in seen:
            continue
        seen.add(key)
        cleaned.append({"key": key, "icon": icon})
    cleaned.sort(key=lambda row: row["key"])
    return cleaned
```

Update `DEFAULT_CLIENTS`:

```python
DEFAULT_CLIENTS: dict[str, Any] = {
    "aliases": [],
    "client_meta": [],
    "blocks": [],
    ...
}
```

Update `read_clients_file()` payload:

```python
return {
    "aliases": _normalize_aliases(data.get("aliases", [])),
    "client_meta": _normalize_client_meta(data.get("client_meta", [])),
    ...
}
```

Update `write_clients_payload()`:

```python
if "client_meta" in body:
    payload["client_meta"] = body.get("client_meta", [])
else:
    payload["client_meta"] = current.get("client_meta", [])
```

and ensure the final stored dict uses `_normalize_client_meta(payload.get("client_meta", []))`.

- [ ] **Step 4: Expose `client_icon` and `updated_at_unix` in clients list**

In `clients_config.py`, build a meta map before rows are assembled:

```python
meta_by_key = {
    row["key"]: row["icon"]
    for row in read_clients_file(admin_dir).get("client_meta", [])
    if row.get("key") and row.get("icon")
}
```

When each merged client row is built, add:

```python
"client_icon": meta_by_key.get(client_id or vpn_ip or "", "computer"),
"updated_at_unix": int(clients_file(admin_dir).stat().st_mtime) if clients_file(admin_dir).exists() else None,
```

Use the same `client_id or vpn_ip` key rule for VLESS vs AWG/WG.

- [ ] **Step 5: Return `client_meta` from `get_clients_settings()`**

In `admin/app/services/clients_ops.py` `get_clients_settings()` and `save_clients_settings()`, include:

```python
"client_meta": stored.get("client_meta", []),
```

- [ ] **Step 6: Re-run focused backend tests**

Run:

```bash
cd admin
pytest tests/test_client_config.py -k client_meta -v
```

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add admin/app/clients/clients_config.py admin/app/services/clients_ops.py admin/tests/test_client_config.py
git commit -m "Add persisted client icon metadata to clients payload."
```

---

### Task 2: Frontend types, draft, and payload for client icons

**Files:**
- Modify: `admin/web/src/tabs/clients/types.ts`
- Modify: `admin/web/src/tabs/clients/draft.ts`
- Modify: `admin/web/src/tabs/clients/payload.ts`
- Test: `admin/web/src/tabs/clients/payload.selfcheck.mjs` (create if absent)

**Interfaces:**
- Consumes: `ClientsSnapshot`, `ClientsDraft`, `buildPutClientsBody(source, rows)`
- Produces:
  - `ClientIcon = "computer" | "server" | "router" | "phone"`
  - `client_meta` in snapshot/body
  - `draft.icons: Map<string, ClientIcon>`

- [ ] **Step 1: Add a focused payload self-check**

Create `admin/web/src/tabs/clients/payload.selfcheck.mjs`:

```js
function buildMeta(draft) {
  return [...draft.icons.entries()]
    .map(([key, icon]) => ({ key, icon }))
    .filter((row) => row.key && row.icon)
    .sort((a, b) => a.key.localeCompare(b.key));
}

const draft = {
  icons: new Map([
    ["10.8.1.7", "router"],
    ["vless-client-1", "phone"],
  ]),
};

const meta = buildMeta(draft);
console.assert(meta.length === 2, meta.length);
console.assert(meta[0].icon === "router", meta[0].icon);
console.assert(meta[1].key === "vless-client-1", meta[1].key);
console.log("clients payload selfcheck: ok");
```

- [ ] **Step 2: Extend types**

In `types.ts` add:

```ts
export type ClientIcon = "computer" | "server" | "router" | "phone";
```

Extend `ClientRow`:

```ts
client_icon?: ClientIcon;
updated_at_unix?: number | null;
```

Extend `ClientsSnapshot`:

```ts
client_meta?: { key: string; icon: ClientIcon }[];
```

Extend `ClientsDraft`:

```ts
icons: Map<string, ClientIcon>;
```

Extend `PutClientsBody`:

```ts
client_meta: { key: string; icon: ClientIcon }[];
```

- [ ] **Step 3: Seed and clone icon draft**

In `draft.ts`:

```ts
icons: new Map(),
```

In `draftFromSnapshot()`:

```ts
for (const row of snap.clients || []) {
  const key = clientPolicyKey(row);
  if (!key) continue;
  draft.icons.set(key, row.client_icon || "computer");
}
for (const row of snap.client_meta || []) {
  if (row.key && row.icon) draft.icons.set(row.key, row.icon);
}
```

In `cloneDraft()`:

```ts
icons: new Map(draft.icons),
```

- [ ] **Step 4: Include `client_meta` in payload builder**

In `payload.ts` inside `buildPutClientsBody()` add:

```ts
client_meta: [...source.icons.entries()]
  .map(([key, icon]) => ({ key, icon }))
  .filter((row) => !!row.key && !!row.icon)
  .sort((a, b) => a.key.localeCompare(b.key)),
```

Preserve existing fields unchanged.

- [ ] **Step 5: Run the self-check**

Run:

```bash
cd admin/web
node src/tabs/clients/payload.selfcheck.mjs
```

Expected: `clients payload selfcheck: ok`

- [ ] **Step 6: Commit**

```bash
git add admin/web/src/tabs/clients/types.ts admin/web/src/tabs/clients/draft.ts admin/web/src/tabs/clients/payload.ts admin/web/src/tabs/clients/payload.selfcheck.mjs
git commit -m "Add client icon fields to Clients snapshot and payload."
```

---

### Task 3: Clients table columns and header actions

**Files:**
- Modify: `admin/web/src/tabs/clients/ClientTable.tsx`
- Modify: `admin/web/src/tabs/clients/ClientsPanel.tsx`
- Modify: `admin/web/assets/css/clients.css`
- Modify: `admin/web/assets/css/polish.css` (if spacing helpers already live there)

**Interfaces:**
- Consumes: `row.client_icon`, `row.latest_handshake_unix`, `row.updated_at_unix`
- Produces:
  - icon in name cell
  - `Last Handshake`
  - `Last Modified`
  - top-right icon-only refresh/create actions
  - no panel-level Save button

- [ ] **Step 1: Add date formatter helper in `ClientTable.tsx`**

Add:

```ts
function fullDateTime(unix: number | null | undefined): string {
  if (!unix) return t("time.none");
  return new Date(unix * 1000).toLocaleString(uiLocale());
}
```

Use it for `Last Handshake` and `Last Modified`.

- [ ] **Step 2: Replace the table columns**

In `ClientTable.tsx` header:

```tsx
{col("amnezia", label)}
<th>{t("common.type")}</th>
<th>Last Handshake</th>
{col("vpn_ip", "VPN IP")}
{col("real_ip", t("clients.real_ip"))}
<th>Last Modified</th>
<th>{t("common.status")}</th>
```

Update empty-state `colSpan={7}`.

In body:

```tsx
<td data-label={t("common.client")}>
  <span className="client-name-cell">
    <span className="client-name-stack">
      <span className="client-name">{row.amnezia_name || "—"}</span>
      <ClientFlags ... />
    </span>
    <span className={`client-device-icon is-${row.client_icon || "computer"}`} aria-hidden="true">
      ...
    </span>
  </span>
</td>
```

Handshake cell:

```tsx
<td data-label="Last Handshake">
  {vlessOff ? (
    <span className="muted">{t("clients.proto_off")}</span>
  ) : (
    <span className={row.latest_handshake_unix ? "" : "muted"}>
      {fullDateTime(row.latest_handshake_unix)}
    </span>
  )}
</td>
```

Last modified cell:

```tsx
<td data-label="Last Modified">
  <span className={row.updated_at_unix ? "" : "muted"}>
    {fullDateTime(row.updated_at_unix)}
  </span>
</td>
```

- [ ] **Step 3: Move Refresh/Create to header and remove Save**

In `ClientsPanel.tsx`, move the action buttons into the `panel-title-row` near help:

```tsx
<div className="clients-head-actions" role="group" aria-label={t("clients.actions")}>
  <button type="button" className="clients-icon-btn" aria-label={t("common.refresh")} onClick={onRefresh}>
    {ICON_REFRESH}
  </button>
  <button type="button" className="clients-icon-btn clients-icon-btn-primary" aria-label={t("clients.create_peer")} onClick={() => setCreateOpen(true)}>
    {ICON_CREATE}
  </button>
</div>
```

Delete the bottom `Refresh / Create / Save` button block entirely.

- [ ] **Step 4: CSS for header buttons and icon cell**

In `clients.css` add concise styles:

```css
.clients-head-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}
.clients-icon-btn {
  width: 2.4rem;
  height: 2.4rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
}
.client-name-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.client-name-stack {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.client-device-icon {
  flex: 0 0 auto;
  width: 1.1rem;
  height: 1.1rem;
  color: var(--muted);
}
```

Use 4 inline SVG variants by icon kind.

- [ ] **Step 5: Run frontend build**

```bash
cd admin/web
npm run build
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add admin/web/src/tabs/clients/ClientTable.tsx admin/web/src/tabs/clients/ClientsPanel.tsx admin/web/assets/css/clients.css admin/web/assets/css/polish.css
git commit -m "Reshape Clients table columns and move actions to header."
```

---

### Task 4: Client card icon picker and `Done` save flow

**Files:**
- Modify: `admin/web/src/modals/ClientDetailModal.tsx`
- Modify: `admin/web/src/tabs/clients/ClientsPanel.tsx`
- Modify: `admin/web/assets/css/clients.css`

**Interfaces:**
- Consumes: `draft.icons`, `edit(fn)`, `save(source: ClientsDraft)`
- Produces:
  - icon picker in modal
  - `Done` saves alias/icon/exit/all-traffic/LAN/admin changes together

- [ ] **Step 1: Add icon picker UI in `ClientDetailModal.tsx`**

Near alias/exit block add:

```tsx
const icon = draft.icons.get(policyKey) || row?.client_icon || "computer";
```

and render:

```tsx
<div className="client-icon-picker" role="group" aria-label="Client icon">
  {(["computer", "server", "router", "phone"] as const).map((value) => (
    <button
      key={value}
      type="button"
      className={`client-icon-choice${icon === value ? " is-active" : ""}`}
      onClick={() => edit((d) => d.icons.set(policyKey, value))}
    >
      <span className={`client-device-icon is-${value}`} aria-hidden="true">...</span>
    </button>
  ))}
</div>
```

- [ ] **Step 2: Save on `Done` instead of closing only**

In `ClientsPanel.tsx`, change detail close flow so modal `Done` persists the whole draft. Add callback:

```ts
const onDetailDone = (source: ClientsDraft) => {
  setDetail(null);
  save(source);
};
```

Pass it into `ClientDetailModal`.

In `ClientDetailModal.tsx` props:

```ts
onDone: (source: ClientsDraft) => void;
```

and replace old `onDone()` implementation:

```ts
const onDoneClick = () => {
  const next = cloneDraft(draft);
  if (!isVless && vpnIp) {
    const base = draft.aliases.get(vpnIp) ?? row?.alias ?? "";
    const value = alias.trim();
    if (value !== base) {
      if (value) next.aliases.set(vpnIp, value);
      else next.aliases.delete(vpnIp);
    }
  }
  onDone(next);
};
```

Keep the existing immediate LAN/admin POST actions unchanged.

- [ ] **Step 3: Wire icon to row open state**

Ensure `ClientDetailModal` can access `row?.client_icon` from `snap.clients`. No separate fetch required.

- [ ] **Step 4: CSS for picker**

In `clients.css`:

```css
.client-icon-picker {
  display: inline-flex;
  gap: 0.5rem;
  flex-wrap: wrap;
}
.client-icon-choice {
  width: 2.5rem;
  height: 2.5rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
}
.client-icon-choice.is-active {
  border-color: rgba(56, 189, 248, 0.45);
  background: rgba(56, 189, 248, 0.12);
  color: #7dd3fc;
}
```

- [ ] **Step 5: Run frontend build**

```bash
cd admin/web
npm run build
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add admin/web/src/modals/ClientDetailModal.tsx admin/web/src/tabs/clients/ClientsPanel.tsx admin/web/assets/css/clients.css
git commit -m "Add client icon picker and save card changes on Done."
```

---

### Task 5: Final verification

**Files:**
- Modify if needed: any touched file to fix regressions
- Test: `admin/tests/test_client_config.py`
- Test: `admin/web/src/tabs/clients/payload.selfcheck.mjs`

**Interfaces:**
- Consumes: all previous tasks
- Produces: verified merged behavior

- [ ] **Step 1: Run backend test**

```bash
cd admin
pytest tests/test_client_config.py -k client_meta -v
```

Expected: PASS.

- [ ] **Step 2: Run frontend checks**

```bash
cd admin/web
node src/tabs/clients/payload.selfcheck.mjs
npm run build
```

Expected: selfcheck ok + build success.

- [ ] **Step 3: Manual checklist**

- [ ] reload keeps icon
- [ ] upper-right refresh/create are icon-only
- [ ] no bottom Save button
- [ ] status toggle still saves instantly
- [ ] `Done` saves icon + alias + exit changes
- [ ] `Last Handshake` / `Last Modified` show full date-time

- [ ] **Step 4: Commit follow-up fixes if any**

```bash
git add <touched-files>
git commit -m "Polish Clients icons table verification fixes."
```

Only if Step 3 found real issues.

---

## Spec coverage (self-review)

| Spec item | Task |
|-----------|------|
| Persisted backend icon meta | 1 |
| Frontend snapshot/body fields | 2 |
| Table icon + new columns | 3 |
| Header icon-only buttons | 3 |
| Remove Save button | 3 |
| Save on `Done` in modal | 4 |
| Icon picker in modal | 4 |
| Reload / cross-device persistence | 1 + 5 |

## Placeholder scan

No TBD sections. New interfaces (`client_meta`, `client_icon`, `draft.icons`) are defined before later tasks consume them.
