import { createClient, RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

// Project ref whatsappau terverifikasi aktif: xyfxrhwqcrmjrbrnpzdm ("rn", bukan "m")
export const SUPABASE_URL = 'https://xyfxrhwqcrmjrbrnpzdm.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_FBZjcO0k-bDviasKAcrcGg_gktqeyT_';

export const WAAU_SIGNALING_CHANNEL = 'waau_signaling';
export const WAAU_PRESENCE_CHANNEL = 'waau_presence';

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
  private presenceChannel: RealtimeChannel | null = null;
  private presenceNrp: string = '';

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
    this.leavePresence();
  }

  public joinPresence(
    myNrp: string,
    onSync: (onlineMap: Record<string, boolean>) => void
  ): void {
    const cleanNrp = String(myNrp || '').replace(/\D/g, '').slice(0, 6);
    if (cleanNrp.length !== 6) return;
    if (this.presenceChannel && this.presenceNrp === cleanNrp) return;

    this.leavePresence();
    this.presenceNrp = cleanNrp;

    try {
      const ch = supabase.channel(WAAU_PRESENCE_CHANNEL, {
        config: {
          presence: { key: cleanNrp },
        },
      });

      const emitPresence = () => {
        try {
          const state = ch.presenceState() || {};
          const map: Record<string, boolean> = {};
          for (const key of Object.keys(state)) {
            const k = String(key || '').replace(/\D/g, '').slice(0, 6);
            if (k.length === 6 && Array.isArray((state as any)[key]) && (state as any)[key].length > 0) {
              map[k] = true;
            }
          }
          onSync(map);
        } catch {}
      };

      ch.on('presence', { event: 'sync' }, emitPresence);
      ch.on('presence', { event: 'join' }, emitPresence);
      ch.on('presence', { event: 'leave' }, emitPresence);

      this.presenceChannel = ch;
      ch.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          try {
            await ch.track({ nrp: cleanNrp, online_at: Date.now() });
          } catch {}
        }
      });
    } catch {}
  }

  public leavePresence(): void {
    this.presenceNrp = '';
    if (this.presenceChannel) {
      try {
        void this.presenceChannel.untrack();
      } catch {}
      try {
        void supabase.removeChannel(this.presenceChannel);
      } catch {}
      this.presenceChannel = null;
    }
  }

  public async insertPendingMessage(row: {
    id: string;
    msg_id: string;
    packet_type: string;
    from_nrp: string;
    to_nrp: string;
    group_id?: string;
    payload: Record<string, any>;
    created_at: number;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const cleanId = String(row.id || '').trim().slice(0, 140);
      const cleanFrom = String(row.from_nrp || '').replace(/\D/g, '').slice(0, 6);
      const cleanTo = String(row.to_nrp || '').replace(/\D/g, '').slice(0, 6);
      const cleanGroupId = String(row.group_id || row.payload?.groupId || row.payload?.group_id || '').trim();
      if (!cleanId || cleanFrom.length !== 6 || cleanTo.length !== 6) {
        return { ok: false, error: 'Parameter pesan Supabase tidak valid.' };
      }

      const record = {
        id: cleanId,
        msg_id: String(row.msg_id || cleanId).slice(0, 140),
        packet_type: String(row.packet_type || 'WAU_CHAT').slice(0, 32),
        from_nrp: cleanFrom,
        to_nrp: cleanTo,
        ...(cleanGroupId ? { group_id: cleanGroupId } : {}),
        payload: row.payload,
        created_at:
          typeof row.created_at === 'number' && Number.isFinite(row.created_at)
            ? Math.trunc(row.created_at)
            : Date.now(),
      };

      let { error } = await supabase.from('messages').insert(record);
      if (error && /column "group_id" of relation/i.test(error.message || '')) {
        const fallbackRecord = { ...record };
        delete (fallbackRecord as any).group_id;
        const retryRes = await supabase.from('messages').insert(fallbackRecord);
        error = retryRes.error;
      }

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

      // 1. Tarik pesan pribadi yang ditujukan langsung ke to_nrp
      const directPromise = supabase
        .from('messages')
        .select('*')
        .eq('to_nrp', cleanTo)
        .order('created_at', { ascending: true });

      // 2. Tarik pesan grup yang ditujukan ke grup-grup tempat to_nrp menjadi anggota
      const groupMembershipsPromise = supabase
        .from('group_members')
        .select('group_id')
        .eq('nrp', cleanTo);

      const [directRes, membershipsRes] = await Promise.all([directPromise, groupMembershipsPromise]);
      const directRows = Array.isArray(directRes.data) ? directRes.data : [];

      const groupIds = Array.from(
        new Set(
          (Array.isArray(membershipsRes.data) ? membershipsRes.data : [])
            .map((m: any) => String(m?.group_id ?? m?.groupId ?? '').trim())
            .filter(Boolean)
        )
      );

      let groupRows: any[] = [];
      if (groupIds.length > 0) {
        // Ambil pesan grup berdasarkan payload->>groupId atau to_nrp berawalan group-
        const gRes = await supabase
          .from('messages')
          .select('*')
          .in('to_nrp', groupIds)
          .order('created_at', { ascending: true });
        if (Array.isArray(gRes.data)) {
          groupRows = gRes.data;
        }

        // Juga cek payload->>groupId
        const altGRes = await supabase
          .from('messages')
          .select('*')
          .filter('payload->>groupId', 'in', `(${groupIds.join(',')})`)
          .order('created_at', { ascending: true });
        if (Array.isArray(altGRes.data)) {
          groupRows = [...groupRows, ...altGRes.data];
        }
      }

      const combined = new Map<string, any>();
      for (const r of [...directRows, ...groupRows]) {
        if (r && r.id) {
          // Jangan sertakan pesan yang dikirim sendiri oleh to_nrp di inbox
          if (String(r.from_nrp || '').replace(/\D/g, '') === cleanTo) continue;
          combined.set(r.id, r);
        }
      }

      const sorted = Array.from(combined.values()).sort(
        (a, b) => Number(a.created_at || 0) - Number(b.created_at || 0)
      );

      return sorted as Array<{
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

  private normalizeGroupMemberRow(row: any): GroupMemberRow | null {
    if (!row || typeof row !== 'object') return null;
    const rawNrp = row.nrp ?? row.member_nrp ?? row.user_nrp ?? row.user_id ?? '';
    const nrp = String(rawNrp).replace(/\D/g, '').slice(0, 6);
    if (nrp.length !== 6) return null;
    const rawName = String(row.member_name ?? row.name ?? row.display_name ?? '').trim();
    const role = row.role ? String(row.role).trim() : 'member';
    const rank = row.rank ? String(row.rank).trim() : undefined;
    const unit = row.unit ? String(row.unit).trim() : undefined;
    const groupId = String(row.group_id ?? row.groupId ?? '').trim();
    return {
      groupId,
      nrp,
      name: rawName || `Prajurit (${nrp})`,
      role,
      rank,
      unit,
    };
  }

  public async createGroupInSupabase(params: {
    id: string;
    name: string;
    createdBy: string;
    members: Array<{ nrp: string; name?: string; role?: string; rank?: string; unit?: string }>;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const groupId = String(params.id || '').trim();
      const groupName = String(params.name || '').trim();
      const creatorNrp = String(params.createdBy || '').replace(/\D/g, '').slice(0, 6);
      if (!groupId || !groupName || creatorNrp.length !== 6) {
        return { ok: false, error: 'Data grup tidak valid (id/nama/NRP pembuat kosong).' };
      }

      const now = Date.now();
      // 1. Upsert ke public.groups (kolom: id, name, created_by, created_at, updated_at)
      let { error: groupErr } = await supabase
        .from('groups')
        .upsert(
          {
            id: groupId,
            name: groupName,
            created_by: creatorNrp,
            created_at: now,
            updated_at: now,
          },
          { onConflict: 'id' }
        );

      if (groupErr && /column|schema cache/i.test(groupErr.message || '')) {
        const retryNoUpdated = await supabase
          .from('groups')
          .upsert(
            {
              id: groupId,
              name: groupName,
              created_by: creatorNrp,
              created_at: now,
            },
            { onConflict: 'id' }
          );
        groupErr = retryNoUpdated.error;
        if (groupErr && /column|schema cache/i.test(groupErr.message || '')) {
          const retryIso = await supabase
            .from('groups')
            .upsert(
              {
                id: groupId,
                name: groupName,
                created_by: creatorNrp,
                created_at: new Date(now).toISOString(),
                updated_at: new Date(now).toISOString(),
              },
              { onConflict: 'id' }
            );
          groupErr = retryIso.error;
        }
      }

      if (groupErr) {
        console.warn('Supabase groups UPSERT error:', groupErr.message);
        return { ok: false, error: groupErr.message };
      }

      // 2. Upsert ke public.group_members (kolom: group_id, nrp, role, joined_at)
      const uniqueMembers = new Map<string, { nrp: string; name?: string; role: string }>();
      for (const m of params.members) {
        const cleanNrp = String(m.nrp || '').replace(/\D/g, '').slice(0, 6);
        if (cleanNrp.length !== 6) continue;
        uniqueMembers.set(cleanNrp, {
          nrp: cleanNrp,
          name: m.name,
          role: m.role || (cleanNrp === creatorNrp ? 'admin' : 'member'),
        });
      }

      const exactRows = Array.from(uniqueMembers.values()).map((m) => ({
        group_id: groupId,
        nrp: m.nrp,
        role: m.role,
        joined_at: now,
      }));

      if (exactRows.length > 0) {
        let { error: memberErr } = await supabase
          .from('group_members')
          .upsert(exactRows, { onConflict: 'group_id,nrp' });

        if (memberErr && /column|schema cache/i.test(memberErr.message || '')) {
          const legacyRows = Array.from(uniqueMembers.values()).map((m) => ({
            group_id: groupId,
            member_nrp: m.nrp,
            member_name: m.name || `Prajurit (${m.nrp})`,
          }));
          const retryLegacy = await supabase
            .from('group_members')
            .upsert(legacyRows, { onConflict: 'group_id,member_nrp' });
          memberErr = retryLegacy.error;
        } else if (memberErr && /there is no unique|on conflict/i.test(memberErr.message || '')) {
          const insertRes = await supabase.from('group_members').insert(exactRows);
          memberErr =
            insertRes.error && !/duplicate|23505/i.test(insertRes.error.message || '')
              ? insertRes.error
              : null;
        }

        if (memberErr) {
          console.warn('Supabase group_members UPSERT error:', memberErr.message);
          return { ok: false, error: memberErr.message };
        }
      }

      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Supabase createGroupInSupabase exception:', msg);
      return { ok: false, error: msg };
    }
  }

  public async updateGroupNameInSupabase(
    groupId: string,
    newName: string,
    createdBy?: string
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const cleanId = String(groupId || '').trim();
      const cleanName = String(newName || '').trim();
      const cleanCreator = String(createdBy || '').replace(/\D/g, '').slice(0, 6);
      if (!cleanId || !cleanName) {
        return { ok: false, error: 'ID grup atau nama grup tidak boleh kosong.' };
      }

      const now = Date.now();
      let { error } = await supabase
        .from('groups')
        .upsert(
          {
            id: cleanId,
            name: cleanName,
            ...(cleanCreator.length === 6 ? { created_by: cleanCreator } : {}),
            updated_at: now,
          },
          { onConflict: 'id' }
        );

      if (error && /column|schema cache/i.test(error.message || '')) {
        const retryUpdate = await supabase
          .from('groups')
          .update({ name: cleanName })
          .eq('id', cleanId);
        error = retryUpdate.error;
      }

      if (error) {
        console.warn('Supabase groups rename error:', error.message);
        return { ok: false, error: error.message };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Supabase updateGroupNameInSupabase exception:', msg);
      return { ok: false, error: msg };
    }
  }

  public async fetchGroupMembers(groupId: string): Promise<GroupMemberRow[]> {
    try {
      const cleanId = String(groupId || '').trim();
      if (!cleanId) return [];

      const { data, error } = await supabase
        .from('group_members')
        .select('*')
        .eq('group_id', cleanId);

      if (error || !Array.isArray(data)) {
        if (error) console.info('Supabase fetchGroupMembers skipped:', error.message);
        return [];
      }

      const dedup = new Map<string, GroupMemberRow>();
      for (const raw of data) {
        const parsed = this.normalizeGroupMemberRow(raw);
        if (parsed) {
          dedup.set(parsed.nrp, parsed);
        }
      }
      return Array.from(dedup.values());
    } catch (err) {
      console.info('Supabase fetchGroupMembers exception:', err);
      return [];
    }
  }

  public async fetchUserGroups(myNrp: string): Promise<GroupSummary[]> {
    try {
      const cleanNrp = String(myNrp || '').replace(/\D/g, '').slice(0, 6);
      if (cleanNrp.length !== 6) return [];

      let { data, error } = await supabase
        .from('group_members')
        .select('*')
        .eq('nrp', cleanNrp);

      if (error && /column|schema cache/i.test(error.message || '')) {
        const retryAlt = await supabase
          .from('group_members')
          .select('*')
          .eq('member_nrp', cleanNrp);
        data = retryAlt.data;
        error = retryAlt.error;
      }

      if (error) {
        console.info('Supabase fetchUserGroups memberships skipped:', error.message);
        return [];
      }
      const myMemberships = Array.isArray(data) ? data : [];
      const groupIds = Array.from(
        new Set(
          myMemberships
            .map((r) => String(r?.group_id ?? r?.groupId ?? '').trim())
            .filter(Boolean)
        )
      );
      if (groupIds.length === 0) return [];

      const [groupsRes, allMembersRes] = await Promise.all([
        supabase.from('groups').select('*').in('id', groupIds),
        supabase.from('group_members').select('*').in('group_id', groupIds),
      ]);

      const groupRows = Array.isArray(groupsRes.data) ? groupsRes.data : [];
      const allMemberRows = Array.isArray(allMembersRes.data) ? allMembersRes.data : [];

      const membersByGroup = new Map<string, Map<string, GroupMemberRow>>();
      for (const raw of allMemberRows) {
        const parsed = this.normalizeGroupMemberRow(raw);
        if (!parsed || !parsed.groupId) continue;
        if (!membersByGroup.has(parsed.groupId)) {
          membersByGroup.set(parsed.groupId, new Map());
        }
        membersByGroup.get(parsed.groupId)!.set(parsed.nrp, parsed);
      }

      const groupMap = new Map<string, any>();
      for (const g of groupRows) {
        if (g && g.id) groupMap.set(String(g.id), g);
      }

      return groupIds.map((gid) => {
        const gRow = groupMap.get(gid);
        const members = Array.from(membersByGroup.get(gid)?.values() || []);
        const rawCreatedAt = gRow?.created_at;
        const createdAt =
          typeof rawCreatedAt === 'number'
            ? rawCreatedAt
            : typeof rawCreatedAt === 'string'
              ? Date.parse(rawCreatedAt) || Date.now()
              : Date.now();
        const rawUpdatedAt = gRow?.updated_at;
        const updatedAt =
          typeof rawUpdatedAt === 'number'
            ? rawUpdatedAt
            : typeof rawUpdatedAt === 'string'
              ? Date.parse(rawUpdatedAt) || createdAt
              : createdAt;
        return {
          id: gid,
          name: String(gRow?.name || gid).trim(),
          createdBy: String(gRow?.created_by || '').replace(/\D/g, '').slice(0, 6),
          createdAt,
          updatedAt,
          members,
        };
      });
    } catch (err) {
      console.info('Supabase fetchUserGroups exception:', err);
      return [];
    }
  }

  public async upsertContact(params: {
    nrp: string;
    name: string;
    updatedAt?: number;
  }): Promise<{ ok: boolean; error?: string; contact?: SupabaseContactRow }> {
    try {
      const cleanNrp = String(params.nrp || '').replace(/\D/g, '').slice(0, 6);
      const cleanName = String(params.name || '').trim();
      if (cleanNrp.length !== 6) {
        return { ok: false, error: 'NRP harus tepat 6 digit angka.' };
      }
      if (!cleanName) {
        return { ok: false, error: 'Nama kontak tidak boleh kosong.' };
      }

      const now =
        typeof params.updatedAt === 'number' && Number.isFinite(params.updatedAt)
          ? Math.trunc(params.updatedAt)
          : Date.now();

      let { error } = await supabase
        .from('contacts')
        .upsert(
          {
            nrp: cleanNrp,
            name: cleanName,
            updated_at: now,
          },
          { onConflict: 'nrp' }
        );

      if (error && /timestamp|date\/time|out of range|invalid input syntax/i.test(error.message || '')) {
        const retryIso = await supabase
          .from('contacts')
          .upsert(
            {
              nrp: cleanNrp,
              name: cleanName,
              updated_at: new Date(now).toISOString(),
            },
            { onConflict: 'nrp' }
          );
        error = retryIso.error;
      } else if (error && /column "updated_at"|schema cache/i.test(error.message || '')) {
        const retryNoTs = await supabase
          .from('contacts')
          .upsert(
            {
              nrp: cleanNrp,
              name: cleanName,
            },
            { onConflict: 'nrp' }
          );
        error = retryNoTs.error;
      }

      if (error) {
        console.warn('Supabase contacts UPSERT error:', error.message);
        return { ok: false, error: error.message };
      }

      return {
        ok: true,
        contact: { nrp: cleanNrp, name: cleanName, updated_at: now },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Supabase contacts UPSERT exception:', msg);
      return { ok: false, error: msg };
    }
  }

  public async fetchContacts(): Promise<{
    ok: boolean;
    error?: string;
    contacts: SupabaseContactRow[];
  }> {
    try {
      const pageSize = 1000;
      let offset = 0;
      const allRows: SupabaseContactRow[] = [];

      while (offset < 20000) {
        const { data, error } = await supabase
          .from('contacts')
          .select('nrp, name, updated_at')
          .order('name', { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) {
          console.warn('Supabase contacts SELECT error:', error.message);
          return { ok: false, error: error.message, contacts: [] };
        }

        const rows = Array.isArray(data) ? data : [];
        for (const r of rows) {
          const cleanNrp = String((r as any)?.nrp || '').replace(/\D/g, '').slice(0, 6);
          const cleanName = String((r as any)?.name || '').trim();
          if (cleanNrp.length !== 6 || !cleanName) continue;
          const rawTs = (r as any)?.updated_at;
          const updated_at =
            typeof rawTs === 'number' && Number.isFinite(rawTs)
              ? rawTs
              : typeof rawTs === 'string'
                ? Date.parse(rawTs) || 0
                : 0;
          allRows.push({ nrp: cleanNrp, name: cleanName, updated_at });
        }

        if (rows.length < pageSize) break;
        offset += pageSize;
      }

      return { ok: true, contacts: allRows };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Supabase contacts SELECT exception:', msg);
      return { ok: false, error: msg, contacts: [] };
    }
  }

  public async fetchDeviceTokensSummary(): Promise<DeviceTokenSummary[]> {
    try {
      const pageSize = 1000;
      let offset = 0;
      const results: DeviceTokenSummary[] = [];

      while (offset < 20000) {
        const { data, error } = await supabase
          .from('device_tokens')
          .select('nrp, updated_at')
          .range(offset, offset + pageSize - 1);

        if (error) {
          console.info('Supabase device_tokens summary skipped:', error.message);
          return results;
        }

        const rows = Array.isArray(data) ? data : [];
        for (const r of rows) {
          const cleanNrp = String((r as any)?.nrp || '').replace(/\D/g, '').slice(0, 6);
          if (cleanNrp.length !== 6) continue;
          const rawTs = (r as any)?.updated_at;
          const updated_at =
            typeof rawTs === 'number' && Number.isFinite(rawTs)
              ? rawTs
              : typeof rawTs === 'string'
                ? Date.parse(rawTs) || 0
                : 0;
          results.push({ nrp: cleanNrp, updated_at });
        }

        if (rows.length < pageSize) break;
        offset += pageSize;
      }

      return results;
    } catch {
      return [];
    }
  }

  public async fetchLatestAppVersion(): Promise<AppVersionInfo | null> {
    try {
      const { data, error } = await supabase
        .from('app_version')
        .select('latest_version, download_url')
        .limit(1);

      if (error || !Array.isArray(data) || data.length === 0) {
        return null;
      }

      const row = data[0] as any;
      const latest_version = String(row?.latest_version || '').trim();
      const download_url = String(row?.download_url || '').trim();
      if (!latest_version || !download_url) return null;
      return { latest_version, download_url };
    } catch {
      return null;
    }
  }
}

export interface DeviceTokenSummary {
  nrp: string;
  updated_at: number;
}

export interface AppVersionInfo {
  latest_version: string;
  download_url: string;
}

export interface SupabaseContactRow {
  nrp: string;
  name: string;
  updated_at?: number;
}

export interface GroupMemberRow {
  groupId: string;
  nrp: string;
  name: string;
  role?: string;
  rank?: string;
  unit?: string;
}

export interface GroupSummary {
  id: string;
  name: string;
  createdBy: string;
  createdAt: number;
  updatedAt?: number;
  members: GroupMemberRow[];
}

export const supabaseSignaling = new SupabaseSignalingClient();
