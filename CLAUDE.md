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
| `docs/adr/` | ADR-0001 рейкастер, ADR-0002 netcode-ready, ADR-0003 процедурные ассеты |
| `dev-report/` | Отчёты и E2E-сценарий (не коммитится) |

## Agents

### Consilium

| Role      | Agent           | Model |
|-----------|-----------------|-------|
| architect | general-purpose | opus  |
| frontend  | general-purpose | opus  |
| ui        | general-purpose | opus  |
| security  | general-purpose | opus  |
| devops    | general-purpose | sonnet|
| api       | general-purpose | sonnet|

### Executing

| Agent           | Scope                          |
|-----------------|--------------------------------|
| general-purpose | src/engine/**, src/sim/**, src/net/** |
| general-purpose | src/ui/**, src/assets/**, src/audio/** |
| general-purpose | tests/**, dev-report/** |

### Models

| Role | Model |
|------|-------|
| architect | opus |
| frontend | opus |
| ui | opus |
| security | opus |
| * | sonnet |

## Правила игры

1. UI-код/текстуры/спрайты — только токены из `sumwolf` дизайн-системы; новые
   цвета запрещены.
2. Симуляция детерминированная (ADR-0002): в `src/sim` запрещены
   `Math.random()`, `Date.now()`, обращение к DOM.
3. Термины — по `docs/GLOSSARY.md`: «Рейд» не «уровень», «Пелена» не «туман».
4. Валидация — playwright-cli, сессия `sumwolf`, localhost-прод (`vite preview`).
5. Задачи — доска TaskBoard `SUMWOLF`.
