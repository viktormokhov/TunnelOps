# Mobile admin (phone-first) — design

Дата: 2026-12-05  
Статус: approved for planning  
Скоуп уровня: **B** (удобная ежедневная работа с телефона) + навигация уровня **3 / вариант A**

## Цели

- Админка удобна одной рукой в **iPhone Safari** и **Android Chrome** (портрет).
- Desktop (≥769) без регрессий: сайдбар как сейчас.
- Порядок экранов по умолчанию: клиенты → сервер → exits → обзор/трафик → настройки.

## Навигация (≤768)

Bottom tab bar (safe-area):

| Tab | `TabId` |
|-----|---------|
| Клиенты | `clients` |
| Обзор | `overview` |
| Exits | `exits` |
| Сервер | `health` |
| Ещё | открывает sheet, не отдельный tab |

**Ещё** — bottom sheet со вторичными разделами: логи (`routing`), трафик (`traffic`), домены (`domains`), IP/CIDR (`ip-cidr`), geo (`geo`), настройки (`settings`). Тап → закрыть sheet → открыть панель.

Убрать phone drawer/hamburger как основной способ навигации. Topbar: бренд + текущий раздел + account menu.

## Архитектура UI

- Один React SPA; ветка в `Shell.tsx` по `matchMedia('(max-width: 768px)')` (и resize).
- Новые модули: `shell/MobileTabBar.tsx`, `shell/MoreSheet.tsx` (+ стили в `mobile.css` / рядом).
- Панели и `TabId` не дублировать: те же компоненты, другой chrome.
- Модалки: bottom sheet на phone (уже частично в `mobile.css`); единый контракт скролла (см. баги).

## Экраны / контент

- Clients: card-list (`data-label`) + sheet карточки клиента / QR-config с sticky footer.
- Exits / overview / health: читаемые карточки или горизонтальный scroll только внутри `table-scroll`.
- Тулбары: колонка, touch targets ≥44px, `font-size: 16px` на inputs.
- Routing/traffic/geo: без полного редизайна — только чтобы не ломать page-level horizontal scroll.

## Баги в том же скоупе

### AWG exits: пустые IP и Port

В таблице Exit servers у строк AWG IP/Port = `—`, у VLESS заполнены.  
UI: `exitEndpointHost` / `exitEndpointPort` (`routing/badges.tsx`) читают `tunnel.endpoint` / `listen_port`.  
Для AWG API/снимок не отдаёт эти поля (или они в другом месте).  

**Фикс:** один публичный источник host:port для AWG (endpoint туннеля или публичный listen exit) — в payload routing/exits и/или в хелперах отображения, без секретов в JSON.

### Client detail modal обрезается снизу

Policy-плитки и нижние секции уходят под sticky footer / `max-height`; скролл body не дотягивает контент.  

**Фикс:** согласовать desktop (`align-items: flex-start` + overlay scroll) и mobile sheet: один скролл-контейнер (`modal-body`), footer всегда видим, padding-bottom с safe-area (и учёт tab bar на phone).

## Вне скоупа

- Bottom tabs на desktop.
- Отдельные mobile API / PWA / offline.
- Полный редизайн routing/traffic tables.
- Сжатые хабы «Статус/Сеть» (вариант B навигации).

## Проверка

- Phone Safari + Chrome: tab bar, More sheet, клиент sheet без клипа, QR/config usable.
- Exits: AWG показывает IP и port.
- Desktop ≥769: сайдбар и модалки без регрессий.
- Resize через 768: chrome переключается без поломки state вкладки.

## Файлы (ожидаемо)

- `admin/web/src/shell/Shell.tsx`, `MobileTabBar.tsx`, `MoreSheet.tsx`, при необходимости `navItems.tsx`
- `admin/web/assets/css/mobile.css`, точечно `clients.css` / `polish.css`
- `admin/web/src/routing/badges.tsx` (+ при необходимости backend exits/routing payload)
- `admin/web/src/ui/Modal.tsx`, `ClientDetailModal.tsx` (разметка footer/body при нужде)
