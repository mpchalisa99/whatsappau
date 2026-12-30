export interface UserProfile {
  id: string; // Peer ID / 6-digit NRP (e.g. "524189")
  nrp?: string; // 6-digit NRP alias
  name: string;
  rank: string; // e.g. "Kolonel Pnb", "Mayor Lek", "Lettu Tek", "Serka"
  unit: string; // e.g. "Skadron Udara 11", "Kosek IKN", "Sopsau"
  avatar: string;
  statusText: string;
  isOnline: boolean;
  lastSeen?: string;
  phone?: string;
  searchKey?: string;
}

export type MessageType =
  | 'text'
  | 'image'
  | 'voice'
  | 'document'
  | 'location'
  | 'contact'
  | 'missed_call';

export interface MessageReaction {
  emoji: string;
  userId: string;
  userName: string;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
  type: MessageType;
  mediaUrl?: string;
  fileName?: string;
  fileSize?: string;
  mimeType?: string;
  fileId?: string;
  totalChunks?: number;
  transferProgress?: number;
  transferMode?: 'upload' | 'download';
  duration?: number; // for voice note in seconds
  location?: { lat: number; lng: number; address: string };
  contact?: { name: string; phone: string; unit: string };
  callType?: 'voice' | 'video';
  status: 'sent' | 'delivered' | 'read' | 'failed';
  errorText?: string;
  replyTo?: {
    id: string;
    senderName: string;
    text: string;
  };
  reactions?: MessageReaction[];
  isStarred?: boolean;
  isEdited?: boolean;
  isDeleted?: boolean;
  isForwarded?: boolean;
  isPinned?: boolean;
  deliveredBy?: string[];
  readBy?: string[];
  expiresAt?: number;
  groupId?: string;
  group_id?: string;
}

export type CallAction = 'RINGING' | 'ANSWERED' | 'HANGUP';

export interface CallParticipant {
  peerNrp: string;
  peerName: string;
  rank: string;
  avatar: string;
  remoteStream: MediaStream | null;
  status: 'calling' | 'ringing' | 'connecting' | 'connected';
}

export interface Chat {
  id: string; // peerId or groupId
  isGroup: boolean;
  name: string;
  rank?: string;
  unit?: string;
  avatar: string;
  lastMessage?: string;
  lastMessageTime?: number;
  lastSenderId?: string;
  lastMessageStatus?: 'sent' | 'delivered' | 'read' | 'failed';
  lastMessageType?: MessageType;
  unreadCount: number;
  isPinned?: boolean;
  isFavorite?: boolean;
  isArchived?: boolean;
  isMuted?: boolean;
  disappearingSeconds?: number; // 0 = off, 86400 = 24h, 604800 = 7d
  isOnline?: boolean;
  participants?: UserProfile[];
  phone?: string;
  draft?: string;
}

export interface StatusStory {
  id: string;
  userId: string;
  userName: string;
  rank: string;
  avatar: string;
  timestamp: number;
  mediaUrl?: string;
  caption?: string;
  type: 'text' | 'image';
  bgColor?: string;
  viewed: boolean;
}

export interface CallRecord {
  id: string;
  peerId: string;
  name: string;
  rank: string;
  avatar: string;
  type: 'voice' | 'video';
  direction: 'incoming' | 'outgoing' | 'missed';
  status?: 'answered' | 'missed' | 'rejected';
  timestamp: number;
  duration?: string;
  durationSec?: number;
}

export interface CommunityGroup {
  id: string;
  name: string;
  description: string;
  avatar: string;
  membersCount: number;
  subGroups: {
    id: string;
    name: string;
    unread: number;
  }[];
}
