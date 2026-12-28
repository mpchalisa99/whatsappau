import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

// Project ref whatsappau terverifikasi aktif: xyfxrhwqcrmjrbrnpzdm ("rn", bukan "m")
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
    heartbeatIntervalMs: 25000,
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
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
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

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.isSubscribed || !this.channel) return;
      try {
        void supabase.realtime.sendHeartbeat();
        void this.channel.send({
          type: 'broadcast',
          event: 'heartbeat',
          payload: { ts: Date.now() },
        });
      } catch {
        this.isSubscribed = false;
        this.scheduleReconnect(5000);
      }
    }, 25000);
  }

  private scheduleReconnect(delayMs: number = 5000): void {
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
        this.startHeartbeat();
        this.emitChannelState(true, 'SUBSCRIBED');
        this.handlers.onStatusChange?.('connected');
        void this.flushPendingQueue();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this.stopHeartbeat();
        this.isSubscribed = false;
        this.isSubscribing = false;
        const errInfo = err ? `${status}: ${err.message || String(err)}` : status;
        this.emitChannelState(false, errInfo);
        this.handlers.onStatusChange?.('disconnected');
        this.scheduleReconnect(5000);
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
    this.stopHeartbeat();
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
    this.stopHeartbeat();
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

  public async insertPendingMessage(row: {
    id: string;
    msg_id: string;
    packet_type: string;
    from_nrp: string;
    to_nrp: string;
    payload: Record<string, any>;
    created_at: number;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const cleanId = String(row.id || '').trim().slice(0, 140);
      const cleanFrom = String(row.from_nrp || '').replace(/\D/g, '').slice(0, 6);
      const cleanTo = String(row.to_nrp || '').replace(/\D/g, '').slice(0, 6);
      if (!cleanId || cleanFrom.length !== 6 || cleanTo.length !== 6) {
        return { ok: false, error: 'Parameter pesan Supabase tidak valid.' };
      }

      const record = {
        id: cleanId,
        msg_id: String(row.msg_id || cleanId).slice(0, 140),
        packet_type: String(row.packet_type || 'WAU_CHAT').slice(0, 32),
        from_nrp: cleanFrom,
        to_nrp: cleanTo,
        payload: row.payload,
        created_at:
          typeof row.created_at === 'number' && Number.isFinite(row.created_at)
            ? Math.trunc(row.created_at)
            : Date.now(),
      };

      const { error } = await supabase.from('messages').insert(record);

      if (error) {
        if (error.code === '23505') {
          return { ok: true };
        }
        const errMsg = error.message || 'Gagal menyimpan pesan ke tabel messages.';
        console.warn('Supabase messages INSERT error:', errMsg);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('waau-supabase-error', {
              detail: { op: 'INSERT', message: errMsg, code: error.code || '' },
            })
          );
        }
        return { ok: false, error: errMsg };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Supabase messages INSERT exception:', msg);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('waau-supabase-error', {
            detail: { op: 'INSERT', message: msg, code: 'EXCEPTION' },
          })
        );
      }
      return { ok: false, error: msg };
    }
  }

  public async savePendingMessage(row: {
    id: string;
    msg_id: string;
    packet_type: string;
    from_nrp: string;
    to_nrp: string;
    payload: Record<string, any>;
    created_at: number;
  }): Promise<{ ok: boolean; error?: string }> {
    return this.insertPendingMessage(row);
  }

  public async fetchPendingMessages(toNrp: string): Promise<
    Array<{
      id: string;
      msg_id: string;
      packet_type: string;
      from_nrp: string;
      to_nrp: string;
      payload: Record<string, any>;
      created_at: number;
    }>
  > {
    try {
      const cleanTo = String(toNrp || '').replace(/\D/g, '').slice(0, 6);
      if (cleanTo.length !== 6) return [];

      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('to_nrp', cleanTo)
        .order('created_at', { ascending: true });

      if (error) {
        console.warn('Supabase messages SELECT error:', error.message);
        return [];
      }
      if (!Array.isArray(data)) {
        return [];
      }
      return data as Array<{
        id: string;
        msg_id: string;
        packet_type: string;
        from_nrp: string;
        to_nrp: string;
        payload: Record<string, any>;
        created_at: number;
      }>;
    } catch (err) {
      console.warn('Supabase messages SELECT exception:', err);
      return [];
    }
  }

  public async deletePendingMessage(id: string): Promise<void> {
    try {
      const cleanId = String(id || '').trim();
      if (!cleanId) return;
      const { error } = await supabase.from('messages').delete().eq('id', cleanId);
      if (error) {
        console.warn('Supabase messages DELETE error:', error.message);
      }
    } catch {}
  }

  public async deletePendingMessages(ids: string[]): Promise<void> {
    try {
      const cleanIds = ids.map((id) => String(id || '').trim()).filter(Boolean);
      if (cleanIds.length === 0) return;
      for (let i = 0; i < cleanIds.length; i += 100) {
        const batch = cleanIds.slice(i, i + 100);
        await supabase.from('messages').delete().in('id', batch);
      }
    } catch {}
  }

  public async upsertDeviceToken(
    nrp: string,
    fcmToken: string
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const cleanNrp = String(nrp || '').replace(/\D/g, '').slice(0, 6);
      const cleanToken = String(fcmToken || '').trim().slice(0, 512);
      if (cleanNrp.length !== 6 || !cleanToken) {
        return { ok: false, error: 'Parameter device_tokens tidak valid.' };
      }

      const { error } = await supabase
        .from('device_tokens')
        .upsert(
          {
            nrp: cleanNrp,
            fcm_token: cleanToken,
            updated_at: Date.now(),
          },
          { onConflict: 'nrp' }
        );

      if (error) {
        console.info('Supabase device_tokens UPSERT skipped:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.info('Supabase device_tokens UPSERT exception:', msg);
      return { ok: false, error: msg };
    }
  }

  public async fetchDeviceToken(nrp: string): Promise<string | null> {
    try {
      const cleanNrp = String(nrp || '').replace(/\D/g, '').slice(0, 6);
      if (cleanNrp.length !== 6) return null;

      const { data, error } = await supabase
        .from('device_tokens')
        .select('fcm_token')
        .eq('nrp', cleanNrp)
        .maybeSingle();

      if (error || !data || typeof (data as any).fcm_token !== 'string') {
        return null;
      }
      const token = (data as any).fcm_token.trim();
      return token || null;
    } catch {
      return null;
    }
  }

  public async invokeSendFcm(payload: {
    to_nrp: string;
    type: 'CALL' | 'CHAT';
    title?: string;
    body?: string;
    data?: Record<string, any>;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const cleanTo = String(payload.to_nrp || '').replace(/\D/g, '').slice(0, 6);
      if (cleanTo.length !== 6) {
        return { ok: false, error: 'to_nrp tidak valid.' };
      }

      const { data, error } = await supabase.functions.invoke('send-fcm', {
        body: {
          to_nrp: cleanTo,
          type: payload.type,
          title: payload.title || '',
          body: payload.body || '',
          data: payload.data || {},
        },
      });

      if (error) {
        console.info('send-fcm invoke skipped:', error.message);
        return { ok: false, error: error.message };
      }
      if (data && typeof data === 'object' && (data as any).ok === false) {
        return { ok: false, error: String((data as any).error || (data as any).reason || '') };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.info('send-fcm invoke exception:', msg);
      return { ok: false, error: msg };
    }
  }
}

export const supabaseSignaling = new SupabaseSignalingClient();
