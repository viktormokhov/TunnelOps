# Переход админки TunnelOps на React

Дата: 2026-12-04. Это план, код по нему ещё не писался.

Админка остаётся одним приложением на FastAPI (`admin/`, порт 8088, сессия, `Depends(require_auth)`). Меняется только UI: Jinja-страница `admin/app/templates/index.html` и классические скрипты в `admin/app/static/*.js`. Python-домен (`clients/`, `exits/`, `routing/`, `protocols/`, `traffic/`, `services/`), хостовые скрипты и формат JSON на диске не переписываются.

Логин остаётся серверным: `GET/POST /login`, `GET /logout`, шаблон `login.html`. React его не рисует.

## Что есть сейчас

Один документ, десять панелей, общая куча `let` в `core.js`. Скрипты классические, без модулей. Порядок тегов в `index.html` — часть поведения.

| Слой | Объём |
|---|---|
| `templates/index.html` | 1339 строк, 10 панелей, 18 модалок |
| `templates/login.html` | 51 строка |
| `static/*.js` | 26 файлов, около 7000 строк |
| `static/css/*.css` | 9 файлов, около 6400 строк |
| Запросы | `fetch` через `api()` в `data_ui.js`; 401 уводит на `/login` |
| Строки | `static/i18n/ru.json`, `en.json`; в страницу их вшивает Jinja как `window.__I18N` |
| Язык API | cookie `lang`, читает `LangMiddleware` |
| Картинки-ориентир | `docs/screenshots/` |

Панели и кто их кормит при первом заходе (`ensureTabData` в `app.js`):

| Вкладка | id | Первая загрузка |
|---|---|---|
| Обзор | `overview` | `GET /api/dashboard` |
| Журнал | `routing` | `GET /api/routing`, фасеты |
| Трафик | `traffic` | `GET /api/traffic` |
| Клиенты | `clients` | `GET /api/clients` |
| Выходы | `exits` | `GET /api/routing/settings` (вместе с ip-cidr и domains) |
| IP/CIDR | `ip-cidr` | то же |
| Домены | `domains` | то же, можно `light` |
| Geo | `geo` | `GET /api/lists/geo` |
| Сервер | `health` | health из dashboard-слоя (`loadSystemHealth`) |
| Настройки | `settings` | вкладка сама ничего не ждёт; протоколы грузит `protocols_ui.js` на `DOMContentLoaded` |

Повторный заход обновляет только обзор, журнал и сервер. Журнал сам тикает раз в 5 с, если включён автообновление. Обзор — раз в 30 с. Полоски интерфейсов на обзоре — раз в 2.5 с, пока вкладка видима.

Навигация помнит вкладку в `localStorage["tunnel-ops-tab"]`. Свёрнутый сайдбар — `tunnel-ops-sidebar-collapsed`. Язык — `localStorage["lang"]` и cookie `lang`.

Ворота:

- `domains`, `ip-cidr`, `geo` закрыты, пока `routingSettings.exits` пуст. Тост `clients.need_exit`, увод на `exits`.
- `clients` закрыта, пока ни один протокол не `enabled`. Тост `clients.enable_proto_settings`, увод на `settings`.
- Протоколы сейчас читаются при старте страницы (`initProtocolsUi`). Список выходов для ворот появляется после загрузки routing settings, не на обзоре.

С `index()` в шаблон ещё приходят четыре вещи, которых нет одним JSON: `enable_lan_access`, `adguard_ui_url`, `dns_primary`, `dns_secondary`.

## Решения

1. React 19 и TypeScript, сборка Vite. Каталог `admin/web/`. Рядом с Python, не вместо него.
2. Библиотеку компонентов не берём. Класснеймы и девять CSS остаются источником внешнего вида. JSX повторяет разметку `index.html` и строки, которые сейчас собираются через `innerHTML`.
3. TanStack Query, роутер и CSS-in-JS не берём. Вкладок десять, у них уже есть id. Данные грузит тонкий `api()` и несколько хуков. Цель миграции — тот же UI и то же поведение, что у legacy; Query откладываем до после выключения `/`, иначе кэш и дефолты (focus refetch и т.п.) легко разъедут `/ui` со старой страницей. Черновик клиентов и модалки и так не в серверном кэше.
4. Старый UI живёт на `/`, пока чеклист последней фазы не закрыт. Новый открывается на `/ui`. Переключение `/` — флаг `ADMIN_UI=react` (по умолчанию `legacy`).
5. Один бэкендный добавок: `GET /api/boot` (под `require_auth`). Поля: `enable_lan_access`, `adguard_ui_url`, `dns_primary`, `dns_secondary`. Словарь i18n туда не класть, он уже лежит в `/static/i18n/{ru,en}.json`.
6. Оболочка при старте один раз тянет протоколы и routing settings (light, если хватает для `exits`). Ворота навигации верны с первого кадра. Сейчас ворота выходов пустые, пока пользователь сам не откроет выходы или домены. Это единственное сознательное отличие от старого старта.
7. Черновик клиентов сохраняется одной кнопкой, как сейчас: `PUT /api/clients` с `aliases`, `blocks`, `site_blocks`, `client_exits`, `client_routes`, `rate_limits`, `vless_policies`. Немедленные POST не смешивать с черновиком: enabled, LAN, admin-access.
8. Гонку `app_iface_live.js` (обёртка `switchTab` после старта `init`) не переносим. Опрос полосок — эффект активной вкладки `overview` и `document.visibilityState`.

## Куда класть код

```
admin/web/
  index.html              # vite, CSS абсолютными /static/css/...
  package.json
  vite.config.ts          # base: /static/ui/ , dev-прокси на :8088
  src/
    main.tsx
    api.ts                # порт api() из data_ui.js
    i18n.ts               # порт t / pluralForm из i18n.js
    boot.ts
    shell/                # topbar, sidebar, ошибка, аккаунт, язык
    tabs/                 # по одной папке на вкладку
    modals/
    clients/              # таблица, черновик, сбор payload
    format.ts             # байты, битрейт, даты, routeLabel
```

Сборка пишет в `admin/app/static/ui/`. Этот каталог в gitignore, в образ попадает из стадии Node. Исходники CSS не копировать в `web/`.

`AGENTS.md` (строка про UI в таблице стека) обновляется в фазе выключения, не раньше.

## Как это отдаётся

Dev:

- `poetry run uvicorn app.main:app --reload --port 8088` как сейчас.
- `npm run dev` в `admin/web` на `127.0.0.1:5173`.
- Прокси Vite: `/api`, `/login`, `/logout`, `/static/css`, `/static/i18n`, `/static/favicon.svg` → `127.0.0.1:8088` (не `/static/ui` — base Vite).
- Cookie сессии Starlette не привязана к порту. На `localhost` она уходит и на 5173, и на 8088. Прокси должен прокидывать `Cookie` и `Set-Cookie` как есть.

Prod, флаг `legacy` (по умолчанию):

- `GET /` — прежний Jinja `index.html`.
- `GET /ui` — `FileResponse` на `static/ui/index.html`, та же проверка сессии, что у `/`. Нет сборки — 404, старая админка работает.
- Ассеты `/static/ui/...` отдаёт уже смонтированный `NoCacheStaticFiles`. Отдельный cache-bust не нужен: хеш в имени файла, а `no-cache` на `/static` и так стоит.

Prod, флаг `react`:

- `GET /` и `GET /ui` отдают собранный `index.html`.
- `login.html` не трогаем.

Docker (`admin/Dockerfile`): стадия `node:22` делает `npm ci && npm run build`, runtime-образ по-прежнему `python:3.15-slim` и только копирует `dist` в `app/static/ui`. Node в рантайме нет. `requirements.txt` не меняется.

## Контракт `api()`

Повторить `data_ui.js` без изменения семантики:

- `Content-Type: application/json` на всех вызовах, включая GET. Так делает текущий клиент.
- 401 → `location.href = "/login"`, функция возвращает `null`. Вызывающий обязан пережить `null` и не рисовать «ошибку сохранения».
- Не-OK: `detail` строкой, массив `{msg}`, либо `message`, иначе сырой текст.
- Скачивание бэкапа — отдельный `fetch("/api/settings/backup")`, не `r.json()`. Восстановление — `POST /api/settings/restore` телом файла, как в `app_settings.js`.
- После успешного restore обновить статистику, и если открыты клиенты — список клиентов, если открыты выходы / ip-cidr / домены — routing settings.

Эндпоинты, которые UI уже вызывает. Новых, кроме `GET /api/boot`, план не добавляет.

| Зона | Методы |
|---|---|
| Старт | `GET /api/boot`, `GET /api/stats`, `GET /api/dashboard`, `GET /api/route-test` |
| Журнал | `GET /api/routing`, `GET /api/routing/facets` |
| Трафик | `GET /api/traffic`, `GET /api/traffic/live` |
| Клиенты | `GET/PUT /api/clients`, `POST .../enabled`, `.../lan-access`, `.../admin-access`, `.../clear-stats`, `GET /api/clients/site-stats`, `GET /api/clients/dest-history` |
| Конфиг пира | `POST /api/amnezia/clients`, `.../config`, `.../reissue`, `.../delete` (и зеркальные `GET/POST/DELETE` по `client_id`) |
| Маршруты клиента | `GET /api/route-presets`, `POST /api/clients/{vpn_ip}/route-suggest` |
| Выходы | `GET /api/exits`, `POST /api/exits/provision`, `GET /api/exits/jobs/{id}`, `POST /api/exits/{id}/delete`, `POST /api/exits/{id}/path-check`, `POST /api/exits/path-check`, `POST /api/routing/tunnels/generate-key` |
| Политика маршрутов | `GET/PUT /api/routing/settings` |
| Geo | `GET/PUT /api/lists/geo`, `POST /api/geo/add`, `POST /api/geo/probe` |
| Настройки | `POST /api/settings/password`, `GET/PUT /api/settings/access-policy`, `GET/PUT /api/settings/protocols`, `GET /api/settings/protocols/jobs/{id}`, `GET/PUT /api/settings/llm`, `POST /api/settings/llm/test`, `POST /api/settings/apply`, `GET /api/settings/backup`, `POST /api/settings/restore` |

`fail_closed` не поле access-policy. Форма доступа при смене галки шлёт отдельный `PUT /api/routing/settings` целым телом (`default_exit`, `exit_colors`, `domain_routes`, `ip_cidr_routes`, `custom_exits`, `fail_closed`). Пропуск полей затрёт маршруты.

## Состояние

Три слоя. Модалки и фильтры не живут в тех же объектах, что ответ сервера.

Серверные снимки, каждый со своим статусом загрузки:

- `dashboard`, `traffic`, `routingPage` (журнал + фасеты), `routingSettings`, `clients` (`GET /api/clients`), `protocols`, `geo`, `accessPolicy`, `llm`, `boot`.

Черновик клиентов. Ключ AWG — `vpn_ip`. Ключ VLESS — `client_id`, это `isVlessPolicyKey`. Смешивать ключи в одном payload нельзя: сборщики AWG выкидывают vless-ключи, `vless_policies` собирается отдельно.

- alias, enabled, exit, all_traffic, routes, blocks, site_blocks, rate limit.
- Запись в черновик не вызывает API, кроме трёх немедленных POST: enabled, lan-access, admin-access.
- `Save` собирает тело и делает один `PUT /api/clients`. Сборщики — чистые функции в `clients/payload.ts`, их покрыть vitest до переноса таблицы. Ориентир — `collect*` в `clients_settings.js`.
- Пустые блоки и пустые лимиты в тело не попадают. `all_traffic: true` пишется только когда галка стоит. У VLESS `enabled` уходит всегда (`!== false`).

UI:

- активная вкладка, сайдбар, мобильное меню, баннер ошибки;
- одна открытая модалка: дискриминант `type` плюс id клиента или выхода, не дюжина независимых `let`;
- фильтры колонок журнала, клиентов и трафика;
- страница адресов в dest-модалке (`DEST_MODAL_PAGE_SIZE = 20`);
- индекс куска QR (`clientConfigQrChunkIndex`).

`routeLabel(route)` ищет подпись в `routingSettings.exits`, затем в `dashboard.exits`, затем в `clients.route_choices`, затем в `ROUTE_LABELS`, иначе сам id. Пустой route — `t("common.default")`.

Даты и сортировка: `ru-RU` / `en-GB` и `ru` / `en`, как `uiLocale` / `uiSortLocale`.

## Экраны и откуда брать поведение

Старые файлы после выключения удаляются. До этого они источник правды по веткам, а не библиотека, которую React импортирует.

| Экран | Сейчас | Куда в React |
|---|---|---|
| Оболочка, вкладки, ворота, автообновление | `app.js` | `shell/` |
| Полоски интерфейсов | `app_iface_live.js` | `tabs/overview` |
| Обзор, SVG потока, health, route-test | `core.js` | `tabs/overview`, `tabs/health`, `format.ts` |
| Журнал, трафик, таблица выходов | `data_ui.js` | `tabs/routing`, `tabs/traffic`, часть `tabs/exits` |
| Домены и IP/CIDR, импорт JSON | `app_domain_routes.js` | `tabs/domains`, `tabs/ip-cidr` |
| Speedtest | `app_speedtest.js` | `modals/speedtest` |
| Пароль, доступ, бэкап | `app_settings.js` | `tabs/settings`, `modals/password` |
| Протоколы и job | `protocols_ui.js` | `tabs/settings` |
| LLM | `llm_settings_ui.js` | `tabs/settings` |
| Routing settings load/save | `routing_settings_ui.js` | хук `useRoutingSettings` |
| Таблица клиентов | `clients_table.js`, `clients_settings.js` | `clients/` |
| Карточка | `client_detail.js`, `client_detail_nav.js`, `client_detail_alias.js` | `modals/client-detail` |
| SNI / fancy select | `sni_combo.js` | `modals/sni-combo` |
| QR, формат, Reality | `clients_config_modal.js` | `modals/client-config` |
| Создать / перевыпустить / удалить | `clients_create.js`, `clients_config_actions.js` | `modals/create-client`, действия строки |
| Лимит, блоки, сайты, адреса | `clients_rate_limit.js`, `clients_blocks.js`, `clients_stats.js` | модалки клиентов |
| Маршруты клиента и suggest | `client_routes_panel.js` | `modals/client-routes` |
| Провижининг выхода | `exit_provision_ui.js` | `modals/exit-add`, `modals/exit-job` |
| Geo | `geo_panel.js` | `tabs/geo` |
| i18n | `i18n.js` | `i18n.ts` |

Модалки, которые должны остаться: dest, sites, rate-limit, speedtest, exit-add, exit-job, create-client, client-config, password, clients-help, geo-import, geo-help, block, site-block, client-detail, client-routes, route-suggest, protocol.

Ветки карточки клиента, которые легко сгладить и сломать:

- Группа доступа VLESS рисуется всегда. У не-VLESS — только если есть `clientId`.
- После заполнения алиаса у VLESS поле алиаса в карточке выключено. Сохранение алиаса VLESS идёт через payload, не через инпут карточки.
- Подсказка блокировок VLESS — `clients.vless_blocks_hint`. У остальных — `blocks.ndpi`.
- Бейдж конфига VLESS: `!` и `has-value is-warn`, когда протокол выключен.

## Фазы

Фазы идут по порядку, от 0 к 8. Каждая заканчивается работающим `/ui`. Старый `/` не ломается. Следующую не начинать, пока чеклист текущей не закрыт на десктопе и на ширине меньше 769px (сайдбар и `mobile.css`). Фазу 7 не дробить: черновик клиентов один.

### 0. Каркас

Сделать `admin/web`, прокси, `api.ts`, `i18n.ts`, `GET /api/boot` и тест в `admin/tests`. Маршрут `/ui` отдаёт собранный индекс только если файл есть; в dev достаточно Vite.

Готово, когда с живой сессией `/ui` показывает пустую страницу с тем же favicon и подключёнными девятью CSS, а 401 с `/api/stats` уводит на `/login`.

Статус (2026-12-04): каркас в репо — `admin/web`, `GET /api/boot`, `/ui`, `ADMIN_UI`, Docker multi-stage, тест `tests/test_boot_api.py`. Ручная сверка `/ui` + 401→login — на стенде с сессией.

### 1. Оболочка

Topbar, сайдбар, свёртка, мобильное меню, меню аккаунта, RU/EN, баннер ошибки, десять пустых панелей. Те же `localStorage` ключи. Ворота: старт тянет протоколы и light routing settings.

Готово, когда переключение вкладок, перезагрузка, смена языка и logout совпадают со старой оболочкой. Кнопки внутри панелей ещё пустые.

Статус (2026-12-04): оболочка в `admin/web/src/shell/` — ворота с protocols + light routing settings, localStorage ключи, пустые панели. Пароль в меню пока без модалки.

### 2. Настройки

Пароль, политика доступа вместе с `fail_closed`, бэкап и restore, протоколы с опросом job, LLM и тест, плитка DNS и ссылка AdGuard из boot. Применение протокола не закрывать модалку при ошибке (сейчас закрытие через 900 мс только без `failed`).

Готово, когда смена пароля, тумблер протокола и скачивание бэкапа проходят на `/ui`, а журнал маршрутов на старой странице после `fail_closed` не теряет домены.

Статус (2026-12-04): settings + password/protocol modals в `admin/web`. fail_closed уходит полным PUT routing settings. SNI-combo у VLESS — см. фазу 8.

### 3. Выходы, домены, IP/CIDR, speedtest

Таблица выходов, форма туннеля, генерация ключа, провижининг и модалка job, удаление. Редакторы доменов и IP/CIDR, импорт и экспорт `domain-routes.json`. Speedtest: те же хосты `1.1.1.1` и `speed.cloudflare.com`, те же дуги.

Готово, когда сохранение маршрутов и провижининг job доходят до тех же API, а ворота `domains` / `ip-cidr` / `geo` открываются после появления выхода.

Статус (2026-12-04): exits / domains / ip-cidr / speedtest на `/ui`. Rescue AWG готов (фаза 8).

### 4. Обзор и сервер

Карточки dashboard, SVG потока трафика (разметку и классы из `renderTrafficFlow` перенести, не упрощать картинку), route-test, health, полоски интерфейсов. Автообновление обзора 30 с. Полоски 2.5 с только на видимом обзоре; скрытая вкладка браузера их останавливает.

Готово, когда обзор рядом со скрином `docs/screenshots/overview.png` и цифры совпадают со старой вкладкой на одном и том же `GET /api/dashboard`.

Статус (2026-12-04): overview + health на `/ui`; авто 30с, iface 2.5с с visibility. Motion/стекло — фаза 8.

### 5. Журнал и трафик

Фасеты, фильтры колонок, поиск с тем же дебаунсом, живой журнал 5 с. Таблицы трафика, сортировка клиентов (`total` / `desc` по умолчанию), фильтр интерфейсов.

Готово, когда фильтр колонки и смена суток не сбрасывают друг друга и не оставляют поповер открытым после клика снаружи.

Статус (2026-12-04): журнал и трафик на `/ui` — `tabs/routing`, `tabs/traffic`, общий `ui/ColFilterTh`. Журнал: авто 5с без сброса страницы, geo-add из DNS. Трафик: один `GET /api/traffic` при открытии вкладки и по «Обновить».

### 6. Geo

Список, импорт, probe, add. Кнопки ворот уже работают с фазы 1.

Готово, когда добавление домена обновляет список и не требует перезагрузки.

Статус (2026-12-04): geo на `/ui` — `tabs/geo`, модалки import/help. Список, поиск, add, JSON merge/replace, save+apply. Probe API в legacy UI не было — не тащили.

### 7. Клиенты

Самый большой кусок. Порядок внутри:

1. Чистые сборщики payload и тесты на формы из `clients_settings.js`.
2. Таблица, фильтры колонок, инлайн-выход, тумблер enabled (немедленный POST).
3. Карточка: две ветки VLESS и не-VLESS, алиас, LAN и admin.
4. Блоки портов, блоки сайтов, лимит, маршруты и suggest.
5. Модалки сайтов и адресов, очистка статистики.
6. Конфиг: формат, QR по кускам, Reality и SNI-комбо.
7. Создание, перевыпуск, удаление.

`Save` один на всю вкладку. Удаление клиента закрывает карточку и перечитывает список.

Готово, когда скрины `clients.png` и `client-detail.png` совпадают по составу блоков, а `PUT /api/clients` с тем же черновиком даёт тот же JSON, что старая страница (сравнить тело в devtools).

Статус (2026-12-04): клиенты на `/ui` — `tabs/clients`, модалки карточки, политик, маршрутов, статистики, конфига и создания; один черновик и один `PUT /api/clients`. SNI-combo в конфиге VLESS — ui/SniCombo; ручная сверка тела PUT со скринами — на стенде с сессией.

### 8. Сверка и выключение

Пройти чеклист ниже на legacy и на `/ui`. Потом `ADMIN_UI=react` на стенде. Старые скрипты и `index.html` не удалять в том же шаге: один релиз флаг можно вернуть. Удаление `static/*.js` панели и правка `AGENTS.md` — отдельный коммит после этого релиза.

Motion One с jsDelivr (`window.__tunnelMotion`) и стекло карточек — в эту фазу, если без них сверка со скринами расходится. На фазы 1–7 не вешать.

Статус (2026-12-04): на ubuntu-vbox `ADMIN_UI=react` — `/` отдаёт React. Motion/SNI/rescue AWG в `/ui`. Track A cutover: Jinja `index.html` и panel `static/*.js` удалены (остались `i18n.js` + CSS + `login.html`); `/` всегда React. Дальше — план `docs/superpowers/plans/2026-12-04-react-post-cutover.md` (Query / E2E / CSS).

Статус (2026-12-04, polish): Motion One + ui/motion.ts; SniCombo; rescue AWG на Exits. fancy-select не тащили.

## Чеклист сверки

Десктоп и узкое окно. Оба языка.

- Логин с неверным паролем остаётся на `/login` с `login.bad_password`. Верный пароль открывает ту вкладку, что в `tunnel-ops-tab`.
- Выход чистит сессию.
- Нет включённого протокола: «Клиенты» ведёт в настройки. Нет выходов: домены, IP/CIDR и geo ведут на выходы.
- Обзор: полоски замирают в скрытой вкладке и продолжают в видимой.
- Журнал: автообновление 5 с не сбрасывает набранный фильтр.
- Клиенты: правка алиаса без Save не уходит на сервер. Enabled уходит сразу. VLESS и AWG попадают в разные части тела PUT.
- Карточка VLESS: алиас выключен, группа доступа на месте и без `clientId`.
- Конфиг: смена формата, листание QR, сохранение Reality.
- Доступ: смена только `fail_closed` не стирает доменные маршруты.
- Бэкап скачивается. Restore показывает шаги и обновляет открытые панели.
- Протокол: job с ошибкой оставляет модалку открытой.
- Speedtest рисует обе дуги и карточку выхода.
- Провижининг: прогресс job, закрытие, удаление выхода.

Ориентиры картинок: `docs/screenshots/`.

## Что легко сломать

- `PUT /api/routing/settings` всегда полным телом.
- AWG-ключи и VLESS-ключи в одном массиве `blocks` / `client_exits`.
- `api()` на 401 возвращает `null`, не бросает.
- Бэкап — не JSON.
- `escHtml` сейчас вручную. В React текст сам экранируется. `dangerouslySetInnerHTML` только там, где строка i18n уже была HTML (`data-i18n-html`), и только из словаря, не из ответа API.
- Секреты конфига и приватные ключи, которые API уже маскирует, в новый клиент не логировать.
- Админка слушает loopback. Vite dev тоже на `127.0.0.1`, не на `0.0.0.0`.

## Вне этого плана

- Перепись `exit_provision.py`, `routing_config.py`, `vless_clients.py` и остальных Python-модулей.
- Новые URL на каждую вкладку. Хватает прежнего id и `localStorage`.
- Замена CSS на набор компонентов.
- E2E-браузер в первую поставку. Хватает pytest на `/api/boot`, vitest на сборщики payload и ручного чеклиста. Playwright можно добавить после выключения, не до.
