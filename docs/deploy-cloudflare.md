# Публикация игры на Cloudflare Pages (SUMWOLF-256)

Игра — статика без бэкенда (SPEC.md «Технологии»), поэтому она целиком живёт
на Cloudflare Pages. Релей (сетевой кооп) там **не** хостится — это отдельный
процесс (ADR-0007 п. 7.2 «relay — труба», SUMWOLF-160, `server/relay/`,
деплой — `server/deploy/README.md`); см. раздел «Релей» ниже.

Переезд с GitHub Pages (SUMWOLF-254): репозиторий приватный, GitHub Pages для
приватных репо требует платный план; Cloudflare Pages публикует бесплатно.

- Прод-URL: `https://sumwolf-reid.pages.dev/`
- Что публикуется: каталог `dist/` (сборка Vite) через
  `cloudflare/wrangler-action@v3` (`wrangler pages deploy`)
- Что запускает: пуш в `develop` → workflow
  `.github/workflows/deploy-cloudflare.yml`

## Что сделать владельцу (один раз)

1. **Токен Cloudflare**: dash.cloudflare.com → иконка профиля → **My Profile →
   API Tokens → Create Token → Custom token**:
   - Permissions: **Account → Cloudflare Pages → Edit**;
   - Account Resources: свой аккаунт.
2. **Account ID**: dash.cloudflare.com → **Workers & Pages** (или любой домен)
   → скопировать **Account ID** (32 hex-символа).
3. **Секреты GitHub**: репозиторий → **Settings → Secrets and variables →
   Actions → New repository secret** — два секрета, имена точно такие:
   - `CLOUDFLARE_API_TOKEN` — токен из п. 1;
   - `CLOUDFLARE_ACCOUNT_ID` — Account ID из п. 2.

   Или через CLI (значения вводятся интерактивно, в чат/PR не вставлять):

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN
   gh secret set CLOUDFLARE_ACCOUNT_ID
   ```

4. **Пуш в `develop`** (merge этой ветки `infra-cf-pages`) → вкладка
   **Actions** → зелёный прогон «Deploy Cloudflare Pages» (~2–4 мин: `npm ci` +
   сборка + `wrangler pages deploy`). Красный прогон — читать лог шага
   «Build» (чаще всего падение `tsc --noEmit`, локально воспроизводится той же
   командой) или шага деплоя (401/10000 — неверный токен или Account ID).

Первый прогон **сам создаёт проект** `sumwolf-reid` и выдаёт домен
`https://sumwolf-reid.pages.dev` — ничего в дашборде заводить не нужно.
Позже можно подключить свой домен: dash → Workers & Pages → `sumwolf-reid` →
Custom domains.

Секреты не настроены (или пуш до шагов 1–3) — job проходит **зелёным** с
предупреждением «Cloudflare secrets не настроены — деплой пропущен»: guard в
workflow выходит без ошибки, деплой не выполняется. После добавления секретов
следующий пуш в `develop` задеплоит сайт.

## base: почему сборка без `--base`

gh-pages-сборке требовался флаг `--base=/sumrak_wolfenstein/`, потому что сайт
жил в подпапке домена `andrykandry.github.io`. Cloudflare Pages отдаёт проект
**от корня** домена `sumwolf-reid.pages.dev`, поэтому флаг не нужен:
`vite.config.ts` остаётся с `base: './'` — относительные пути работают и на
pages.dev, и в локальном `npm run preview` (порт 4273).

Ставить `--base=/sumrak_wolfenstein/` обратно **нельзя**: ассеты будут
запрашиваться с `/sumrak_wolfenstein/assets/…` и отдадут 404 (проверено
сборкой: index.html получает `src="/sumrak_wolfenstein/assets/index-….js"`
вместо `src="./assets/index-….js"`).

## Релей: отдельно, адрес вводится вручную

Cloudflare Pages отдаёт только статику; WebSocket-сервер там поднять нельзя, а
браузер не принимает входящие сокеты — «хост-браузер — сервер» невозможен без
отдельного процесса (ADR-0007 п. 7.2). Релей — маленькая труба без игровой
логики (`server/relay/`, код комнат, лимиты, ORIGINS), игра остаётся статикой.

Следствие для сетевого лобби: **поле «Адрес релея» вводится вручную**, адрес
pages.dev подставляться не будет.

| Где играют | Адрес в поле «Адрес релея» | Что нужно |
|---|---|---|
| Туннель/VPS (интернет) | `wss://<домен>/relay` | релей с TLS (VPS + Caddy — `server/deploy/README.md`, сценарий Б) |
| ЛВС | `ws://<ip-машины>:8099/relay` | релей с `RELAY_ALLOW_PRIVATE_LAN=1` (сценарий А) |

Порт `8099` и путь `/relay` — договорённость дизайн-гейта SUMWOLF-160
(`server/relay/config.ts`).

**Ограничение mixed content:** страница игры на `https://sumwolf-reid.pages.dev`
— secure context, браузер блокирует незащищённый `ws://` оттуда. Значит:

- играть в сеть **со страницы pages.dev** — только через релей с TLS
  (`wss://…`, туннель или VPS);
- играть в **ЛВС** (`ws://<ip>:8099/relay`) — со страницы по `http` (vite
  dev / `npm run preview` / локальная статика), как и раньше; либо поднять
  TLS-релей и в ЛВС.

В `ORIGINS` прод-релея (ENV, `server/relay/config.ts`: список origins через
запятую, чужой Origin → 403 до upgrade — защита от CSWSH) должен входить
домен страницы:

```
ORIGINS=https://sumwolf-reid.pages.dev
```

Без этого браузеры со страницы pages.dev получат 403 на рукопожатии.

**Порядок обновления при смене `PROTOCOL_VERSION`:** Pages публикует новую
сборку из git сам, а релей — отдельный процесс с той же константой
(`server/relay` импортирует `src/net/protocol.ts`) и отвергает чужую версию на
handshake (`reject{protocol}`, 4002). Поэтому релей пересобирают и
перезапускают **первым или одновременно** с пушем игры: страница v+1 против
релея v в комнату не входит. VPS — `server/deploy/README.md` §5 (`git pull …
&& sudo systemctl restart sumwolf-relay` сразу после мержа); ЛВС — хозяин
вечера делает `git pull && npm ci && npm run build:relay` и перезапускает релей
(`server/deploy/README.md`, сценарий А) до того, как игроки откроют обновлённую
страницу.

## gh-pages: что осталось от старого хостинга

- Workflow `.github/workflows/deploy-gh-pages.yml` удалён — публикации на
  `andrykandry.github.io` больше нет. В **Settings → Pages** источник можно
  выключить (None) — либо оставить, он больше ничего не публикует.
- Ветка `gh-pages` осталась в репозитории как **артефакт** прошлых деплоев
  (снапшот `dist/`). Её можно удалить (`git push origin --delete gh-pages`) —
  на неё никто не ссылается, игра теперь живёт на Pages Cloudflare.
- Старая инструкция `docs/deploy-gh-pages.md` переименована в этот файл.

## Проверка локально

```sh
npm run build        # как в workflow: dist/index.html ссылается на ./assets/…
npm run preview      # регресс: порт 4273, пути от корня
```
