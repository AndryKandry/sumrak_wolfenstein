# Сумрак: Рейд (SUMWOLF)

Ретро-шутер (Wolfenstein 3D-style) по вселенной «Сумрак 2096». Web TypeScript,
собственный рейкастер. Лор — через MCP `sumrak` (`search_rules`/`read_section`/
`get_toc`; CLI: `uv run sumrag-query` в `../Sumrak_RAG`).

- DEV_APPROACH: domain-first
- DESIGN_SYSTEM: sumwolf
- Дизайн-система: `~/.claude/design-systems/sumwolf.md` (+ копия в
  `docs/design/DESIGN.md`, канон — репо). Пиксель-арт палитра для процедурных
  текстур — оттуда же.

## Документы (источник правды)

| Файл | Что |
|---|---|
| `docs/GLOSSARY.md` | Термины, Avoid, инварианты. Канон без синонимов |
| `docs/SPEC.md` | Цели, сценарии, границы, контракты модулей |
| `docs/adr/` | ADR-0001 рейкастер, ADR-0002 netcode-ready, ADR-0003 процедурные ассеты, ADR-0004 движок без палитры + контракт снапшота, ADR-0005 viewport 3D-вида и горизонт, ADR-0006 интеграция слоёв main.ts, ADR-0007 кооп: Отряд, lockstep, релей и Сетевой Рейд (п. 7.2), ADR-0008 сектора высот, ADR-0009 код-сплит реестра Рейдов, ADR-0010 Наклон взгляда (протокол v4), ADR-0011 рампы, ADR-0012 ноты из CC0-MIDI (Фразы) |
| `WORKFLOW.md` | Обязательный процесс: intake → design gate → exec → integration → review → validation → report |
| `dev-report/` | Отчёты и E2E-сценарий (не коммитится) |

## Agents

Агенты определены в `.claude/agents/*.md`. Новый/изменённый агент
регистрируется при старте сессии — нужен рестарт. Роль не найдена → спросить
пользователя. Процесс — `WORKFLOW.md` (reviewer-гейт обязателен).

### Consilium

| Role | Агент |
|---|---|
| architect | `architect` |
| api | `architect` (net/контракты) |
| frontend | `engine-dev` (рендер) + `sim-dev` (симуляция) |
| ui | `ui` |
| security | `security` |
| diagnostics | `diagnostics` |
| test / devops | `test-devops` |
| design | `game-designer` |
| art | `art-director` |
| review | `reviewer` |

### Executing

| Агент | Scope |
|---|---|
| `architect` | shared-контракты (`src/sim/types.ts`, `src/sim/commands.ts`, `src/sim/hash.ts` — теги состояния и состав обхода, контракт; реализация покрытия — `sim-dev`, `src/net/sink.ts`, `src/render/renderer.ts`, сигнатуры `src/render/engine/raycaster.ts`/`index.ts`/`text.ts`/`sprite-table.ts`/`style.ts` и `src/render/engine/{world,camera,sprites}.ts` — контрактные правки без логики), `main.ts`, `index.html`, корневые конфиги, кросс-слойное; реализация этих файлов — `engine-dev`. Сеть (роль `api`): `src/net/**` (протокол, кодек, контур lockstep, комната) и `server/relay/**` (релей — импортирует `src/net/{protocol,ws-protocol}.ts`, меняются вместе); `eslint.config.js`-гварды слоёв |
| `sim-dev` | `src/sim/**` кроме `types.ts`/`commands.ts` (логика сим, сущности, ИИ, урон, классы, таймер) |
| `engine-dev` | `src/render/engine/**`, `src/render/canvas-renderer.ts` (рейкастер) |
| `visuals` | `src/assets/**` (процедурные текстуры/спрайты), `src/render/palette.ts` |
| `content` | `src/sim/data/**` кроме `stats.ts` (карта Рейда, враги, оружие, классы, предметы) |
| `game-designer` | `src/sim/data/stats.ts`, балансовые значения [К] |
| `audio` | `src/audio/**`, `third_party/midi/**` (ADR-0012), `tests/audio/**` |
| `ui` | `src/ui/**`, `src/input/**` |
| `test-devops` | тесты, смоук, e2e, сборка, `dev-report/` — кроме `tests/audio/**` (scope `audio`); подключение аудио-смоуков в npm test/деплой — test-devops; деплой релея `server/deploy/**` (systemd, Caddy, ENV-примеры, README) |
| `reviewer` | ревью diff перед REVIEW (обязательный гейт, без правок) |
| `security` | аудит без постоянного scope (только анализ) |
| `diagnostics` | воспроизведение багов (минимальные репро) |
| `art-director` | `docs/design/DESIGN.md` + копия `~/.claude/design-systems/sumwolf.md` (дизайн-доки, визуальный контроль) |

### Models

Alias в frontmatter агента резолвится через env сессии. Текущий маппинг
этой машины: `opus` → `glm-5.4` («мозговые» роли),
`sonnet` → `glm-5.3-flash` (исполнение, рутина).

**Арт-директор — Kimi K3.1 Pro** (слепой bake-off 2026-11-27: Kimi 39/50 vs
DeepSeek 28.5/50 vs GLM-5.4 21/50, SUMROG-112). Этап `art-director` выполняется
командой `claude-kimi-code` (обёртка `~/bin/claude-kimi-code` → `settings-kimi-sub.json`,
подписка Kimi Code Pro, там `opus` → `k3.1-pro`; fallback при исчерпании 5h-квоты —
`claude-kimi`, токены; рецепт — скилл `/art-director`).
В сессиях с дефолтным env (z.ai) `opus` остаётся GLM-5.4 — арт-директорские
задачи в них не запускать; GLM-5.4 — исполнитель UI и скрин-петля.

| Агент | Alias |
|---|---|
| `architect`, `sim-dev`, `engine-dev`, `reviewer`, `security`, `diagnostics`, `game-designer`, `visuals`, `art-director` | `opus` |
| `content`, `audio`, `ui`, `test-devops` | `sonnet` |

## Правила игры

1. UI-код/текстуры/спрайты — только токены из `sumwolf` дизайн-системы; новые
   цвета запрещены.
2. Симуляция детерминированная (ADR-0002): в `src/sim` запрещены
   `Math.random()`, `Date.now()`, обращение к DOM. Гварды слоёв — eslint
   (`npm run lint:sim` / `lint:engine` / `lint:net` / `lint:audio` /
   `lint:relay`): время — только `Clock`, WebSocket в `src/net` — только
   `ws-link.ts`, в `server/` — без `eval`/`Math.random`/диска (ADR-0007 п. 7.2).
3. Термины — по `docs/GLOSSARY.md`: «Рейд» не «уровень», «Пелена» не «туман».
4. Валидация — playwright-cli, сессия `sumwolf`, localhost-прод (`vite preview`).
5. Задачи — доска TaskBoard `SUMWOLF`.
6. Git — по Git-модели из `WORKFLOW.md`: `main` (релизы, только из
   `develop`) → `develop` (интеграция, мелкие задачи) → `feature/<slug>`
   (большие фичи). Merge вниз по цепочке, `main` напрямую не коммитится.
7. Релей Сетевого Рейда (`server/relay/**`, ADR-0007 п. 7.2) — глухая труба
   без игровой логики: тик-пакеты не разбирает, состояния Рейда не держит.
   Эксплуатация — решение владельца: **сейчас ЛВС** (`RELAY_ALLOW_PRIVATE_LAN=1`,
   `ws://<lan-ip>:8099/relay`), **VPS — целевой деплой** (systemd + Caddy +
   TLS, `ORIGINS` строгий; `server/deploy/`). «Пустой ORIGINS = разрешить всё»
   не делать (CSWSH).
