import React, { useState } from 'react';
import { StatusStory } from '../types';
import { Plus, Camera, Eye } from 'lucide-react';

interface StatusTabProps {
  statuses: StatusStory[];
  darkMode: boolean;
  onAddStatus: (status: StatusStory) => void;
}

export const StatusTab: React.FC<StatusTabProps> = ({ statuses, darkMode, onAddStatus }) => {
  const [viewingStatus, setViewingStatus] = useState<StatusStory | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [caption, setCaption] = useState('');

  const handleCreateStatus = (e: React.FormEvent) => {
    e.preventDefault();
    if (!caption.trim()) return;

    const newSt: StatusStory = {
      id: 'st-' + Date.now(),
      userId: 'ME',
      userName: 'Anda (Prajurit AU)',
      rank: 'Kapten Pnb',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
      timestamp: Date.now(),
      caption,
      type: 'text',
      bgColor: '#005C4B',
      viewed: false,
    };

    onAddStatus(newSt);
    setCaption('');
    setShowAddModal(false);
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto px-4 py-4">
      <h2 className={`text-lg font-bold mb-3 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Status</h2>

      {/* My Status */}
      <div
        onClick={() => setShowAddModal(true)}
        className="flex items-center gap-3.5 mb-6 cursor-pointer group"
      >
        <div className="relative">
          <img
            src="https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80"
            alt="My Status"
            className="w-12 h-12 rounded-full object-cover border-2 border-dashed border-[#00A884]"
          />
          <div className="absolute bottom-0 right-0 w-5 h-5 bg-[#00A884] text-white rounded-full flex items-center justify-center text-xs shadow">
            <Plus className="w-3.5 h-3.5 stroke-[3]" />
          </div>
        </div>
        <div>
          <h4 className={`text-sm font-semibold ${darkMode ? 'text-white' : 'text-gray-900'}`}>Status Saya</h4>
          <p className="text-xs text-gray-400">Ketuk untuk menambahkan pembaruan status</p>
        </div>
      </div>

      <div className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Pembaruan Terbaru</div>

      {/* Status List */}
      <div className="space-y-3">
        {statuses.map((st) => (
          <div
            key={st.id}
            onClick={() => setViewingStatus(st)}
            className={`flex items-center gap-3.5 p-2.5 rounded-xl cursor-pointer transition-colors ${
              darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
            }`}
          >
            <div className={`relative p-0.5 rounded-full ${st.viewed ? 'bg-gray-400' : 'bg-[#00A884]'}`}>
              <img
                src={st.avatar}
                alt={st.userName}
                className="w-12 h-12 rounded-full object-cover border-2 border-white dark:border-[#111B21]"
              />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className={`text-sm font-semibold truncate ${darkMode ? 'text-white' : 'text-gray-900'}`}>
                {st.userName}
              </h4>
              <p className="text-xs text-gray-400">Hari ini pukul {new Date(st.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
            </div>
          </div>
        ))}
      </div>

      {/* View Status Modal */}
      {viewingStatus && (
        <div className="fixed inset-0 z-50 bg-black/90 flex flex-col justify-between p-4 text-white">
          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-3">
              <img src={viewingStatus.avatar} alt="" className="w-10 h-10 rounded-full object-cover" />
              <div>
                <h4 className="text-sm font-semibold">{viewingStatus.userName}</h4>
                <p className="text-xs text-gray-300">{viewingStatus.rank}</p>
              </div>
            </div>
            <button
              onClick={() => setViewingStatus(null)}
              className="text-white text-xl px-3 py-1 bg-white/10 rounded-lg hover:bg-white/20"
            >
              ✕
            </button>
          </div>

          <div
            className="flex-1 flex items-center justify-center p-6 text-center rounded-2xl my-4 relative overflow-hidden"
            style={{ backgroundColor: viewingStatus.bgColor || '#111B21' }}
          >
            {viewingStatus.mediaUrl ? (
              <img src={viewingStatus.mediaUrl} alt="" className="max-h-[60vh] rounded-xl object-contain" />
            ) : (
              <p className="text-lg font-medium leading-relaxed max-w-md">{viewingStatus.caption}</p>
            )}
          </div>

          <div className="text-center text-xs text-gray-400 pb-4">
            Dilihat oleh 42 prajurit satuan
          </div>
        </div>
      )}

      {/* Add Status Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className={`w-full max-w-md rounded-2xl p-6 shadow-2xl ${darkMode ? 'bg-[#222D34] text-white' : 'bg-white text-gray-900'}`}>
            <h3 className="text-lg font-bold mb-4 text-[#00A884]">Buat Status Baru (TNI AU)</h3>
            <form onSubmit={handleCreateStatus}>
              <textarea
                rows={4}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Ketik teks status latihan atau misi..."
                className={`w-full p-3 rounded-xl border text-sm focus:outline-none mb-4 resize-none ${
                  darkMode ? 'bg-[#111B21] border-[#374248] text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                }`}
              />
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg text-sm font-medium bg-[#00A884] text-white hover:bg-[#008f72]"
                >
                  Kirim Status
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
