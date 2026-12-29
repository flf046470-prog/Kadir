import type { EntitySnapshot, InputIntent, PlayerSnapshot, SimEvent, ModeStateView, MatchResult } from '@kc/core';
import {
  PROTOCOL_VERSION,
  SlotTable,
  decodeJson,
  decodeSnapshot,
  encodeIntent,
  encodeJson,
} from '@kc/net';
import type { ClientHello, ClientMessage, Platform, RosterEntry, RoundRewards, ServerMessage } from '@kc/net';

export interface NetHandlers {
  onWelcome(message: Extract<ServerMessage, { t: 'welcome' }>): void;
  /**
   * `entities` is every live gadget projectile, placed trap and smoke cloud, sent whole rather
   * than delta-encoded — see `Snapshot.entities` in `@kc/core`. It used to be decoded and dropped
   * right here: `decodeSnapshot` produces it, nothing forwarded it, and no client code anywhere
   * read the word "entities" at all, so every gadget in the game fired and hit in total silence
   * of the eye — a sound and a haptic pulse, nothing that flew, sat on the ground, or hung in the
   * air. See `GadgetEntities.ts`.
   */
  onSnapshot(tick: number, players: PlayerSnapshot[], entities: EntitySnapshot[], ack: number): void;
  onPlayerJoined(entry: RosterEntry): void;
  onPlayerLeft(playerId: string): void;
  onEvents(events: SimEvent[]): void;
  onModeState(state: ModeStateView): void;
  onResults(result: MatchResult, rewards: Record<string, RoundRewards>): void;
  /**
   * The server's view of this player's gadgets and what the in-round shop is selling.
   *
   * Sent whenever either changes. The stock is priced by the mode, so it is the server's to
   * decide — the client renders it and asks to buy; it never sets a price or grants an item.
   */
  onGear(gear: { cash: number; slots: (string | null)[]; selected: number; charges: Record<string, number>; shop: { id: string; name: string; cost: number }[] }): void;
  onChat(playerId: string, name: string, text: string, channel: 'room' | 'team' | 'system'): void;
  /** Only the sender is told why a message of theirs was not delivered. */
  onChatRejected(message: string): void;
  onVoiceSignal(fromId: string, payload: string, kind: 'offer' | 'answer' | 'ice' | 'leave'): void;
  onRoomState(state: Extract<ServerMessage, { t: 'room' }>): void;
  onError(code: string, message: string): void;
  /** The server has no place for this player: no such room, or a full one. Asking again would get the same answer. */
  onRefused(code: string, message: string): void;
  onStatusChange(status: NetStatus): void;
  /** Report queue and action results for moderators; a sanction notice for its target. */
  onModeration(message: Extract<ServerMessage, { t: 'mod-report' | 'mod-reports' | 'mod-result' | 'sanctioned' | 'struck' }>): void;
}

/**
 * Close codes that mean "do not come back". Reconnecting after a kick walked straight back into
 * the refusal six times with a backoff; after a ban, it asked a server that had already said no.
 */
const FINAL_CLOSE_CODES = new Set([4001, 4010, 4011, 4012]);
/** The code the server closes with when it cannot give this player a room (`gateway.ts`). */
const NO_ROOM = 4004;

export type NetStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface ConnectOptions {
  url: string;
  name: string;
  animalId: string;
  cosmetics: Record<string, string>;
  platform: Platform;
  token?: string;
  roomCode?: string;
  modeId?: string;
  /** Which map to play, honoured only when this connection creates the room. */
  levelId?: string;
  /** House rules for a private room. The server sanitises it; nothing here is trusted. */
  modeConfig?: unknown;
  /** What a new private room does differently. The same. */
  roomRules?: unknown;
  crossPlay: boolean;
}

/**
 * WebSocket client.
 *
 * Two channels over one socket: binary frames carry intents up and delta snapshots down, JSON
 * carries the control plane. Reconnection is automatic with backoff, because a dropped phone
 * connection mid-chase should rejoin, not end the session.
 */
export class NetClient {
  private socket: WebSocket | null = null;
  private slots = new SlotTable();
  private baseline = new Map<string, PlayerSnapshot>();
  /** Every loose body this connection has been told about — the codec sends only the ones that moved. */
  private bodies = new Map<number, EntitySnapshot>();
  private handlers: NetHandlers;
  private options: ConnectOptions | null = null;
  private status: NetStatus = 'idle';
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;
  /** The last thing the server said was wrong, which is why it closes when it does. */
  private lastError = { code: '', message: '' };
  private bytesIn = 0;
  private bytesOut = 0;
  private lastStatsAt = 0;
  private statsIn = 0;
  private statsOut = 0;

  constructor(handlers: NetHandlers) {
    this.handlers = handlers;
  }

  get currentStatus(): NetStatus {
    return this.status;
  }

  /** Bandwidth in bytes/second, refreshed once a second — surfaced in the debug overlay. */
  get bandwidth(): { in: number; out: number } {
    return { in: this.statsIn, out: this.statsOut };
  }

  connect(options: ConnectOptions): void {
    this.options = options;
    this.closedByUser = false;
    this.open();
  }

  private open(): void {
    const options = this.options;
    if (!options) return;
    this.setStatus(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const socket = new WebSocket(options.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.slots = new SlotTable();
    this.baseline.clear();
    this.bodies.clear();

    socket.addEventListener('open', () => {
      this.reconnectAttempts = 0;
      const hello: ClientHello = {
        t: 'hello',
        protocol: PROTOCOL_VERSION,
        name: options.name,
        animalId: options.animalId,
        cosmetics: options.cosmetics,
        platform: options.platform,
        crossPlay: options.crossPlay,
        ...(options.token ? { token: options.token } : {}),
        ...(options.roomCode ? { roomCode: options.roomCode } : {}),
        ...(options.modeId ? { modeId: options.modeId } : {}),
        ...(options.levelId ? { levelId: options.levelId } : {}),
        ...(options.modeConfig === undefined ? {} : { modeConfig: options.modeConfig }),
        ...(options.roomRules === undefined ? {} : { roomRules: options.roomRules }),
      };
      this.sendJson(hello);
      this.setStatus('connected');
    });

    socket.addEventListener('message', (event) => {
      // A socket this client has already replaced is not this client's any more; see 'close'.
      if (this.socket !== socket) return;
      if (event.data instanceof ArrayBuffer) {
        this.bytesIn += event.data.byteLength;
        this.handleBinary(new Uint8Array(event.data));
      } else {
        const text = String(event.data);
        this.bytesIn += text.length;
        this.handleJson(text);
      }
      this.updateStats();
    });

    socket.addEventListener('close', (event) => {
      /**
       * Only the current socket's close means anything. `disconnect()` followed at once by
       * `connect()` — a party member following their leader out of one room into the next — opens
       * the new socket before the old one's close event arrives, and that late event used to null
       * out the *new* socket (every later send silently dropped) and, since `connect` had reset
       * `closedByUser`, schedule a reconnect that opened a third socket beside the second.
       */
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.closedByUser) {
        this.setStatus('idle');
        return;
      }
      if (FINAL_CLOSE_CODES.has(event.code)) {
        this.setStatus('offline');
        return;
      }
      // A mistyped room code used to be sent again six times over twenty seconds, and then ended in a
      // practice round nobody had asked for, with nothing said at any point.
      if (event.code === NO_ROOM) {
        this.setStatus('idle');
        this.handlers.onRefused(this.lastError.code, this.lastError.message);
        return;
      }
      this.scheduleReconnect();
    });

    socket.addEventListener('error', () => {
      // 'close' always follows; reconnection is handled there.
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectAttempts++;
    if (this.reconnectAttempts > 6) {
      this.handlers.onError('unreachable', 'The server could not be reached, so this round is with bots. Leave it and press Play to try again.');
      this.setStatus('offline');
      return;
    }
    const delay = Math.min(8000, 400 * 2 ** (this.reconnectAttempts - 1));
    this.setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private handleBinary(data: Uint8Array): void {
    try {
      const decoded = decodeSnapshot(data, this.slots, this.baseline, this.bodies);
      for (const player of decoded.players) this.baseline.set(player.id, player);
      this.handlers.onSnapshot(decoded.tick, decoded.players, decoded.entities, decoded.ack);
    } catch {
      // A corrupt frame is dropped; the next full snapshot re-syncs the baseline.
    }
  }

  private handleJson(raw: string): void {
    const message = decodeJson<ServerMessage>(raw);
    if (!message) return;
    switch (message.t) {
      case 'welcome':
        this.applySlots(message.slots);
        this.handlers.onWelcome(message);
        break;
      case 'joined':
        this.slots.assign(message.player.id);
        this.handlers.onPlayerJoined(message.player);
        break;
      case 'left':
        this.slots.release(message.playerId);
        this.baseline.delete(message.playerId);
        this.handlers.onPlayerLeft(message.playerId);
        break;
      case 'events':
        this.handlers.onEvents(message.events);
        break;
      case 'mode':
        this.handlers.onModeState(message.state);
        break;
      case 'gear':
        this.handlers.onGear({
          cash: message.cash,
          slots: message.slots,
          selected: message.selected,
          charges: message.charges,
          shop: message.shop,
        });
        break;
      case 'results':
        this.handlers.onResults(message.result, message.rewards);
        break;
      case 'chat':
        this.handlers.onChat(message.playerId, message.name, message.text, message.channel ?? 'room');
        break;
      case 'chat-rejected':
        this.handlers.onChatRejected(message.message);
        break;
      case 'voice':
        this.handlers.onVoiceSignal(message.fromId, message.payload, message.kind);
        break;
      case 'room':
        this.handlers.onRoomState(message);
        break;
      case 'error':
        this.lastError = { code: message.code, message: message.message };
        this.handlers.onError(message.code, message.message);
        break;
      case 'mod-report':
      case 'mod-reports':
      case 'mod-result':
      case 'sanctioned':
      case 'struck':
        this.handlers.onModeration(message);
        break;
      default:
        break;
    }
  }

  /** Adopt the server's slot numbering verbatim: snapshots are addressed by slot. */
  private applySlots(entries: [string, number][]): void {
    this.slots = new SlotTable();
    for (const [id, slot] of entries) this.slots.setSlot(id, slot);
  }

  sendIntent(intent: InputIntent): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const bytes = encodeIntent(intent);
    this.bytesOut += bytes.byteLength;
    this.socket.send(bytes);
  }

  sendJson(message: ClientMessage): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const text = encodeJson(message);
    this.bytesOut += text.length;
    this.socket.send(text);
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.socket?.close(1000, 'client');
    this.socket = null;
    this.setStatus('idle');
  }

  private setStatus(status: NetStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatusChange(status);
  }

  private updateStats(): void {
    const now = Date.now();
    if (now - this.lastStatsAt < 1000) return;
    this.statsIn = this.bytesIn;
    this.statsOut = this.bytesOut;
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.lastStatsAt = now;
  }
}
