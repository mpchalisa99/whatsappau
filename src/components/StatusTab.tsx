import React, { useState, useRef } from 'react';
import { StatusStory, UserProfile } from '../types';
import { Plus, Camera, ArrowLeft, Trash2, X, Image as ImageIcon, Type } from 'lucide-react';

interface StatusTabProps {
  statuses: StatusStory[];
  currentUser: UserProfile;
  darkMode: boolean;
  onAddStatus: (status: StatusStory) => void;
  onMarkViewed?: (statusId: string) => void;
  onDeleteStatus?: (statusId: string) => void;
  onClose?: () => void;
}

const BG_PALETTE = ['#005C4B', '#1E3A5F', '#374151', '#7F1D1D', '#365314'];

export const StatusTab: React.FC<StatusTabProps> = ({
  statuses,
  currentUser,
  darkMode,
  onAddStatus,
  onMarkViewed,
  onDeleteStatus,
  onClose,
}) => {
  const [viewingStatus, setViewingStatus] = useState<StatusStory | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [caption, setCaption] = useState('');
  const [selectedBg, setSelectedBg] = useState(BG_PALETTE[0]);
  const [mediaPreview, setMediaPreview] = useState<string>('');
  const photoInputRef = useRef<HTMLInputElement>(null);

  const now = Date.now();
  const activeStatuses = statuses.filter((st) => now - st.timestamp < 24 * 60 * 60 * 1000);
  const myStatuses = activeStatuses.filter((st) => st.userId === 'ME' || st.userId === currentUser.id);
  const peerStatuses = activeStatuses.filter((st) => st.userId !== 'ME' && st.userId !== currentUser.id);

  const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1080;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          setMediaPreview(canvas.toDataURL('image/jpeg', 0.75));
        }
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleCreateStatus = (e: React.FormEvent) => {
    e.preventDefault();
    if (!caption.trim() && !mediaPreview) return;

    const newSt: StatusStory = {
      id: 'st-' + Date.now(),
      userId: 'ME',
      userName: currentUser.name,
      rank: currentUser.rank || 'Prajurit AU',
      avatar: currentUser.avatar || '',
      timestamp: Date.now(),
      caption: caption.trim(),
      mediaUrl: mediaPreview || undefined,
      type: mediaPreview ? 'image' : 'text',
      bgColor: selectedBg,
      viewed: true,
    };

    onAddStatus(newSt);
    setCaption('');
    setMediaPreview('');
    setShowAddModal(false);
  };

  const openStory = (st: StatusStory) => {
    setViewingStatus(st);
    if (!st.viewed) {
      onMarkViewed?.(st.id);
    }
  };

  const formatStatusTime = (ts: number) =>
    new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '.');

  return (
    <div className={`flex flex-col h-full w-full ${darkMode ? 'bg-[#111B21] text-white' : 'bg-white text-gray-900'}`}>
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePhotoChange}
      />

      {/* Top Header */}
      <header
        style={{ paddingTop: 'max(env(safe-area-inset-top), 20px)' }}
        className={`flex items-center justify-between px-3 pb-3 border-b ${
          darkMode ? 'bg-[#111B21] border-[#222D34]' : 'bg-white border-gray-200'
        }`}
      >
        <div className="flex items-center gap-2">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/10"
              title="Kembali"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div>
            <h2 className="text-lg font-bold text-[#00A884]">Pembaruan Status</h2>
            <p className="text-[11px] text-gray-400">Otomatis terhapus setelah 24 jam</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="min-w-[44px] min-h-[44px] rounded-full bg-[#00A884] text-white flex items-center justify-center shadow"
          title="Buat Status"
        >
          <Camera className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* My Status */}
        <div
          onClick={() => (myStatuses.length > 0 ? openStory(myStatuses[0]) : setShowAddModal(true))}
          className="flex items-center justify-between gap-3.5 mb-6 cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="relative flex-shrink-0">
              {currentUser.avatar ? (
                <img
                  src={currentUser.avatar}
                  alt={currentUser.name}
                  className={`w-13 h-13 rounded-full object-cover border-2 ${
                    myStatuses.length > 0 ? 'border-[#00A884]' : 'border-dashed border-[#00A884]'
                  }`}
                />
              ) : (
                <div className="w-13 h-13 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-lg">
                  {getInitial(currentUser.name)}
                </div>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowAddModal(true);
                }}
                className="absolute bottom-0 right-0 w-5 h-5 bg-[#00A884] text-white rounded-full flex items-center justify-center shadow border border-[#111B21]"
                title="Tambah Status"
              >
                <Plus className="w-3.5 h-3.5 stroke-[3]" />
              </button>
            </div>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold truncate">Status Saya</h4>
              <p className="text-xs text-gray-400 truncate">
                {myStatuses.length > 0
                  ? `${myStatuses.length} pembaruan · Terakhir ${formatStatusTime(myStatuses[0].timestamp)}`
                  : 'Ketuk untuk menambahkan pembaruan teks atau foto'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowAddModal(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-[#202C33] text-[#00A884] text-xs font-semibold flex-shrink-0"
          >
            Buat
          </button>
        </div>

        {/* My Active Updates list if > 0 */}
        {myStatuses.length > 0 && (
          <div className="mb-6">
            <div className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2.5">
              Status Aktif Anda
            </div>
            <div className="space-y-2">
              {myStatuses.map((st) => (
                <div
                  key={st.id}
                  onClick={() => openStory(st)}
                  className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer ${
                    darkMode ? 'bg-[#202C33]/60 hover:bg-[#202C33]' : 'bg-gray-50 hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center text-white text-xs font-bold overflow-hidden flex-shrink-0"
                      style={{ backgroundColor: st.bgColor || '#005C4B' }}
                    >
                      {st.mediaUrl ? (
                        <img src={st.mediaUrl} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <Type className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{st.caption || 'Pembaruan Foto'}</p>
                      <p className="text-[11px] text-gray-400 tabular-nums">Hari ini pukul {formatStatusTime(st.timestamp)}</p>
                    </div>
                  </div>
                  {onDeleteStatus && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteStatus(st.id);
                      }}
                      className="p-2 text-gray-400 hover:text-red-400"
                      title="Hapus Status"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">
          Pembaruan Rekan Satuan
        </div>

        {peerStatuses.length === 0 ? (
          <div className="py-12 text-center text-xs text-gray-400">
            Belum ada pembaruan status dari rekan satuan dalam 24 jam terakhir.
          </div>
        ) : (
          <div className="space-y-3">
            {peerStatuses.map((st) => (
              <div
                key={st.id}
                onClick={() => openStory(st)}
                className={`flex items-center gap-3.5 p-2.5 rounded-xl cursor-pointer transition-colors ${
                  darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                }`}
              >
                <div className={`relative p-0.5 rounded-full ${st.viewed ? 'bg-gray-500' : 'bg-[#00A884]'}`}>
                  {st.avatar ? (
                    <img
                      src={st.avatar}
                      alt={st.userName}
                      className="w-12 h-12 rounded-full object-cover border-2 border-[#111B21]"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center">
                      {getInitial(st.userName)}
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-semibold truncate">{st.userName}</h4>
                  <p className="text-xs text-gray-400 tabular-nums">
                    Hari ini pukul {formatStatusTime(st.timestamp)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* View Status Modal */}
      {viewingStatus && (
        <div className="fixed inset-0 z-[80] bg-black/95 flex flex-col justify-between p-4 text-white">
          <div className="flex items-center justify-between pt-3">
            <div className="flex items-center gap-3">
              {viewingStatus.avatar ? (
                <img src={viewingStatus.avatar} alt="" className="w-10 h-10 rounded-full object-cover" />
              ) : (
                <div className="w-10 h-10 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center">
                  {getInitial(viewingStatus.userName)}
                </div>
              )}
              <div>
                <h4 className="text-sm font-semibold">{viewingStatus.userName}</h4>
                <p className="text-xs text-gray-300 tabular-nums">
                  {viewingStatus.rank} · {formatStatusTime(viewingStatus.timestamp)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setViewingStatus(null)}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center bg-white/10 rounded-full hover:bg-white/20"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="flex-1 flex flex-col items-center justify-center p-6 text-center rounded-2xl my-4 relative overflow-hidden"
            style={{ backgroundColor: viewingStatus.bgColor || '#111B21' }}
          >
            {viewingStatus.mediaUrl && (
              <img src={viewingStatus.mediaUrl} alt="" className="max-h-[60vh] rounded-xl object-contain mb-3" />
            )}
            {viewingStatus.caption && (
              <p className="text-lg font-medium leading-relaxed max-w-md">{viewingStatus.caption}</p>
            )}
          </div>
        </div>
      )}

      {/* Add Status Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-[80] bg-black/75 flex items-center justify-center p-4">
          <div className={`w-full max-w-md rounded-2xl p-6 shadow-2xl ${darkMode ? 'bg-[#202C33] text-white' : 'bg-white text-gray-900'}`}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-[#00A884]">Buat Pembaruan Status</h3>
              <button type="button" onClick={() => setShowAddModal(false)} className="p-1 rounded-full hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateStatus} className="space-y-4">
              {mediaPreview && (
                <div className="relative rounded-xl overflow-hidden max-h-48 border border-[#374248]">
                  <img src={mediaPreview} alt="Preview" className="w-full h-44 object-cover" />
                  <button
                    type="button"
                    onClick={() => setMediaPreview('')}
                    className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <textarea
                rows={3}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Ketik pembaruan situasi atau keterangan foto..."
                className={`w-full p-3 rounded-xl border text-sm focus:outline-none resize-none ${
                  darkMode ? 'bg-[#111B21] border-[#374248] text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                }`}
              />

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {BG_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setSelectedBg(hex)}
                      style={{ backgroundColor: hex }}
                      className={`w-7 h-7 rounded-full border-2 ${
                        selectedBg === hex ? 'border-white scale-110' : 'border-transparent'
                      }`}
                    />
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-[#111B21] border border-[#374248] text-xs font-semibold flex items-center gap-1.5 text-[#00A884]"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>Foto</span>
                </button>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold hover:bg-white/10"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-[#00A884] text-white hover:bg-[#008f72]"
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
