import React, { useState } from 'react';
import { CallRecord, UserProfile } from '../types';
import { ProfilePreviewTarget } from './ProfilePreviewModal';
import { Phone, Video, ArrowDownLeft, ArrowUpRight, PhoneMissed, Plus, Trash2, MessageSquare, X } from 'lucide-react';

interface CallsTabProps {
  calls: CallRecord[];
  contacts?: UserProfile[];
  externalSearchQuery?: string;
  darkMode: boolean;
  onStartCall: (peerId: string, name: string, type: 'voice' | 'video') => void;
  onOpenNewCall: () => void;
  onClearCalls?: () => void;
  onPreviewProfile?: (target: ProfilePreviewTarget) => void;
  onOpenChat?: (peerId: string, name: string) => void;
}

export const CallsTab: React.FC<CallsTabProps> = ({
  calls,
  contacts = [],
  externalSearchQuery = '',
  darkMode,
  onStartCall,
  onOpenNewCall,
  onClearCalls,
  onPreviewProfile,
  onOpenChat,
}) => {
  const [filter, setFilter] = useState<'all' | 'incoming' | 'outgoing' | 'missed'>('all');
  const [selectedCallDetail, setSelectedCallDetail] = useState<{
    call: CallRecord;
    displayName: string;
    avatarSrc: string;
    unit?: string;
    isMissed: boolean;
    durationStr: string | null;
    dirLabel: string;
  } | null>(null);
  const q = externalSearchQuery.trim().toLowerCase();

  const sortedCalls = [...calls]
    .sort((a, b) => b.timestamp - a.timestamp)
    .filter((call) => {
      if (q && !call.name.toLowerCase().includes(q) && !call.peerId.toLowerCase().includes(q)) {
        return false;
      }
      const isMissed = call.direction === 'missed' || call.status === 'missed' || call.status === 'rejected';
      if (filter === 'missed') return isMissed;
      if (filter === 'incoming') return call.direction === 'incoming' && !isMissed;
      if (filter === 'outgoing') return call.direction === 'outgoing';
      return true;
    });

  const formatCallTime = (ts: number) => {
    const d = new Date(ts);
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '.');
    if (d.toDateString() === now.toDateString()) {
      return `Hari ini, ${timeStr}`;
    }
    if (d.toDateString() === yesterday.toDateString()) {
      return `Kemarin, ${timeStr}`;
    }
    return `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })}, ${timeStr}`;
  };

  const formatDurationStr = (call: CallRecord) => {
    if (call.duration) return call.duration;
    if (typeof call.durationSec === 'number' && call.durationSec > 0) {
      const m = Math.floor(call.durationSec / 60).toString().padStart(2, '0');
      const s = (call.durationSec % 60).toString().padStart(2, '0');
      return `${m}:${s}`;
    }
    return null;
  };

  const getDirectionLabel = (call: CallRecord, isMissed: boolean) => {
    if (isMissed) return 'Panggilan Tak Terjawab';
    if (call.direction === 'outgoing') return 'Panggilan Keluar';
    return 'Panggilan Masuk';
  };

  const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      {/* Top Action + Filter Controls */}
      <div className={`px-4 pt-3 pb-2 border-b ${darkMode ? 'bg-[#111B21] border-[#222D34]' : 'bg-white border-gray-100'}`}>
        <button
          type="button"
          onClick={onOpenNewCall}
          className={`w-full flex items-center gap-3.5 p-2.5 rounded-xl transition-colors mb-2.5 text-left ${
            darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
          }`}
        >
          <div className="w-11 h-11 rounded-full bg-[#00A884] text-white flex items-center justify-center shadow-md flex-shrink-0">
            <Plus className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className={`text-[15px] font-semibold ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
              Buat panggilan baru
            </h3>
            <p className="text-xs text-gray-400 truncate">Hubungi prajurit via NRP P2P terenkripsi</p>
          </div>
        </button>

        {/* Call History Filter */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
            {[
              { id: 'all', label: 'Semua' },
              { id: 'incoming', label: 'Masuk' },
              { id: 'outgoing', label: 'Keluar' },
              { id: 'missed', label: 'Tak Terjawab' },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id as 'all' | 'incoming' | 'outgoing' | 'missed')}
                className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  filter === chip.id
                    ? 'bg-[#005C4B] text-white dark:bg-[#00A884]'
                    : darkMode
                    ? 'bg-[#202C33] text-gray-300 hover:bg-[#2A3942]'
                    : 'bg-[#F0F2F5] text-gray-700 hover:bg-gray-200'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {calls.length > 0 && onClearCalls && (
            <button
              type="button"
              onClick={onClearCalls}
              className="p-2 text-gray-400 hover:text-red-400 transition-colors flex-shrink-0"
              title="Hapus Riwayat Panggilan"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Call List */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-2">
        <div className="px-2 mb-1.5">
          <span className={`text-xs font-semibold tracking-wide ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
            Terbaru
          </span>
        </div>

        {sortedCalls.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-56 text-gray-400 text-sm text-center px-4">
            <Phone className="w-12 h-12 text-gray-300 dark:text-gray-700 mb-2" />
            <p>Belum ada riwayat panggilan.</p>
            <p className="text-xs mt-1">Riwayat panggilan masuk, keluar, dan tak terjawab akan muncul di sini.</p>
          </div>
        ) : (
          <div className="space-y-1 pb-28">
            {sortedCalls.map((call) => {
              const isMissed = call.direction === 'missed' || call.status === 'missed' || call.status === 'rejected';
              const contactMatch = contacts.find((c) => c.id === call.peerId);
              const avatarSrc = contactMatch?.avatar || call.avatar;
              const displayName = contactMatch?.name || call.name;
              const durationStr = formatDurationStr(call);
              const dirLabel = getDirectionLabel(call, isMissed);

              return (
                <div
                  key={call.id}
                  onClick={() =>
                    setSelectedCallDetail({
                      call,
                      displayName,
                      avatarSrc,
                      unit: contactMatch?.unit,
                      isMissed,
                      durationStr,
                      dirLabel,
                    })
                  }
                  className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-colors min-h-[68px] ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onPreviewProfile) {
                          onPreviewProfile({
                            id: call.peerId,
                            nrp: call.peerId,
                            name: displayName,
                            avatar: avatarSrc,
                            rank: contactMatch?.rank || call.rank,
                            unit: contactMatch?.unit,
                            isOnline: contactMatch?.isOnline,
                          });
                        } else {
                          setSelectedCallDetail({
                            call,
                            displayName,
                            avatarSrc,
                            unit: contactMatch?.unit,
                            isMissed,
                            durationStr,
                            dirLabel,
                          });
                        }
                      }}
                      className="flex-shrink-0 rounded-full focus:outline-none cursor-pointer"
                      title="Lihat profil"
                    >
                      {avatarSrc ? (
                        <img
                          src={avatarSrc}
                          alt={displayName}
                          className="w-12 h-12 rounded-full object-cover border border-gray-200 dark:border-gray-700"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-lg">
                          {getInitial(displayName)}
                        </div>
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <h4
                        className={`text-[15px] font-semibold truncate ${
                          isMissed
                            ? 'text-[#F15C6D]'
                            : darkMode
                            ? 'text-[#E9EDEF]'
                            : 'text-[#111B21]'
                        }`}
                      >
                        {displayName}
                        <span className="text-[11px] font-mono font-normal text-gray-400 ml-1.5 tabular-nums">
                          ({call.peerId})
                        </span>
                      </h4>

                      <div className="flex items-center gap-1.5 text-xs mt-0.5">
                        {call.direction === 'outgoing' ? (
                          <ArrowUpRight className="w-3.5 h-3.5 text-[#25D366] flex-shrink-0" />
                        ) : isMissed ? (
                          <PhoneMissed className="w-3.5 h-3.5 text-[#F15C6D] flex-shrink-0" />
                        ) : (
                          <ArrowDownLeft className="w-3.5 h-3.5 text-[#25D366] flex-shrink-0" />
                        )}
                        <span className={`font-medium ${isMissed ? 'text-[#F15C6D]' : 'text-gray-300'}`}>
                          {dirLabel}
                        </span>
                        <span className="text-gray-500" aria-hidden="true">·</span>
                        <span className="text-gray-400 truncate tabular-nums">
                          {formatCallTime(call.timestamp)}
                          {durationStr ? ` · ${durationStr}` : ''}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartCall(call.peerId, displayName, call.type);
                    }}
                    className={`min-w-[44px] min-h-[44px] rounded-full text-[#00A884] flex items-center justify-center transition-colors flex-shrink-0 ${
                      darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
                    }`}
                    title={call.type === 'video' ? 'Panggil Video Ulang' : 'Panggil Suara Ulang'}
                  >
                    {call.type === 'video' ? <Video className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Call Detail Modal (prevents accidental calls) */}
      {selectedCallDetail && (
        <div
          onClick={() => setSelectedCallDetail(null)}
          className="fixed inset-0 z-[75] bg-black/65 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xs rounded-2xl p-5 shadow-2xl border ${
              darkMode
                ? 'bg-[#202C33] border-[#374248] text-[#E9EDEF]'
                : 'bg-white border-gray-200 text-[#111B21]'
            }`}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-bold text-[#00A884]">Info Panggilan</h3>
              <button
                type="button"
                onClick={() => setSelectedCallDetail(null)}
                className="p-1 rounded-full hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 mb-4">
              {selectedCallDetail.avatarSrc ? (
                <img
                  src={selectedCallDetail.avatarSrc}
                  alt={selectedCallDetail.displayName}
                  className="w-12 h-12 rounded-full object-cover border border-[#00A884]/50"
                />
              ) : (
                <div className="w-12 h-12 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-lg">
                  {getInitial(selectedCallDetail.displayName)}
                </div>
              )}
              <div className="min-w-0">
                <p className="font-bold text-sm truncate">{selectedCallDetail.displayName}</p>
                <p className="text-xs font-mono text-gray-400 tabular-nums">
                  NRP {selectedCallDetail.call.peerId}
                </p>
              </div>
            </div>

            <div
              className={`rounded-xl p-3 text-xs space-y-1.5 mb-4 border ${
                darkMode ? 'bg-[#111B21]/60 border-[#2A3942]' : 'bg-gray-50 border-gray-200'
              }`}
            >
              <div className="flex justify-between">
                <span className="text-gray-400">Status</span>
                <span className={selectedCallDetail.isMissed ? 'text-[#F15C6D] font-semibold' : 'font-semibold'}>
                  {selectedCallDetail.dirLabel}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Jenis</span>
                <span className="font-medium">
                  {selectedCallDetail.call.type === 'video' ? 'Panggilan Video' : 'Panggilan Suara'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Waktu</span>
                <span className="tabular-nums">{formatCallTime(selectedCallDetail.call.timestamp)}</span>
              </div>
              {selectedCallDetail.durationStr && (
                <div className="flex justify-between">
                  <span className="text-gray-400">Durasi</span>
                  <span className="tabular-nums font-mono">{selectedCallDetail.durationStr}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = selectedCallDetail;
                  setSelectedCallDetail(null);
                  onOpenChat?.(target.call.peerId, target.displayName);
                }}
                className="py-2.5 rounded-xl bg-[#00A884]/15 hover:bg-[#00A884]/25 text-[#00A884] text-xs font-semibold flex flex-col items-center gap-1 cursor-pointer"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = selectedCallDetail;
                  setSelectedCallDetail(null);
                  onStartCall(target.call.peerId, target.displayName, 'voice');
                }}
                className="py-2.5 rounded-xl bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-semibold flex flex-col items-center gap-1 cursor-pointer"
              >
                <Phone className="w-4 h-4" />
                <span>Telepon</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = selectedCallDetail;
                  setSelectedCallDetail(null);
                  onStartCall(target.call.peerId, target.displayName, 'video');
                }}
                className="py-2.5 rounded-xl bg-[#005C4B] hover:bg-[#00735e] text-white text-xs font-semibold flex flex-col items-center gap-1 cursor-pointer"
              >
                <Video className="w-4 h-4" />
                <span>Video</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onOpenNewCall}
        className="absolute bottom-4 right-4 w-[52px] h-[52px] bg-[#00A884] hover:bg-[#008f72] text-white rounded-2xl shadow-xl flex items-center justify-center transition-transform active:scale-95 z-30"
        title="Panggilan Baru"
      >
        <Phone className="w-6 h-6" />
      </button>
    </div>
  );
};
