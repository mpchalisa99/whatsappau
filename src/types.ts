export interface UserProfile {
  id: string; // Peer ID / Personnel Number (e.g. "AU-849201")
  name: string;
  rank: string; // e.g. "Kolonel Pnb", "Mayor Lek", "Lettu Tek", "Serka"
  unit: string; // e.g. "Skadron Udara 11", "Kosek IKN", "Sopsau"
  avatar: string;
  statusText: string;
  isOnline: boolean;
  lastSeen?: string;
}

export type MessageType = 'text' | 'image' | 'voice' | 'document' | 'location' | 'contact';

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
  duration?: number; // for voice note in seconds
  location?: { lat: number; lng: number; address: string };
  contact?: { name: string; phone: string; unit: string };
  status: 'sent' | 'delivered' | 'read';
  replyTo?: {
    id: string;
    senderName: string;
    text: string;
  };
  reactions?: MessageReaction[];
  isStarred?: boolean;
}

export type CallAction = 'RINGING' | 'ANSWERED' | 'HANGUP';

export interface Chat {
  id: string; // peerId or groupId
  isGroup: boolean;
  name: string;
  rank?: string;
  unit?: string;
  avatar: string;
  lastMessage?: string;
  lastMessageTime?: number;
  unreadCount: number;
  isPinned?: boolean;
  isFavorite?: boolean;
  participants?: UserProfile[];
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
  timestamp: number;
  duration?: string;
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
