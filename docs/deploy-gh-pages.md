# Публикация игры на GitHub Pages (SUMWOLF-254)

Игра — статика без бэкенда (SPEC.md «Технологии»), поэтому она целиком живёт
на GitHub Pages. Релей (сетевой кооп) на Pages **не** хостится — это
отдельный процесс (ADR-0007 п. 7 «relay — труба», SUMWOLF-160, `server/relay/`,
деплой — `server/deploy/README.md`); см. раздел «Релей» ниже.

- Прод-URL: `https://andrykandry.github.io/sumrak_wolfenstein/`
- Что публикуется: каталог `dist/` (сборка Vite) на ветке `gh-pages`
- Что запускает: пуш в `develop` → workflow
  `.github/workflows/deploy-gh-pages.yml`

## Как это работает

При каждом пуше в `develop` GitHub Actions:

1. ставит Node 22 и делает `npm ci`;
2. собирает игру командой `npm run build -- --base=/sumrak_wolfenstein/` —
   base подпапки задаётся только флагом сборки: прод-URL живёт в подпапке
   `sumrak_wolfenstein/` домена пользователя. `vite.config.ts` при этом не
   меняется (`base: './'`), поэтому локальный `npm run preview` (порт 4273)
   по-прежнему работает от корня;
3. публикует `dist/` в ветку `gh-pages` (peaceiris/actions-gh-pages@v4,
   `force_orphan: true` — каждый прогон заново создаёт ветку, без истории
   артефактов).

## Что сделать владельцу (однократно)

Порядок важен: ветка `gh-pages` появляется после первого прогона Actions,
выбрать её в настройках Pages можно только когда она есть.

1. Пуш в `develop` (merge этой ветки `infra-gh-pages`). GitHub Actions
   запускает деплой автоматически.
2. Открыть вкладку **Actions** репозитория и дождаться зелёного прогона
   «Deploy GitHub Pages» (~2–4 мин: `npm ci` + сборка + публикация). Красный
   прогон — читать лог шага «Build» (чаще всего падение `tsc --noEmit`,
   локально воспроизводится той же командой).
3. **Settings → Pages** → Source: **Deploy from a branch** → Branch:
   **gh-pages**, папка **/ (root)** → Save.
   (Не переключать на Source «GitHub Actions»: workflow публикует ветку
   `gh-pages`, а не артефакт деплоя.)
4. Через 1–3 минуты страница откроется по адресу
   `https://andrykandry.github.io/sumrak_wolfenstein/`. Первый заход —
   DevTools → Console: ошибок быть не должно; ассеты запрашиваются с
   `/sumrak_wolfenstein/assets/…`.

Все следующие пуши в `develop` обновляют страницу автоматически, шаг 3
повторять не нужно.

## Релей: отдельно, адрес вводится вручную

GitHub Pages отдаёт только файлы; WebSocket-сервер там поднять нельзя, а
браузер не принимает входящие сокеты — поэтому «хост-браузер — сервер»
невозможен без отдельного процесса (ADR-0007 п. 7). Релей — маленькая труба
без игровой логики (`server/relay/`, код комнат, лимиты, ORIGINS), игра
остаётся статикой.

Следствие для сетевого лобби: **поле «Адрес релея» вводится вручную**, адрес
github.io подставляться не будет.

| Где играют | Адрес в поле «Адрес релея» | Что нужно |
|---|---|---|
| Туннель/VPS (интернет) | `wss://<домен>/relay` | релей с TLS (VPS + Caddy — `server/deploy/README.md`, сценарий Б) |
| ЛВС | `ws://<ip-машины>:8099/relay` | релей с `RELAY_ALLOW_PRIVATE_LAN=1` (сценарий А) |

Порт `8099` и путь `/relay` — договорённость дизайн-гейта SUMWOLF-160
(`server/relay/config.ts`).

**Ограничение Pages:** страница игры на `https://andrykandry.github.io` —
secure context, браузер блокирует незащищённый `ws://` оттуда (mixed
content). Значит:

- играть в сеть **со страницы Pages** — только через релей с TLS
  (`wss://…`, туннель или VPS);
- играть в **ЛВС** (`ws://<ip>:8099/relay`) — со страницы по `http`
  (vite dev/локальная статика), как и раньше; либо поднять TLS-релей и в ЛВС.

Когда появится интернет-релей, в его `ORIGINS` (ENV, `server/relay/config.ts`:
список origins через запятую, чужой Origin → 403 до upgrade — защита от CSWSH)
нужно добавить origin страницы:

```
ORIGINS=https://andrykandry.github.io
```

Без этого браузеры со страницы Pages получат 403 на рукопожатии.

## Проверка локально

```sh
npm run build -- --base=/sumrak_wolfenstein/   # как в workflow: dist/index.html
                                               # ссылается на /sumrak_wolfenstein/assets/…
npm run build && npm run preview               # регресс: порт 4273, пути от корня
```
