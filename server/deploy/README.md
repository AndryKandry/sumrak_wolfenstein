# Деплой релея «Сумрак: Рейд» (SUMWOLF-160)

Релей — WebSocket-труба без игровой логики (`server/relay/`, ADR-0007 п. 7).
Один бандл, два сценария эксплуатации:

| Сценарий | Где | TLS | Что нужно |
|---|---|---|---|
| **А. ЛВС** (сессия, тест, вечер игры) | машина в локальной сети | нет | команда запуска, флаг ЛВС |
| **Б. VPS** (постоянный сервер) | VPS с доменом | да, Caddy | systemd + Caddy + env |

Состав пакета (эта папка):

| Файл | Для чего |
|---|---|
| `sumwolf-relay.service` | systemd unit (сценарий Б) |
| `relay.env.example` | ENV релея: активный блок VPS, закомментированный блок ЛВС |
| `Caddyfile.example` | обратный прокси + статика игры + автосертификат (сценарий Б) |
| `README.md` | этот файл |

Адрес релея клиент выбирает сам по схеме страницы (`src/net/relay-url.ts`):
`https` → `wss://<домен>/relay`, `http` → `ws://<hostname>:8099/relay`. Порт
8099 и путь `/relay` — умолчания релея (`server/relay/config.ts`), поэтому в
обоих сценариях адрес в поле «Адрес релея» сетевого лобби обычно править не
нужно.

---

## Сценарий А — ЛВС за 5 минут

Релей запускают прямо на машине хозяина вечера (macOS/Linux), без домена, TLS
и systemd. Требование — Node ≥ 22 (`node -v`).

```sh
cd <корень-репозитория>          # далее все команды оттуда
npm ci                            # или npm install
npm run build:relay               # tsc + vite → server/relay/dist/relay.mjs
RELAY_ALLOW_PRIVATE_LAN=1 npm run start:relay
```

В логе появится `relay listening { port: 8099, path: /relay, … }`. В сетевом
лобби у игроков адрес уже подставлен: `ws://<ip-машины>:8099/relay` — где
`<ip-машины>` адрес хоста в ЛВС (`ipconfig getifaddr en0` на macOS,
`hostname -I` на Linux). Игроки открывают игру со страницы `http://<ip-машины>:5173/`
(vite dev) либо со статики — тогда в поле «Адрес релея» тот же адрес.

Что делает `RELAY_ALLOW_PRIVATE_LAN=1`: пускает браузерные Origin с приватными
адресами (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, `::1`, `localhost`,
`*.local`) — страница игры в ЛВС как раз такая. Без флага ни один браузер не
пройдёт (403) — защита от чужих страниц в интернете, для ЛВС её включают.

Если страница открыта по имени, которого нет в списке приватных (свой
`/etc/hosts`, домен без `.local`) — добавьте его Origin явно:
`ORIGINS=http://gamehost:5173 RELAY_ALLOW_PRIVATE_LAN=1 npm run start:relay`.

### Проверка, что релей жив

```sh
curl -sS http://127.0.0.1:8099/healthz     # {"ok":true,...}
```

Проба рукопожатия с приватным Origin (ожидается `HTTP/1.1 101`):

```sh
curl -i -sS -N --max-time 3 http://127.0.0.1:8099/relay \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Sec-WebSocket-Version: 13' \
  -H 'Origin: http://192.168.1.10:5173' | head -1
```

Тот же запрос без заголовка `Origin` или с публичным адресом → `HTTP/1.1 403`.

### Обновление игры в ЛВС

`PROTOCOL_VERSION` (`src/net/protocol.ts`) у страницы и релея одна: релей
сверяет её на handshake-кадрах и закрывает клиента с чужой версией
(`reject{protocol}`, 4002). Страница (vite dev / статика) после `git pull`
обновляется сама, релей — нет. Поэтому хозяин вечера после обновления игры
пересобирает и перезапускает релей **до** того, как игроки откроют обновлённую
страницу:

```sh
git pull && npm ci && npm run build:relay
# остановить релей (Ctrl-C в терминале, где он запущен) и запустить заново:
RELAY_ALLOW_PRIVATE_LAN=1 npm run start:relay
```

Иначе «Вход в пузырь» у игроков с новой страницей заканчивается отказом
«протокол».

---

## Сценарий Б — VPS (systemd + Caddy + TLS)

Целевой вариант эксплуатации: релей и статика игры на одной VPS, наружу —
только Caddy с TLS, релей слушает `127.0.0.1`.

### 1. Сервер и сборка

```sh
# Node 22+ (пример для Debian/Ubuntu; иначе — пакетным менеджером своего дистрибутива)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt-get install -y nodejs
node -v                            # ≥ 22
```

```sh
sudo useradd -r -s /usr/sbin/nologin sumwolf   # непривилегированный пользователь процесса
sudo git clone <репозиторий> /opt/sumwolf      # или rsync дерева без node_modules
sudo chown -R "$USER" /opt/sumwolf             # сборку делаете от своего пользователя
cd /opt/sumwolf
npm ci && npm run build && npm run build:relay
#  dist/                       — статика игры (её отдаёт Caddy)
#  server/relay/dist/relay.mjs — бандл релея (его запускает systemd)
```

Процесс релея (`User=sumwolf` в unit) только читает файлы и пишет лог в stdout —
прав по умолчанию (755/644) ему достаточно, ничего писать на диск он не должен.

### 2. ENV релея

```sh
sudo mkdir -p /etc/sumwolf
sudo cp server/deploy/relay.env.example /etc/sumwolf/relay.env
sudo nano /etc/sumwolf/relay.env   # домен-плейсхолдер → свой домен (блок «VPS» уже активен)
sudo chown root:sumwolf /etc/sumwolf/relay.env && sudo chmod 640 /etc/sumwolf/relay.env
```

В блоке VPS примера обязательно поменять один плейсхолдер — домен в `ORIGINS`:
`sumwolf.example.com` → ваш домен. `HOST=127.0.0.1` релей наружу не выставляет.

**Обязательный пункт сценария Б — `RELAY_TRUSTED_PROXY=127.0.0.1`** (в примере
уже активен; не удалять). За Caddy релей видит всех клиентов как `127.0.0.1`;
только с адреса из этой переменной он читает `X-Forwarded-For` (последнюю
запись) и считает лимиты «на клиента». Без неё лимиты сокетов, комнат и
`join/мин` общие на всех игроков: первый занявший слоты блокирует остальных
(4003). Если Caddy слушает на другом адресе (IPv6 `::1`, контейнер) — сюда
вписывается именно он. Проверка после старта (см. §3): два сокета с разными
`X-Forwarded-For` не делят лимит.

### 3. systemd

```sh
sudo cp server/deploy/sumwolf-relay.service /etc/systemd/system/
sudo nano /etc/systemd/system/sumwolf-relay.service  # плейсхолдеры: /opt/sumwolf, /usr/bin/node
sudo systemctl daemon-reload
sudo systemctl enable --now sumwolf-relay
systemctl status sumwolf-relay --no-pager          # active (running)
journalctl -u sumwolf-relay -n 20 --no-pager       # «relay listening { port: 8099, path: /relay …}»
curl -sS http://127.0.0.1:8099/healthz             # {"ok":true,...}
```

Логи — в journald (stdout релея), статистика соединений — раз в минуту
(отказы по лимитам — счётчиками `ev_*` в ней; warn по отказу — не чаще раза в
минуту, чтобы флуд не глушил журнал). Unit ограничивает память релея
(`MemoryMax=512M`) и рестарты (`StartLimitBurst=5` за `60 с`, `Restart=on-failure`):
битый ENV/занятый порт → стоп с журналом, а не бесконечная петля.

`/healthz` отдаёт счётчики соединений и отказов — наружу через Caddy он НЕ
проксируется (Caddyfile). Проверять на сервере: `curl -sS http://127.0.0.1:8099/healthz`.

### 4. Caddy и домен

```sh
# Caddy 2 (пример для Debian/Ubuntu)
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

```sh
sudo cp server/deploy/Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile   # домен и путь к /opt/sumwolf/dist
sudo systemctl reload caddy
curl -sSI https://<ваш-домен>/                 # HTTP/2 200 — статика через TLS
# релей за TLS проверяется самой страницей: «Вход в пузырь» → код комнаты;
# /healthz снаружи не отдаётся (счётчики), см. Caddyfile
```

DNS: `A`/`AAAA` запись домена → адрес VPS заранее; порты 80 и 443 открыты
(Caddy сам выпускает и продлевает сертификат, 80 нужен ему для проверки
владения доменом).

### 5. Обновление версии

```sh
cd /opt/sumwolf && git pull && npm ci && npm run build && npm run build:relay
sudo systemctl restart sumwolf-relay
```

Статика (`dist/`) перечитывается Caddy с диска сама; релей перезапускает
systemd, комнаты при этом теряются — игроки пересобираются через rejoin в
лобби.

**Смена `PROTOCOL_VERSION`** (`src/net/protocol.ts`): релей пересобирают и
перезапускают **первым или одновременно** с публикацией игры — релей сверяет
версию на handshake-кадрах, и клиент v+1 против релея v в комнату не входит
(`reject{protocol}`, 4002). Когда статика игры публикуется из git
автоматически (Cloudflare Pages — `docs/deploy-cloudflare.md`, «Релей»),
`git pull … && sudo systemctl restart sumwolf-relay` делают сразу после мержа,
не откладывая.

---

## Памятка по ENV (полные комментарии — `relay.env.example`)

| Переменная | Умолчание | Смысл |
|---|---|---|
| `PORT` | `8099` | порт HTTP/WS; `0` — эфемерный (для смоука) |
| `HOST` | `0.0.0.0` | интерфейс; на VPS ставить `127.0.0.1` |
| `RELAY_PATH` | `/relay` | путь upgrade, иное → 404 |
| `ORIGINS` | пусто | строгий список `scheme://host[:port]` через запятую |
| `RELAY_ALLOW_PRIVATE_LAN` | `0` | `1` — дополнительно пускать приватные Origin (ЛВС) |
| `RELAY_TRUSTED_PROXY` | пусто | адрес обратного прокси; только с него читается `X-Forwarded-For`. **Обязателен за Caddy** |
| `LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |
| `LOG_SECRET` | случайный | hex 32–128, стабильный bucket IP в логах |

Про `ORIGINS`: пустое значение **не** означает «разрешить всем». Браузерный
клиент проходит, только если его Origin в списке или (при флаге ЛВС) если это
приватный адрес. Разрешить любой Origin нельзя: чужая страница тогда могла бы
молча открывать сокеты к релею (CSWSH) и расходовать лимиты комнат. Не-браузерные
клиенты без заголовка `Origin` всегда получают 403 — так задумано.

## Не забыть

- Релей за Caddy видит всех клиентов одним адресом (`127.0.0.1`). Поэтому
  сценарий Б без `RELAY_TRUSTED_PROXY` сломан: лимиты «на IP» общие на всех.
  С переменной релей читает `X-Forwarded-For` только с адреса прокси (иначе
  заголовок подделывает клиент) и берёт последнюю запись. Ключ лимитов —
  клиент с точностью до IPv6 /64 (ротация адреса внутри /64 не обходит лимит).
- Второй прокси перед Caddy (Cloudflare и т. п.) в этой схеме не поддержан:
  последняя запись `X-Forwarded-For` — адрес, который дописал Caddy, т. е.
  адрес прокси перед ним. Лимиты снова общие на этот прокси — нужен либо
  прямой TLS до Caddy, либо отдельное решение (вне рамок этой вехи).
- Место в комнате держит только живой сокет: гость, чей сокет молчит дольше
  8 с (сеть умерла молча, close-кадр не дошёл), при следующем входе получает
  probe-ping и без pong выселяется (`4001 stale`, хосту `leave`) — вернувшийся
  rejoin не получает «комната полная» от призрака. Живой гость в скрытой вкладке
  на transport-ping отвечает и не выселяется. Настройки — `staleSeatMs`,
  `staleProbeMs`, `seatedPingEveryMs` (`server/relay/config.ts`).
- Порт 8099 наружу на VPS не открывать: только `127.0.0.1` + Caddy.
- Примеры адресов в файлах — `sumwolf.example.com` и диапазоны документации
  (192.168/16, 203.0.113/24): настоящие домен и адреса вписываете вы.
