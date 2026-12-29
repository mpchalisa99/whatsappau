import React, { useState, useRef, useEffect } from 'react';
import { UserProfile } from '../types';
import {
  Shield,
  Moon,
  Sun,
  Lock,
  X,
  Copy,
  Check,
  Share2,
  Camera,
  Image as ImageIcon,
  Pencil,
  Eye,
  Bell,
  LogOut,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

export interface PrivacySettings {
  readReceipts: boolean;
  showOnline: boolean;
  soundEnabled: boolean;
  secureScreen?: boolean;
  idleLockEnabled?: boolean;
  idleLockPin?: string;
  autoDimStandbyEnabled?: boolean;
}

interface SettingsModalProps {
  currentUser: UserProfile;
  darkMode: boolean;
  privacySettings?: PrivacySettings;
  onUpdatePrivacy?: (next: PrivacySettings) => void;
  onToggleDarkMode: () => void;
  onUpdateProfile: (updated: UserProfile) => void;
  onLogout?: () => void;
  onClose: () => void;
}

const makeTacticalAvatarSvg = (bg: string, accent: string, label: string, symbol: string): string => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg}"/>
        <stop offset="100%" stop-color="#0B141A"/>
      </linearGradient>
    </defs>
    <rect width="200" height="200" rx="100" fill="url(#g)"/>
    <circle cx="100" cy="100" r="90" fill="none" stroke="${accent}" stroke-width="4" stroke-opacity="0.7"/>
    <text x="100" y="106" text-anchor="middle" dominant-baseline="middle" font-size="68">${symbol}</text>
    <text x="100" y="165" text-anchor="middle" fill="${accent}" font-family="sans-serif" font-weight="bold" font-size="16" letter-spacing="1">${label}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const TACTICAL_AVATARS = [
  { id: 'pilot', name: 'Pilot Tempur', url: makeTacticalAvatarSvg('#1E3A5F', '#38BDF8', 'FIGHTER', '✈️') },
  { id: 'radar', name: 'Radar / Komlek', url: makeTacticalAvatarSvg('#064E3B', '#34D399', 'KOMLEK', '📡') },
  { id: 'kopasgat', name: 'Kopasgat', url: makeTacticalAvatarSvg('#7F1D1D', '#F87171', 'KOPASGAT', '🪂') },
  { id: 'angkut', name: 'Angkut Udara', url: makeTacticalAvatarSvg('#1E293B', '#94A3B8', 'HERCULES', '🛩️') },
  { id: 'heli', name: 'Helikopter', url: makeTacticalAvatarSvg('#365314', '#A3E635', 'ROTOR', '🚁') },
  { id: 'sbp', name: 'Swa Bhuwana', url: makeTacticalAvatarSvg('#111827', '#FACC15', 'TNI AU', '🦅') },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  currentUser,
  darkMode,
  privacySettings = { readReceipts: true, showOnline: true, soundEnabled: true },
  onUpdatePrivacy,
  onToggleDarkMode,
  onUpdateProfile,
  onLogout,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [photoStatus, setPhotoStatus] = useState<string>('');
  const [editingBio, setEditingBio] = useState(false);
  const [draftName, setDraftName] = useState(currentUser.name);
  const [draftUnit, setDraftUnit] = useState(currentUser.unit);
  const [draftStatusText, setDraftStatusText] = useState(currentUser.statusText || 'Siaga Operasional TNI AU');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const qrData = JSON.stringify({
    app: 'WhatsappAU',
    nrp: currentUser.id,
    name: currentUser.name,
    unit: currentUser.unit,
  });

  useEffect(() => {
    const handleNativePhoto = (e: Event) => {
      const customEvent = e as CustomEvent<string>;
      const base64 = customEvent.detail;
      if (base64 && typeof base64 === 'string') {
        const formatted = base64.startsWith('data:') ? base64 : `data:image/jpeg;base64,${base64}`;
        onUpdateProfile({ ...currentUser, avatar: formatted });
        setShowPhotoModal(false);
        setPhotoStatus('Foto profil diperbarui');
        setTimeout(() => setPhotoStatus(''), 2500);
      }
    };
    window.addEventListener('native-profile-photo', handleNativePhoto);
    return () => window.removeEventListener('native-profile-photo', handleNativePhoto);
  }, [currentUser, onUpdateProfile]);

  const handleCopyNrp = () => {
    navigator.clipboard.writeText(currentUser.id);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShareCard = () => {
    if (navigator.share) {
      navigator.share({
        title: 'Kartu Identitas NRP WhatsappAU',
        text: `NRP: ${currentUser.id} | ${currentUser.name} | ${currentUser.unit}`,
      }).catch(() => {});
    } else {
      handleCopyNrp();
    }
  };

  const compressAvatarToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const targetSize = 200;
          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject(new Error('Canvas context unavailable'));

          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);

          resolve(canvas.toDataURL('image/jpeg', 0.7));
        };
        img.onerror = reject;
        img.src = ev.target?.result as string;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressAvatarToBase64(file);
      onUpdateProfile({ ...currentUser, avatar: compressed });
      setShowPhotoModal(false);
      setPhotoStatus('Foto profil diperbarui');
      setTimeout(() => setPhotoStatus(''), 2500);
    } catch (err) {
      console.error('Failed to process profile image:', err);
    } finally {
      e.target.value = '';
    }
  };

  const handlePickGallery = () => {
    const bridge = (window as any).AndroidBridge;
    if (bridge && typeof bridge.pickProfilePhoto === 'function') {
      try {
        bridge.pickProfilePhoto();
        return;
      } catch (err) {
        console.warn('AndroidBridge.pickProfilePhoto failed, falling back to input:', err);
      }
    }
    fileInputRef.current?.click();
  };

  const handleSelectTacticalAvatar = (url: string) => {
    onUpdateProfile({ ...currentUser, avatar: url });
    setShowPhotoModal(false);
    setPhotoStatus('Avatar taktis diperbarui');
    setTimeout(() => setPhotoStatus(''), 2500);
  };

  const handleSaveBio = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile({
      ...currentUser,
      name: draftName.trim() || currentUser.name,
      unit: draftUnit.trim() || currentUser.unit,
      statusText: draftStatusText.trim() || 'Siaga Operasional TNI AU',
    });
    setEditingBio(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className={`w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] ${
        darkMode ? 'bg-[#111B21] text-white border border-[#222D34]' : 'bg-white text-gray-900'
      }`}>
        {/* Header */}
        <div className={`px-6 py-4 flex items-center justify-between border-b ${
          darkMode ? 'border-[#222D34] bg-[#202C33]' : 'border-gray-100 bg-gray-50'
        }`}>
          <h2 className="text-lg font-bold text-[#00A884]">Setelan Profil &amp; Privasi</h2>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Profile Card */}
          <div className={`flex flex-col items-center p-5 rounded-2xl border text-center ${
            darkMode ? 'bg-[#202C33] border-[#2A3942]' : 'bg-[#F0F2F5] border-gray-200'
          }`}>
            <div className="relative mb-3">
              {currentUser.avatar ? (
                <img
                  src={currentUser.avatar}
                  alt={currentUser.name}
                  className="w-24 h-24 rounded-full object-cover border-4 border-[#00A884] shadow-lg bg-[#111B21]"
                />
              ) : (
                <div className="w-24 h-24 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-3xl border-4 border-[#25D366]/40 shadow-lg">
                  {(currentUser.name || 'P').trim().charAt(0).toUpperCase()}
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowPhotoModal(true)}
                className="absolute bottom-0 right-0 z-30 w-9 h-9 rounded-full bg-[#00A884] hover:bg-[#008f72] text-white flex items-center justify-center shadow-lg border-2 border-[#202C33] cursor-pointer transition-transform active:scale-95"
                title="Ganti Foto Profil"
              >
                <Camera className="w-4 h-4" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {photoStatus && (
              <span className="text-[11px] font-semibold text-[#00A884] mb-1">{photoStatus}</span>
            )}

            {editingBio ? (
              <form onSubmit={handleSaveBio} className="w-full space-y-2.5 text-left mt-1">
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="Nama Lengkap"
                  className="w-full px-3 py-2 rounded-xl bg-[#111B21] border border-[#374248] text-sm text-white focus:outline-none"
                />
                <input
                  type="text"
                  value={draftUnit}
                  onChange={(e) => setDraftUnit(e.target.value)}
                  placeholder="Satuan"
                  className="w-full px-3 py-2 rounded-xl bg-[#111B21] border border-[#374248] text-xs text-white focus:outline-none"
                />
                <input
                  type="text"
                  value={draftStatusText}
                  onChange={(e) => setDraftStatusText(e.target.value)}
                  placeholder="Info / Bio"
                  className="w-full px-3 py-2 rounded-xl bg-[#111B21] border border-[#374248] text-xs text-white focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingBio(false)}
                    className="px-3 py-1.5 rounded-lg text-xs text-gray-300 hover:bg-white/10"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg text-xs font-bold bg-[#00A884] text-white"
                  >
                    Simpan Profil
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-lg">{currentUser.name}</h3>
                  <button
                    type="button"
                    onClick={() => setEditingBio(true)}
                    className="p-1 text-gray-400 hover:text-[#00A884]"
                    title="Edit Nama & Bio"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-[#00A884] font-semibold mt-0.5">{currentUser.unit}</p>
                <p className="text-xs text-gray-400 mt-1 italic">
                  {currentUser.statusText || 'Siaga Operasional TNI AU'}
                </p>
              </>
            )}

            <div className="mt-4 bg-white p-3 rounded-2xl shadow-md">
              <QRCodeSVG value={qrData} size={140} />
            </div>

            <div className="mt-4 flex items-center gap-2 bg-[#111B21] px-4 py-2 rounded-xl border border-[#374248]">
              <span className="text-xs text-gray-400">Nomor NRP:</span>
              <span className="font-mono font-bold text-[#00A884] text-base tracking-wider tabular-nums">{currentUser.id}</span>
            </div>

            <div className="flex items-center gap-3 mt-4 w-full">
              <button
                onClick={handleCopyNrp}
                className="flex-1 py-2.5 bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 shadow"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'NRP Disalin!' : 'Salin NRP'}</span>
              </button>
              <button
                onClick={handleShareCard}
                className="flex-1 py-2.5 bg-gray-700 hover:bg-gray-600 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 shadow"
              >
                <Share2 className="w-4 h-4" />
                <span>Bagikan Kartu</span>
              </button>
            </div>
          </div>

          {/* WhatsApp Privacy & App Toggles */}
          <div className="space-y-2">
            {onUpdatePrivacy && (
              <>
                <div
                  onClick={() =>
                    onUpdatePrivacy({ ...privacySettings, showOnline: !privacySettings.showOnline })
                  }
                  className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 pr-3">
                    <Shield className="w-5 h-5 text-[#00A884] flex-shrink-0" />
                    <div>
                      <h4 className="text-sm font-semibold">Status Online &amp; Kehadiran</h4>
                      <p className="text-xs text-gray-400">Tampilkan status online ke personel lain</p>
                    </div>
                  </div>
                  <span
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors flex-shrink-0 ${
                      privacySettings.showOnline ? 'bg-[#00A884] justify-end' : 'bg-gray-500 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                  </span>
                </div>

                <div
                  onClick={() =>
                    onUpdatePrivacy({ ...privacySettings, readReceipts: !privacySettings.readReceipts })
                  }
                  className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 pr-3">
                    <Eye className="w-5 h-5 text-[#00A884] flex-shrink-0" />
                    <div>
                      <h4 className="text-sm font-semibold">Laporan Dibaca (Centang Biru)</h4>
                      <p className="text-xs text-gray-400">Kirim konfirmasi saat pesan sudah dibaca</p>
                    </div>
                  </div>
                  <span
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors flex-shrink-0 ${
                      privacySettings.readReceipts ? 'bg-[#00A884] justify-end' : 'bg-gray-500 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                  </span>
                </div>

                <div
                  onClick={() =>
                    onUpdatePrivacy({ ...privacySettings, soundEnabled: !privacySettings.soundEnabled })
                  }
                  className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 pr-3">
                    <Bell className="w-5 h-5 text-[#00A884] flex-shrink-0" />
                    <div>
                      <h4 className="text-sm font-semibold">Nada Notifikasi &amp; Dering</h4>
                      <p className="text-xs text-gray-400">Putar suara peringatan pesan dan panggilan</p>
                    </div>
                  </div>
                  <span
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors flex-shrink-0 ${
                      privacySettings.soundEnabled ? 'bg-[#00A884] justify-end' : 'bg-gray-500 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                  </span>
                </div>

                <div
                  onClick={() =>
                    onUpdatePrivacy({ ...privacySettings, secureScreen: !privacySettings.secureScreen })
                  }
                  className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 pr-3">
                    <Lock className="w-5 h-5 text-amber-400 flex-shrink-0" />
                    <div>
                      <h4 className="text-sm font-semibold">Kunci Layar Privasi (Anti Screenshot)</h4>
                      <p className="text-xs text-gray-400">Cegah tangkapan layar pada aplikasi Android</p>
                    </div>
                  </div>
                  <span
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors flex-shrink-0 ${
                      privacySettings.secureScreen ? 'bg-[#00A884] justify-end' : 'bg-gray-500 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                  </span>
                </div>

                <div
                  onClick={() =>
                    onUpdatePrivacy({
                      ...privacySettings,
                      idleLockEnabled: !privacySettings.idleLockEnabled,
                    })
                  }
                  className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 pr-3">
                    <Shield className="w-5 h-5 text-[#00A884] flex-shrink-0" />
                    <div>
                      <h4 className="text-sm font-semibold">Kunci Otomatis (Idle 5 Menit)</h4>
                      <p className="text-xs text-gray-400">
                        Minta buka kunci saat dibuka kembali setelah diam &gt; 5 menit
                      </p>
                    </div>
                  </div>
                  <span
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors flex-shrink-0 ${
                      privacySettings.idleLockEnabled ? 'bg-[#00A884] justify-end' : 'bg-gray-500 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                  </span>
                </div>

                {privacySettings.idleLockEnabled && (
                  <div
                    className={`mx-3.5 mb-1 px-3 py-2.5 rounded-xl border text-xs ${
                      darkMode ? 'bg-[#202C33] border-[#2A3942]' : 'bg-gray-50 border-gray-200'
                    }`}
                  >
                    <label className="block font-semibold mb-1.5 text-gray-300">
                      PIN Buka Kunci (Opsional, 4–6 digit)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={privacySettings.idleLockPin || ''}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                        onUpdatePrivacy({ ...privacySettings, idleLockPin: digits });
                      }}
                      placeholder="Kosongkan untuk buka dengan 1 ketukan"
                      className={`w-full px-3 py-2 rounded-lg text-sm outline-none border ${
                        darkMode
                          ? 'bg-[#111B21] border-[#2A3942] text-white placeholder-gray-500'
                          : 'bg-white border-gray-300 text-gray-900 placeholder-gray-400'
                      }`}
                    />
                  </div>
                )}

                <div
                  onClick={() =>
                    onUpdatePrivacy({
                      ...privacySettings,
                      autoDimStandbyEnabled: privacySettings.autoDimStandbyEnabled !== undefined
                        ? !privacySettings.autoDimStandbyEnabled
                        : false,
                    })
                  }
                  className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                    darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 pr-3">
                    <Moon className="w-5 h-5 text-[#00A884] flex-shrink-0" />
                    <div>
                      <h4 className="text-sm font-semibold">Standby Always-On (2 mnt)</h4>
                      <p className="text-xs text-gray-400">
                        Layar redup otomatis setelah 2 menit diam agar aplikasi selalu aktif menerima panggilan &amp; chat
                      </p>
                    </div>
                  </div>
                  <span
                    className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors flex-shrink-0 ${
                      (privacySettings.autoDimStandbyEnabled ?? true)
                        ? 'bg-[#00A884] justify-end'
                        : 'bg-gray-500 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-md" />
                  </span>
                </div>
              </>
            )}

            <div
              onClick={onToggleDarkMode}
              className={`flex items-center justify-between p-3.5 rounded-xl cursor-pointer transition-colors ${
                darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
              }`}
            >
              <div className="flex items-center gap-3.5">
                {darkMode ? <Moon className="w-5 h-5 text-[#00A884]" /> : <Sun className="w-5 h-5 text-[#008069]" />}
                <div>
                  <h4 className="text-sm font-semibold">Mode Gelap WhatsApp</h4>
                  <p className="text-xs text-gray-400">Tampilan malam hari (#111B21)</p>
                </div>
              </div>
              <span className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors ${
                darkMode ? 'bg-[#00A884] justify-end' : 'bg-gray-300 justify-start'
              }`}>
                <span className="w-4 h-4 rounded-full bg-white shadow-md" />
              </span>
            </div>

            <div className={`flex items-center gap-3.5 p-3.5 rounded-xl ${darkMode ? 'bg-[#202C33]' : 'bg-gray-50'}`}>
              <Lock className="w-5 h-5 text-[#00A884]" />
              <div>
                <h4 className="text-sm font-semibold">Enkripsi End-to-End AES-256-GCM</h4>
                <p className="text-xs text-gray-400">Kunci deterministik PBKDF2 SHA-256</p>
              </div>
            </div>

            <div className={`flex items-center gap-3.5 p-3.5 rounded-xl ${darkMode ? 'bg-[#202C33]' : 'bg-gray-50'}`}>
              <Shield className="w-5 h-5 text-[#00A884]" />
              <div>
                <h4 className="text-sm font-semibold">Swa Bhuwana Paksa · TNI Angkatan Udara</h4>
                <p className="text-xs text-gray-400">Komando Pertahanan Udara Nasional</p>
              </div>
            </div>

            {onLogout && (
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(true)}
                className="w-full flex items-center justify-center gap-2.5 p-3.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-sm font-semibold cursor-pointer mt-2"
              >
                <LogOut className="w-4 h-4" />
                <span>Keluar / Logout</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Sub-Modal: Konfirmasi Keluar */}
      {showLogoutConfirm && onLogout && (
        <div
          onClick={() => setShowLogoutConfirm(false)}
          className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-xs rounded-2xl p-5 shadow-2xl border ${
              darkMode ? 'bg-[#202C33] border-[#374248] text-white' : 'bg-white border-gray-200 text-gray-900'
            }`}
          >
            <h3 className="text-base font-bold text-red-400 mb-2">Keluar dari akun NRP ini?</h3>
            <p className="text-xs text-gray-400 mb-5 leading-relaxed">
              Sesi aktif untuk NRP <span className="font-mono font-bold text-gray-200">{currentUser.id}</span> akan ditutup dan Anda akan kembali ke halaman login NRP.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 py-2.5 rounded-xl bg-gray-600 hover:bg-gray-500 text-white text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  onClose();
                  onLogout();
                }}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold cursor-pointer"
              >
                Ya, Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sub-Modal: Ganti Foto Profil */}
      {showPhotoModal && (
        <div className="fixed inset-0 z-[60] bg-black/75 flex items-end sm:items-center justify-center p-4">
          <div className={`w-full max-w-md rounded-2xl shadow-2xl overflow-hidden ${
            darkMode ? 'bg-[#202C33] text-white border border-[#374248]' : 'bg-white text-gray-900'
          }`}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-gray-700/40">
              <h3 className="font-bold text-base text-[#00A884]">Ganti Foto Profil</h3>
              <button
                type="button"
                onClick={() => setShowPhotoModal(false)}
                className="p-1 rounded-full hover:bg-gray-700/40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handlePickGallery}
                  className="w-full py-3 px-4 bg-[#00A884] hover:bg-[#008f72] text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2.5 shadow cursor-pointer"
                >
                  <ImageIcon className="w-5 h-5" />
                  <span>Pilih dari Galeri / Kamera HP</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className={`w-full py-2 px-4 rounded-xl text-xs font-medium border cursor-pointer ${
                    darkMode ? 'border-[#374248] text-gray-300 hover:bg-[#2A3942]' : 'border-gray-200 text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  Unggah File Foto (Browser Cadangan)
                </button>
              </div>

              <div>
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
                  Pilih Avatar Taktis TNI AU (1 Klik)
                </p>
                <div className="grid grid-cols-3 gap-3">
                  {TACTICAL_AVATARS.map((av) => (
                    <button
                      key={av.id}
                      type="button"
                      onClick={() => handleSelectTacticalAvatar(av.url)}
                      className={`flex flex-col items-center p-2 rounded-xl border transition-all cursor-pointer hover:scale-105 ${
                        currentUser.avatar === av.url
                          ? 'border-[#00A884] bg-[#00A884]/15'
                          : darkMode
                          ? 'border-[#374248] hover:bg-[#2A3942]'
                          : 'border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      <img src={av.url} alt={av.name} className="w-14 h-14 rounded-full mb-1.5" />
                      <span className="text-[11px] font-medium truncate w-full text-center">{av.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
