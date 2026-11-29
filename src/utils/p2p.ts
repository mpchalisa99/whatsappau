import { Peer, DataConnection, MediaConnection } from 'peerjs';
import { UserProfile, Message, CallRecord, Chat, StatusStory, CommunityGroup } from '../types';
import { generateECDHKeyPair, importPeerPublicKey, deriveSharedAESKey, encryptMessage, decryptMessage, KeyPairData } from './crypto';

// Initial default military colleagues for instant P2P/simulated communication using 6-digit NRP
export const INITIAL_CONTACTS: UserProfile[] = [
  {
    id: '719203',
    name: 'Kolonel Pnb Budi "Eagle" Santoso',
    rank: 'Kolonel Pnb',
    unit: 'Skadron Udara 11 (Sukhoi Su-35)',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    statusText: 'Terbang tinggi demi kedaulatan NKRI 🇮🇩',
    isOnline: true,
  },
  {
    id: '829104',
    name: 'Mayor Lek Siti "Radar" Rahmawati',
    rank: 'Mayor Lek',
    unit: 'Satrad 224 Kwandang (Kosek II)',
    avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80',
    statusText: 'Sektor udara terpantau aman.',
    isOnline: true,
  },
  {
    id: '938412',
    name: 'Lettu Tek Joko "Mechanic" Prasetyo',
    rank: 'Lettu Tek',
    unit: 'Depo Pemeliharaan 10 (Depohar 10)',
    avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&auto=format&fit=crop&q=80',
    statusText: 'Maintenance mesin F-16 selesai.',
    isOnline: false,
    lastSeen: 'Hari ini pukul 02:15',
  },
  {
    id: '649281',
    name: 'Serka Bambang "Falcon" Pamungkas',
    rank: 'Serka',
    unit: 'Satuan Bravo 90 (Kopasgat)',
    avatar: 'https://images.unsplash.com/photo-1492562080023-ab3db95bfbce?w=150&auto=format&fit=crop&q=80',
    statusText: 'Siaga tempur medan latihan.',
    isOnline: true,
  },
];

export const INITIAL_COMMUNITIES: CommunityGroup[] = [
  {
    id: 'com-1',
    name: 'Komando Operasi Udara Nasional (Koopsudnas)',
    description: 'Grup komando utama operasi pertahanan udara dan pengamanan wilayah kedaulatan udara Republik Indonesia.',
    avatar: 'https://images.unsplash.com/photo-1541185933-ef5d8ed016c2?w=150&auto=format&fit=crop&q=80',
    membersCount: 1420,
    subGroups: [
      { id: 'sg-1', name: '📢 Pengumuman Markas Besar', unread: 3 },
      { id: 'sg-2', name: '🚁 Skuadron Tempur & Angkut', unread: 12 },
      { id: 'sg-3', name: '📡 Radar & Hanud Satuan', unread: 0 },
    ],
  },
  {
    id: 'com-2',
    name: 'Satuan Pertahanan Pangkalan (Kopasgat)',
    description: 'Komando Pasukan Gerak Cepat Angkatan Udara - Hardha Marutha.',
    avatar: 'https://images.unsplash.com/photo-1579783902614-a3fb3927b675?w=150&auto=format&fit=crop&q=80',
    membersCount: 890,
    subGroups: [
      { id: 'sg-4', name: '🎯 Taktik Tempur Darat', unread: 5 },
      { id: 'sg-5', name: '🪂 SAR & Evakuasi Udara', unread: 1 },
    ],
  },
];

export const INITIAL_STATUSES: StatusStory[] = [
  {
    id: 'st-1',
    userId: '719203',
    userName: 'Kolonel Pnb Budi "Eagle"',
    rank: 'Kolonel Pnb',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
    timestamp: Date.now() - 1000 * 60 * 45,
    mediaUrl: 'https://images.unsplash.com/photo-1517976487541-764426548c3b?w=800&auto=format&fit=crop&q=80',
    caption: 'Briefing misi pagi bersama flight member Skadron 11. Swa Bhuwana Paksa! ✈️',
    type: 'image',
    viewed: false,
  },
  {
    id: 'st-2',
    userId: '829104',
    userName: 'Mayor Lek Siti "Radar"',
    rank: 'Mayor Lek',
    avatar: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&auto=format&fit=crop&q=80',
    timestamp: Date.now() - 1000 * 60 * 180,
    caption: 'Memantau pergerakan sektor udara timur nusantara. Aman terkendali.',
    type: 'text',
    bgColor: '#005C4B',
    viewed: true,
  },
];

export const INITIAL_CHATS: Chat[] = INITIAL_CONTACTS.map((c, idx) => ({
  id: c.id,
  isGroup: false,
  name: c.name,
  rank: c.rank,
  unit: c.unit,
  avatar: c.avatar,
  lastMessage: idx === 0 ? 'Siap Komandan, rute penerbangan sudah dienkripsi AES-256.' : idx === 1 ? 'Radar deteksi echo pada koordinat 02.45S 106.8E.' : 'Laporan perbaikan selesai.',
  lastMessageTime: Date.now() - 1000 * 60 * (idx + 1) * 15,
  unreadCount: idx === 0 ? 1 : 0,
  isPinned: idx === 0,
}));

export const INITIAL_MESSAGES: Record<string, Message[]> = {
  '719203': [
    {
      id: 'm-1',
      chatId: '719203',
      senderId: '719203',
      senderName: 'Kolonel Pnb Budi "Eagle"',
      text: 'Selamat pagi Komandan, laporan latihan terbang formasi Sukhoi Su-35 berjalan lancar.',
      timestamp: Date.now() - 1000 * 60 * 60,
      type: 'text',
      status: 'read',
    },
    {
      id: 'm-2',
      chatId: '719203',
      senderId: 'ME',
      senderName: 'Saya',
      text: 'Bagus Kolonel. Pastikan semua log telemetri dienkripsi dengan kunci AES-256.',
      timestamp: Date.now() - 1000 * 60 * 50,
      type: 'text',
      status: 'read',
    },
    {
      id: 'm-3',
      chatId: '719203',
      senderId: '719203',
      senderName: 'Kolonel Pnb Budi "Eagle"',
      text: 'Siap Komandan, rute penerbangan sudah dienkripsi AES-256.',
      timestamp: Date.now() - 1000 * 60 * 15,
      type: 'text',
      status: 'delivered',
      reactions: [{ emoji: '🫡', userId: 'ME', userName: 'Saya' }],
    },
  ],
  '829104': [
    {
      id: 'm-4',
      chatId: '829104',
      senderId: '829104',
      senderName: 'Mayor Lek Siti "Radar"',
      text: 'Radar deteksi echo pada koordinat 02.45S 106.8E.',
      timestamp: Date.now() - 1000 * 60 * 120,
      type: 'text',
      status: 'read',
    },
  ],
};
