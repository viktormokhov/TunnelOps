# Clients table icons + instant-save design

Дата: 2026-12-05
Статус: approved for planning
Скоуп: таблица `Clients`, карточка клиента, toolbar, save-flow

## Цели

- В карточке клиента можно выбрать иконку: `computer`, `server`, `router`, `phone`.
- Иконка хранится на бэкенде и переживает reload / другое устройство.
- Таблица `Clients` получает обновлённый toolbar и новые колонки без нижней кнопки `Save`.
- Изменения из модалки сохраняются по `Done`; быстрые тумблеры в таблице сохраняются сразу.

## Модель данных

- Добавить отдельный слой меты клиента, например `client_meta`.
- Запись меты:
  - `key`: policy key клиента (`vpn_ip` для AWG/WG, `client_id` для VLESS policy)
  - `icon`: `computer | server | router | phone`
- В `/api/clients` клиент отдаётся уже с нормализованным полем `client_icon`.
- Сохранение идёт через существующий `PUT /api/clients`; отдельный endpoint не нужен.
- Старые записи без меты допустимы: фронт использует дефолт `computer`.

## Таблица Clients

- Первая колонка остаётся колонкой клиента:
  - имя + флаги слева
  - иконка справа в той же ячейке
- Колонки:
  - `Handshake` переименовать в `Last Handshake`
  - добавить `Last Modified`
  - `Status` оставить последней, выровнять по ширине и align
- `Last Handshake` и `Last Modified` показывать полной датой-временем, не relative age.
- `Real IP` оставить как есть.

## Toolbar / кнопки

- Нижний блок кнопок убрать.
- Кнопку `Save` убрать полностью.
- `Refresh` и `Create` сделать icon-only кнопками и перенести вверх вправо в заголовок панели, рядом с help.
- Текст `Create peer` заменить на icon-only `+` по стилю из скрина.

## Save-flow

- `Status` в таблице сохраняется сразу, как сейчас.
- Создание клиента остаётся отдельной модалкой, вызывается верхней кнопкой `+`.
- В карточке клиента `Done` делает единый save patch для:
  - alias
  - icon
  - exit
  - all traffic
  - LAN/admin access
- После `Done` нижняя таблица и snapshot сразу обновляются; явной кнопки `Save` на панели нет.

## Карточка клиента

- Добавить компактный выбор иконки внутри верхнего блока формы.
- Варианты: `computer`, `server`, `router`, `phone`.
- Выбор без отдельной кнопки подтверждения.
- Иконка относится к клиенту, не к устройству протокола; хранится по `key`.

## Вне скоупа

- Drag/drop колонок.
- Сортировка по новым колонкам, если не нужна для текущего layout.
- Отдельная страница редактирования клиента.
- Кастомные пользовательские иконки / upload.

## Проверка

- Reload страницы сохраняет иконки.
- Открытие с другого устройства показывает те же иконки.
- В `Clients` нет нижней кнопки `Save`.
- Верхние `Refresh` и `Create` — icon-only и стоят справа в заголовке.
- `Last Handshake` / `Last Modified` отображаются полной датой-временем.
- `Status` продолжает мгновенно применяться.

## Ожидаемые файлы

- `admin/app/services/clients_ops.py` и/или соседний clients service слой
- `admin/web/src/tabs/clients/types.ts`
- `admin/web/src/tabs/clients/draft.ts`
- `admin/web/src/tabs/clients/ClientTable.tsx`
- `admin/web/src/tabs/clients/ClientsPanel.tsx`
- `admin/web/src/modals/ClientDetailModal.tsx`
- `admin/web/assets/css/clients.css` и, если нужно, `polish.css`
