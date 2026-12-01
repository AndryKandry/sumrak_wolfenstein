/**
 * Точка входа relay (SUMWOLF-160, ADR-0007 п. 7): сборка vite lib
 * (vite.relay.config.ts) → dist-relay/relay.mjs. На этом коммите — только
 * протокол (protocol.ts): константы и декодер общие с клиентом, смоук D
 * сверяет бандл relay с бандлом net. Комнаты, лимиты и таймауты — следующий
 * коммит (createRelayServer, config, limits, rooms, log).
 */
export { CLOSE, RELAY_PROTOCOL, classifyFrame, type ConnRole, type DropReason, type Incoming } from './protocol';
