import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL = 'https://xyfxrhwqcrmjrbrnpzdm.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_FBZjcO0k-bDviasKAcrcGg_gktqeyT_';

export const WAAU_SIGNALING_CHANNEL = 'waau_signaling';

export type SignalingEventName =
  | 'call_signal'
  | 'call_delete'
  | 'chat_message'
  | 'file_chunk'
  | 'profile_presence';

export interface SignalingHandlers {
  onCallSignal?: (payload: Record<string, any>) => void;
  onCallDelete?: (payload: Record<string, any>) => void;
  onChatMessage?: (payload: Record<string, any>) => void;
  onFileChunk?: (payload: Record<string, any>) => void;
  onProfilePresence?: (payload: Record<string, any>) => void;
  onStatusChange?: (status: 'connected' | 'connecting' | 'disconnected') => void;
}

export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  realtime: {
    params: {
      eventsPerSecond: 20,
    },
  },
});

class SupabaseSignalingClient {
  private channel: RealtimeChannel | null = null;
  private handlers: SignalingHandlers = {};
  private isSubscribed = false;
  private isSubscribing = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingQueue: Array<{ event: SignalingEventName; payload: Record<string, any> }> = [];
  private activeEpoch = 0;
  private statusListeners: Set<(isOk: boolean, rawStatus: string) => void> = new Set();
  private lastChannelState: string = 'INIT';

  public getIsSubscribed(): boolean {
    return this.isSubscribed;
  }

  public getLastChannelState(): string {
    return this.lastChannelState;
  }

  public subscribeStatus(listener: (isOk: boolean, rawStatus: string) => void): () => void {
    this.statusListeners.add(listener);
    try {
      listener(this.isSubscribed, this.lastChannelState);
    } catch {}
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitChannelState(isOk: boolean, rawStatus: string): void {
    this.lastChannelState = rawStatus;
    this.statusListeners.forEach((cb) => {
      try {
        cb(isOk, rawStatus);
      } catch {}
    });
  }

  public setHandlers(handlers: SignalingHandlers): void {
    this.handlers = handlers;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(delayMs: number = 2000): void {
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.ensureSubscribed();
    }, delayMs);
  }

  private async flushPendingQueue(): Promise<void> {
    if (!this.channel || !this.isSubscribed || this.pendingQueue.length === 0) return;
    const queue = this.pendingQueue.splice(0, 50);
    for (const item of queue) {
      try {
        await this.channel.send({
          type: 'broadcast',
          event: item.event,
          payload: item.payload,
        });
      } catch (err) {
        console.info('Supabase broadcast queue retry skipped:', err);
      }
    }
  }

  public ensureSubscribed(handlersOverride?: SignalingHandlers): void {
    if (handlersOverride) {
      this.handlers = { ...this.handlers, ...handlersOverride };
    }
    if (this.channel && (this.isSubscribed || this.isSubscribing)) {
      return;
    }

    this.clearReconnectTimer();
    const myEpoch = ++this.activeEpoch;

    if (this.channel) {
      try {
        void supabase.removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }

    this.isSubscribed = false;
    this.isSubscribing = true;
    this.handlers.onStatusChange?.('connecting');

    const ch = supabase.channel(WAAU_SIGNALING_CHANNEL, {
      config: {
        broadcast: {
          self: false,
          ack: false,
        },
      },
    });

    ch.on('broadcast', { event: 'call_signal' }, ({ payload }) => {
      if (payload && typeof payload === 'object') {
        this.handlers.onCallSignal?.(payload as Record<string, any>);
      }
    });

    ch.on('broadcast', { event: 'call_delete' }, ({ payload }) => {
      if (payload && typeof payload === 'object') {
        this.handlers.onCallDelete?.(payload as Record<string, any>);
      }
    });

    ch.on('broadcast', { event: 'chat_message' }, ({ payload }) => {
      if (payload && typeof payload === 'object') {
        this.handlers.onChatMessage?.(payload as Record<string, any>);
      }
    });

    ch.on('broadcast', { event: 'file_chunk' }, ({ payload }) => {
      if (payload && typeof payload === 'object') {
        this.handlers.onFileChunk?.(payload as Record<string, any>);
      }
    });

    ch.on('broadcast', { event: 'profile_presence' }, ({ payload }) => {
      if (payload && typeof payload === 'object') {
        this.handlers.onProfilePresence?.(payload as Record<string, any>);
      }
    });

    this.channel = ch;

    ch.subscribe((status, err) => {
      if (this.activeEpoch !== myEpoch) return;
      if (status === 'SUBSCRIBED') {
        this.isSubscribed = true;
        this.isSubscribing = false;
        this.emitChannelState(true, 'SUBSCRIBED');
        this.handlers.onStatusChange?.('connected');
        void this.flushPendingQueue();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this.isSubscribed = false;
        this.isSubscribing = false;
        const errInfo = err ? `${status}: ${err.message || String(err)}` : status;
        this.emitChannelState(false, errInfo);
        this.handlers.onStatusChange?.('disconnected');
        this.scheduleReconnect(2000);
      }
    });
  }

  public async waitUntilReady(timeoutMs: number = 4000): Promise<boolean> {
    this.ensureSubscribed();
    if (this.isSubscribed && this.channel) return true;
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      if (this.isSubscribed && this.channel) return true;
      await new Promise((r) => setTimeout(r, 80));
    }
    return this.isSubscribed && Boolean(this.channel);
  }

  public async broadcast(
    event: SignalingEventName,
    payload: Record<string, any>,
    timeoutMs: number = 5000
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      this.ensureSubscribed();
      if (!this.isSubscribed) {
        const ready = await this.waitUntilReady(Math.min(3500, timeoutMs));
        if (!ready || !this.channel) {
          if (this.pendingQueue.length < 40) {
            this.pendingQueue.push({ event, payload });
          }
          return { ok: false, error: 'Channel Supabase belum tersambung.' };
        }
      }

      if (!this.channel) {
        return { ok: false, error: 'Channel Supabase tidak tersedia.' };
      }

      const result = await Promise.race([
        this.channel.send({
          type: 'broadcast',
          event,
          payload,
        }),
        new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeoutMs)),
      ]);

      if (result === 'ok') {
        return { ok: true };
      }
      if (result === 'timeout') {
        return { ok: false, error: 'Koneksi Supabase timeout.' };
      }
      return { ok: false, error: `Gagal kirim sinyal (${String(result)}).` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: msg };
    }
  }

  public reconnect(): void {
    this.clearReconnectTimer();
    this.isSubscribed = false;
    this.isSubscribing = false;
    this.emitChannelState(false, 'RECONNECTING');
    if (this.channel) {
      try {
        void supabase.removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
    this.ensureSubscribed();
  }

  public disconnect(): void {
    this.activeEpoch++;
    this.clearReconnectTimer();
    this.isSubscribed = false;
    this.isSubscribing = false;
    this.emitChannelState(false, 'DISCONNECTED');
    if (this.channel) {
      try {
        void supabase.removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
  }
}

export const supabaseSignaling = new SupabaseSignalingClient();
