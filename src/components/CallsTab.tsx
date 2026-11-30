import React from 'react';
import { CallRecord, UserProfile } from '../types';
import { Phone, Video, ArrowDownLeft, ArrowUpRight, Plus } from 'lucide-react';

interface CallsTabProps {
  calls: CallRecord[];
  contacts?: UserProfile[];
  darkMode: boolean;
  onStartCall: (peerId: string, name: string, type: 'voice' | 'video') => void;
  onOpenNewCall: () => void;
}

export const CallsTab: React.FC<CallsTabProps> = ({
  calls,
  contacts = [],
  darkMode,
  onStartCall,
  onOpenNewCall,
}) => {
  const sortedCalls = [...calls].sort((a, b) => b.timestamp - a.timestamp);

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

  return (
    <div className="flex flex-col h-full overflow-y-auto px-4 py-3 relative">
      {/* Top Action: Buat panggilan baru */}
      <button
        type="button"
        onClick={onOpenNewCall}
        className={`flex items-center gap-3.5 p-2.5 rounded-xl transition-colors mb-4 text-left ${
          darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
        }`}
      >
        <div className="w-12 h-12 rounded-full bg-[#00A884] text-white flex items-center justify-center shadow-md flex-shrink-0">
          <Plus className="w-6 h-6" />
        </div>
        <div>
          <h3 className={`text-[15px] font-semibold ${darkMode ? 'text-[#E9EDEF]' : 'text-[#111B21]'}`}>
            Buat panggilan baru
          </h3>
          <p className="text-xs text-gray-400">Hubungi prajurit via NRP P2P terenkripsi</p>
        </div>
      </button>

      {/* Sub-heading Terbaru */}
      <div className="px-1 mb-2">
        <span className={`text-xs font-semibold uppercase tracking-wider ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
          Terbaru
        </span>
      </div>

      {sortedCalls.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-56 text-gray-400 text-sm text-center px-4">
          <Phone className="w-12 h-12 text-gray-300 dark:text-gray-700 mb-2" />
          <p>Belum ada riwayat panggilan.</p>
          <p className="text-xs mt-1">Gunakan tombol panggilan untuk menghubungi rekan prajurit.</p>
        </div>
      ) : (
        <div className="space-y-1 pb-20">
          {sortedCalls.map((call) => {
            const isMissed = call.direction === 'missed' || call.status === 'missed' || call.status === 'rejected';
            const contactMatch = contacts.find((c) => c.id === call.peerId);
            const avatarSrc = contactMatch?.avatar || call.avatar;
            const displayName = contactMatch?.name || call.name;
            const durationStr = formatDurationStr(call);

            return (
              <div
                key={call.id}
                className={`flex items-center justify-between p-2.5 rounded-xl transition-colors ${
                  darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <img
                    src={avatarSrc || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80'}
                    alt={displayName}
                    className="w-12 h-12 rounded-full object-cover border border-gray-200 dark:border-gray-700 flex-shrink-0"
                  />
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
                      <span className="text-[11px] font-mono font-normal text-gray-400 ml-1.5">
                        ({call.peerId})
                      </span>
                    </h4>
                    <div className="flex items-center gap-1.5 text-xs text-gray-400 mt-0.5">
                      {call.direction === 'outgoing' ? (
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#25D366] flex-shrink-0" />
                      ) : isMissed ? (
                        <ArrowDownLeft className="w-3.5 h-3.5 text-[#F15C6D] flex-shrink-0" />
                      ) : (
                        <ArrowDownLeft className="w-3.5 h-3.5 text-[#25D366] flex-shrink-0" />
                      )}
                      <span className="truncate">
                        {formatCallTime(call.timestamp)}
                        {durationStr ? ` • ${durationStr}` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => onStartCall(call.peerId, displayName, call.type)}
                  className={`p-2.5 rounded-full text-[#00A884] transition-colors flex-shrink-0 ${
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

      <button
        onClick={onOpenNewCall}
        className="absolute bottom-6 right-6 w-14 h-14 bg-[#00A884] hover:bg-[#008f72] text-white rounded-2xl shadow-xl flex items-center justify-center transition-transform hover:scale-105 z-30"
        title="Panggilan Baru"
      >
        <Phone className="w-6 h-6" />
      </button>
    </div>
  );
};
