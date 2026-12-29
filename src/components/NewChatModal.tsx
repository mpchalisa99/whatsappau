import React, { useState, useEffect, useMemo } from 'react';
import { UserProfile } from '../types';
import { X, Search, QrCode, UserPlus, Users, Check, Wifi, AlertCircle, RotateCw } from 'lucide-react';
import { p2pManager, normalizeNrp } from '../utils/p2pManager';

interface NewChatModalProps {
  contacts: UserProfile[];
  darkMode: boolean;
  initialMode?: 'menu' | 'add' | 'scan' | 'group';
  onStartChat: (contact: UserProfile) => void;
  onAddContact: (contact: UserProfile) => void;
  onCreateGroup: (groupName: string, selectedNrps: string[]) => void;
  onRefreshContacts?: () => void;
  onClose: () => void;
}

export const NewChatModal: React.FC<NewChatModalProps> = ({
  contacts,
  darkMode,
  initialMode = 'menu',
  onStartChat,
  onAddContact,
  onCreateGroup,
  onRefreshContacts,
  onClose,
}) => {
  const [mode, setMode] = useState<'menu' | 'add' | 'scan' | 'group'>(initialMode);
  const [contactSearch, setContactSearch] = useState('');
  const [debouncedContactSearch, setDebouncedContactSearch] = useState('');
  const [modalDisplayLimit, setModalDisplayLimit] = useState(50);

  // Debounce search input by 200ms
  useEffect(() => {
    if (!contactSearch) {
      setDebouncedContactSearch('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedContactSearch(contactSearch);
    }, 200);
    return () => clearTimeout(timer);
  }, [contactSearch]);

  // Reset pagination limit to 50 when search changes
  useEffect(() => {
    setModalDisplayLimit(50);
  }, [debouncedContactSearch]);

  // Pull latest contacts from Supabase when opening modal or switching to menu/group
  const onRefreshContactsRef = React.useRef(onRefreshContacts);
  onRefreshContactsRef.current = onRefreshContacts;
  useEffect(() => {
    if (mode === 'menu' || mode === 'group') {
      onRefreshContactsRef.current?.();
    }
  }, [mode]);

  // Add Contact Form State
  const [newNrp, setNewNrp] = useState('');
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('');
  const [error, setError] = useState('');
  const [probeStatus, setProbeStatus] = useState<'idle' | 'checking' | 'online' | 'offline'>('idle');

  // Group Form State
  const [groupName, setGroupName] = useState('');
  const [selectedNrps, setSelectedNrps] = useState<string[]>([]);

  // Scan simulation state
  const [scannedResult, setScannedResult] = useState<string | null>(null);

  const getInitial = (name?: string) => {
    const clean = (name || 'P').trim();
    return (clean.charAt(0) || 'P').toUpperCase();
  };

  const filteredModalContacts = useMemo(() => {
    const q = debouncedContactSearch.toLowerCase().trim();
    if (!q) return contacts;
    return contacts.filter((c) => {
      if (c.searchKey) {
        return c.searchKey.includes(q);
      }
      const name = ((c.name && String(c.name).trim()) || `Prajurit (${c.id})`).toLowerCase();
      const id = String(c.id || '').trim().toLowerCase();
      const unit = String(c.unit || '').trim().toLowerCase();
      const rank = String(c.rank || '').trim().toLowerCase();
      return name.includes(q) || id.includes(q) || unit.includes(q) || rank.includes(q);
    });
  }, [contacts, debouncedContactSearch]);

  const visibleModalContacts = useMemo(() => {
    return filteredModalContacts.slice(0, modalDisplayLimit);
  }, [filteredModalContacts, modalDisplayLimit]);

  const runProbe = (cleanNrp: string) => {
    if (cleanNrp.length !== 6) {
      setProbeStatus('idle');
      return;
    }
    setProbeStatus('checking');
    p2pManager.probePeer(cleanNrp).then((res) => {
      setProbeStatus(res.online ? 'online' : 'offline');
    });
  };

  const handleNrpChange = (val: string) => {
    const clean = normalizeNrp(val).slice(0, 6);
    setNewNrp(clean);
    setError('');
    if (clean.length === 6) {
      const existing = contacts.find((c) => normalizeNrp(c.id) === clean);
      if (existing) {
        if (!newName.trim() && existing.name) setNewName(existing.name);
        if (!newUnit.trim() && existing.unit) setNewUnit(existing.unit);
      }
    }
    runProbe(clean);
  };

  const handleSaveContact = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNrp = normalizeNrp(newNrp);
    if (!cleanNrp || !newName.trim() || !newUnit.trim()) {
      setError('Semua kolom wajib diisi.');
      return;
    }
    if (cleanNrp.length !== 6) {
      setError('NRP harus tepat 6 digit angka.');
      return;
    }

    const contact: UserProfile = {
      id: cleanNrp,
      name: newName.trim(),
      rank: newName.split(' ')[0] || 'Prajurit',
      unit: newUnit.trim(),
      avatar: '',
      statusText: probeStatus === 'online' ? 'Online di Jaringan P2P' : 'Terdaftar via NRP',
      isOnline: probeStatus === 'online',
    };

    onAddContact(contact);
    onStartChat(contact);
  };

  useEffect(() => {
    const handleQrScanned = (e: any) => {
      let raw = e?.detail;
      if (typeof raw === 'object' && raw !== null) {
        raw = JSON.stringify(raw);
      }
      if (typeof raw === 'string' && raw.trim()) {
        processScannedQrData(raw.trim());
      }
    };

    window.addEventListener('native-qr-scanned', handleQrScanned);
    (window as any).handleQrContactAdd = (rawQrData: string) => {
      if (rawQrData) processScannedQrData(rawQrData);
    };

    return () => {
      window.removeEventListener('native-qr-scanned', handleQrScanned);
      delete (window as any).handleQrContactAdd;
    };
  }, []);

  const processScannedQrData = (rawData: string) => {
    let parsedNrp = '';
    let parsedName = '';
    let parsedUnit = '';
    let parsedRank = '';

    try {
      if (rawData.startsWith('{')) {
        const obj = JSON.parse(rawData);
        parsedNrp = normalizeNrp(obj.nrp || obj.id || '');
        parsedName = obj.name || obj.nama || '';
        parsedUnit = obj.unit || obj.satuan || '';
        parsedRank = obj.rank || parsedName.split(' ')[0] || 'Prajurit';
      } else {
        parsedNrp = normalizeNrp(rawData);
      }
    } catch (err) {
      parsedNrp = normalizeNrp(rawData);
    }

    if (parsedNrp.length !== 6) {
      setError(`QR Code tidak valid (NRP harus 6 digit): ${rawData}`);
      return;
    }

    const contact: UserProfile = {
      id: parsedNrp,
      name: parsedName || `Prajurit (${parsedNrp})`,
      rank: parsedRank || 'Prajurit AU',
      unit: parsedUnit || 'Satuan TNI AU',
      avatar: '',
      statusText: 'Terhubung via QR Code',
      isOnline: true,
    };

    onAddContact(contact);
    onStartChat(contact);
  };

  const handleSimulatedScan = () => {
    processScannedQrData(
      JSON.stringify({
        nrp: '524189',
        name: 'Kolonel Pnb Hendra "Hawk" Kusuma',
        unit: 'Skadron Udara 12',
      })
    );
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || selectedNrps.length === 0) {
      setError('Nama grup dan minimal 1 anggota wajib diisi.');
      return;
    }
    onCreateGroup(groupName.trim(), selectedNrps);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div
        className={`w-full max-w-md rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88dvh] ${
          darkMode ? 'bg-[#111B21] text-white border border-[#222D34]' : 'bg-white text-gray-900'
        }`}
      >
        {/* Header */}
        <div
          className={`px-4 sm:px-5 py-3.5 flex items-center justify-between border-b shrink-0 ${
            darkMode ? 'border-[#222D34] bg-[#202C33]' : 'border-gray-100 bg-gray-50'
          }`}
        >
          <h2 className="text-base font-bold text-[#00A884] truncate pr-2">
            {mode === 'menu' && 'Chat Baru & Kontak'}
            {mode === 'add' && 'Tambah Kontak NRP Baru'}
            {mode === 'scan' && 'Scan QR NRP Prajurit'}
            {mode === 'group' && 'Buat Grup Satuan Baru'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center hover:bg-gray-200 dark:hover:bg-gray-700 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content based on mode */}
        {mode === 'menu' && (
          <div className="p-4 space-y-3 overflow-y-auto flex-1">
            <div className="space-y-2 mb-4">
              <button
                type="button"
                onClick={() => setMode('add')}
                className={`w-full flex items-center gap-3.5 p-3 rounded-xl border transition-colors ${
                  darkMode ? 'bg-[#202C33] border-[#374248] hover:bg-[#2A3942]' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div className="text-left min-w-0">
                  <h4 className="text-sm font-bold truncate">Tambah Kontak NRP Baru</h4>
                  <p className="text-xs text-gray-400 truncate">Masukkan 6 digit NRP rekan prajurit</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode('scan')}
                className={`w-full flex items-center gap-3.5 p-3 rounded-xl border transition-colors ${
                  darkMode ? 'bg-[#202C33] border-[#374248] hover:bg-[#2A3942]' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="text-left min-w-0">
                  <h4 className="text-sm font-bold truncate">Scan QR NRP Prajurit</h4>
                  <p className="text-xs text-gray-400 truncate">Pindai kartu identitas QR rekan</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode('group')}
                className={`w-full flex items-center gap-3.5 p-3 rounded-xl border transition-colors ${
                  darkMode ? 'bg-[#202C33] border-[#374248] hover:bg-[#2A3942]' : 'bg-gray-50 border-gray-200 hover:bg-gray-100'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="text-left min-w-0">
                  <h4 className="text-sm font-bold truncate">Grup Baru (Satuan)</h4>
                  <p className="text-xs text-gray-400 truncate">Buat grup obrolan taktis multi-NRP</p>
                </div>
              </button>
            </div>

            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                Direktori &amp; Kontak ({filteredModalContacts.length})
              </span>
            </div>

            <div
              className={`flex items-center gap-2 px-3 py-2 rounded-xl border mb-3 transition-colors ${
                darkMode ? 'bg-[#202C33] border-[#374248] text-gray-200' : 'bg-gray-50 border-gray-200 text-gray-800'
              }`}
            >
              <Search className="w-4 h-4 text-gray-400 shrink-0" />
              <input
                type="text"
                placeholder="Cari nama atau NRP prajurit..."
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
                className="bg-transparent text-xs sm:text-sm w-full focus:outline-none placeholder-gray-400"
              />
              {contactSearch && (
                <button
                  type="button"
                  onClick={() => setContactSearch('')}
                  className="text-gray-400 hover:text-gray-200 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="space-y-2">
              {filteredModalContacts.length === 0 ? (
                <div className="text-center py-6 text-xs text-gray-400">
                  {contactSearch ? 'NRP atau nama tidak ditemukan' : 'Memuat direktori prajurit...'}
                </div>
              ) : (
                visibleModalContacts.map((c) => {
                  const displayName = (c.name && c.name.trim()) || `Prajurit (${c.id})`;
                  return (
                    <div
                      key={c.nrp || c.id}
                      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 60px' }}
                      onClick={() => onStartChat(c)}
                      className={`flex items-center gap-3.5 p-2.5 rounded-xl cursor-pointer transition-colors ${
                        darkMode ? 'hover:bg-[#202C33]' : 'hover:bg-gray-100'
                      }`}
                    >
                      {c.avatar ? (
                        <img
                          src={c.avatar}
                          alt={displayName}
                          loading="lazy"
                          className="w-11 h-11 rounded-full object-cover border shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-base shrink-0">
                          {getInitial(displayName)}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-bold truncate">{displayName}</h4>
                        <p className="text-xs text-[#00A884] font-medium truncate">{c.unit || c.rank || 'TNI AU'}</p>
                        <p className="text-[10px] text-gray-400 font-mono tabular-nums">NRP: {c.id}</p>
                      </div>
                    </div>
                  );
                })
              )}

              {modalDisplayLimit < filteredModalContacts.length && (
                <div className="pt-2 pb-1 text-center">
                  <button
                    type="button"
                    onClick={() => setModalDisplayLimit((prev) => Math.min(prev + 50, filteredModalContacts.length))}
                    className={`w-full py-2 px-3 rounded-xl text-xs font-semibold border ${
                      darkMode
                        ? 'bg-[#202C33] hover:bg-[#2A3942] text-[#00A884] border-[#374248]'
                        : 'bg-gray-50 hover:bg-gray-100 text-[#008069] border-gray-200'
                    }`}
                  >
                    Tampilkan lebih banyak (+50)
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {mode === 'add' && (
          <form onSubmit={handleSaveContact} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="text-xs text-[#00A884] font-semibold mb-1 flex items-center gap-1"
            >
              ← Kembali ke Menu
            </button>

            <div>
              <label className="block text-xs font-semibold text-gray-400 mb-1">Nomor NRP (Wajib 6 Digit Angka)</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="cth: 524189"
                  value={newNrp}
                  onChange={(e) => handleNrpChange(e.target.value)}
                  className={`flex-1 min-w-0 px-4 py-2.5 rounded-xl border text-sm font-mono tracking-wider focus:outline-none ${
                    darkMode ? 'bg-[#202C33] border-[#374248] text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                  }`}
                />
                {newNrp.length === 6 && (
                  <button
                    type="button"
                    onClick={() => runProbe(newNrp)}
                    disabled={probeStatus === 'checking'}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-semibold shrink-0 transition-colors ${
                      darkMode
                        ? 'bg-[#202C33] border-[#374248] text-[#00A884] hover:bg-[#2A3942]'
                        : 'bg-gray-50 border-gray-200 text-[#008069] hover:bg-gray-100'
                    }`}
                    title="Cek Ulang Status NRP"
                  >
                    {probeStatus === 'checking' ? 'Mengecek...' : 'Cek Ulang'}
                  </button>
                )}
              </div>
              {probeStatus === 'checking' && (
                <div className="flex items-center gap-1.5 text-xs text-amber-400 mt-2 font-medium">
                  <RotateCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Mengecek NRP wau-nrp-{newNrp} di jaringan P2P...</span>
                </div>
              )}
              {probeStatus === 'online' && (
                <div className="flex items-center gap-1.5 text-xs text-[#00A884] mt-2 font-medium">
                  <Wifi className="w-3.5 h-3.5 shrink-0" />
                  <span>NRP Online &amp; siap terhubung P2P (wau-nrp-{newNrp})</span>
                </div>
              )}
              {probeStatus === 'offline' && (
                <div className="flex items-start gap-1.5 text-xs text-amber-500 mt-2 font-medium">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Perangkat rekan sedang offline / layar terkunci (tetap dapat disimpan; pesan terkirim otomatis saat aktif).
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-400 mb-1">Nama &amp; Pangkat</label>
              <input
                type="text"
                placeholder="cth: Mayor Tek Agus Prasetyo"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none ${
                  darkMode ? 'bg-[#202C33] border-[#374248] text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                }`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-400 mb-1">Satuan / Kesatuan</label>
              <input
                type="text"
                placeholder="cth: Depohar 40"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none ${
                  darkMode ? 'bg-[#202C33] border-[#374248] text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                }`}
              />
            </div>

            {error && <p className="text-xs text-red-400 font-medium">{error}</p>}

            <button
              type="submit"
              className="w-full py-3 bg-[#00A884] hover:bg-[#008f72] text-white text-sm font-bold rounded-xl shadow mt-2"
            >
              Simpan &amp; Mulai Chat
            </button>
          </form>
        )}

        {mode === 'scan' && (
          <div className="p-5 flex flex-col items-center text-center space-y-4 overflow-y-auto flex-1">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="self-start text-xs text-[#00A884] font-semibold flex items-center gap-1"
            >
              ← Kembali ke Menu
            </button>

            <div className="w-56 h-56 sm:w-64 sm:h-64 bg-black rounded-2xl border-2 border-[#00A884] relative overflow-hidden flex items-center justify-center shadow-xl shrink-0">
              <div className="absolute inset-0 border-4 border-dashed border-[#00A884]/50 animate-pulse m-5 rounded-xl" />
              <p className="text-xs text-gray-300 z-10 px-4">Arahkan kamera ke QR Code Kartu NRP Rekan Prajurit</p>
            </div>

            {error && <p className="text-xs text-red-400 font-medium">{error}</p>}

            <button
              type="button"
              onClick={handleSimulatedScan}
              className="px-6 py-3 bg-[#00A884] hover:bg-[#008f72] text-white text-xs font-bold rounded-xl shadow"
            >
              Simulasikan Scan Sukses (NRP: 524189)
            </button>
          </div>
        )}

        {mode === 'group' && (
          <form onSubmit={handleCreateGroupSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
            <button
              type="button"
              onClick={() => setMode('menu')}
              className="text-xs text-[#00A884] font-semibold mb-1 flex items-center gap-1"
            >
              ← Kembali ke Menu
            </button>

            <div>
              <label className="block text-xs font-semibold text-gray-400 mb-1">Nama Grup Satuan</label>
              <input
                type="text"
                placeholder="cth: Tim Alpha Pengamanan VVIP"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className={`w-full px-4 py-2.5 rounded-xl border text-sm focus:outline-none ${
                  darkMode ? 'bg-[#202C33] border-[#374248] text-white' : 'bg-gray-50 border-gray-200 text-gray-900'
                }`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-semibold text-gray-400">
                  Pilih Anggota NRP ({selectedNrps.length} dipilih):
                </label>
              </div>

              <div
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border mb-2 transition-colors ${
                  darkMode ? 'bg-[#202C33] border-[#374248] text-gray-200' : 'bg-gray-50 border-gray-200 text-gray-800'
                }`}
              >
                <Search className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                <input
                  type="text"
                  placeholder="Cari nama atau NRP prajurit..."
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  className="bg-transparent text-xs w-full focus:outline-none placeholder-gray-400"
                />
                {contactSearch && (
                  <button
                    type="button"
                    onClick={() => setContactSearch('')}
                    className="text-gray-400 hover:text-gray-200 shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-44 overflow-y-auto">
                {filteredModalContacts.map((c) => {
                  const isSelected = selectedNrps.includes(c.id);
                  const displayName = (c.name && c.name.trim()) || `Prajurit (${c.id})`;
                  return (
                    <div
                      key={c.nrp || c.id}
                      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 50px' }}
                      onClick={() => {
                        if (isSelected) {
                          setSelectedNrps(selectedNrps.filter((id) => id !== c.id));
                        } else {
                          setSelectedNrps([...selectedNrps, c.id]);
                        }
                      }}
                      className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer border transition-colors ${
                        isSelected
                          ? 'border-[#00A884] bg-[#00A884]/10'
                          : darkMode ? 'border-[#374248] bg-[#202C33]' : 'border-gray-200 bg-gray-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {c.avatar ? (
                          <img
                            src={c.avatar}
                            alt={displayName}
                            loading="lazy"
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-sm shrink-0">
                            {getInitial(displayName)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <h4 className="text-xs font-bold truncate">{displayName}</h4>
                          <p className="text-[10px] text-gray-400 font-mono tabular-nums">NRP: {c.id}</p>
                        </div>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-[#00A884] border-[#00A884] text-white' : 'border-gray-400'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5" />}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {error && <p className="text-xs text-red-400 font-medium">{error}</p>}

            <button
              type="submit"
              className="w-full py-3 bg-[#00A884] hover:bg-[#008f72] text-white text-sm font-bold rounded-xl shadow mt-2"
            >
              Buat Grup Satuan
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
