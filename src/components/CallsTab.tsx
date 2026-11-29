import React from 'react';
import { CallRecord } from '../types';
import { Phone, Video, PhoneIncoming, PhoneOutgoing, PhoneMissed, Plus } from 'lucide-react';

interface CallsTabProps {
  calls: CallRecord[];
  darkMode: boolean;
  onStartCall: (peerId: string, name: string, type: 'voice' | 'video') => void;
  onOpenNewCall: () => void;
}

export const CallsTab: React.FC<CallsTabProps> = ({
  calls,
  darkMode,
  onStartCall,
  onOpenNewCall,
}) => {
  return (
    <div className="flex flex-col h-full overflow-y-auto px-4 py-4 relative">
      <div className="flex items-center justify-between mb-4">
        <h2 className={`text-lg font-bold ${darkMode ? 'text-white' : 'text-gray-950'}`}>Panggilan</h2>
      </div>

      {calls.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-gray-400 text-sm text-center px-4">
          <Phone className="w-12 h-12 text-gray-300 dark:text-gray-700 mb-2" />
          <p>Belum ada riwayat panggilan.</p>
          <p className="text-xs mt-1">Gunakan tombol panggilan untuk menghubungi rekan prajurit.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {calls.map((call) => (
            <div
              key={call.id}
              className={`flex items-center justify-between p-3 rounded-xl transition-colors ${
                darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-50'
              }`}
            >
              <div className="flex items-center gap-3.5">
                <img
                  src={call.avatar}
                  alt={call.name}
                  className="w-12 h-12 rounded-full object-cover border border-gray-200 dark:border-gray-700"
                />
                <div>
                  <h4 className={`text-sm font-bold ${call.direction === 'missed' ? 'text-red-500' : darkMode ? 'text-white' : 'text-gray-900'}`}>
                    {call.name}
                  </h4>
                  <div className="flex items-center gap-1.5 text-xs text-gray-400 mt-0.5">
                    {call.direction === 'incoming' && <PhoneIncoming className="w-3.5 h-3.5 text-green-500" />}
                    {call.direction === 'outgoing' && <PhoneOutgoing className="w-3.5 h-3.5 text-[#00A884]" />}
                    {call.direction === 'missed' && <PhoneMissed className="w-3.5 h-3.5 text-red-500" />}
                    <span>{new Date(call.timestamp).toLocaleDateString([], { day: '2-digit', month: '2-digit' })} • {new Date(call.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => onStartCall(call.peerId, call.name, call.type)}
                  className={`p-2.5 rounded-full text-[#00A884] transition-colors ${
                    darkMode ? 'hover:bg-[#2A3942]' : 'hover:bg-gray-100'
                  }`}
                  title={call.type === 'video' ? 'Video Call' : 'Voice Call'}
                >
                  {call.type === 'video' ? <Video className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
                </button>
              </div>
            </div>
          ))}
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
