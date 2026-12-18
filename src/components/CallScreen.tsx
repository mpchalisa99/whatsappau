import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Volume2,
  VolumeX,
  Shield,
  SwitchCamera,
  UserPlus,
  Users,
  Search,
  X,
} from 'lucide-react';
import { CallParticipant, UserProfile } from '../types';
import { p2pManager, normalizeNrp } from '../utils/p2pManager';

const TRANSPARENT_POSTER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

interface CallScreenProps {
  peerNrp: string;
  peerName: string;
  rank: string;
  avatar: string;
  type: 'voice' | 'video';
  direction: 'incoming' | 'outgoing';
  callStatus: 'calling' | 'ringing' | 'connecting' | 'connected';
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  remoteStreamsByNrp?: Record<string, MediaStream>;
  remoteStreamVersion?: number;
  participants?: CallParticipant[];
  directoryPeers?: UserProfile[];
  currentUserNrp?: string;
  darkMode: boolean;
  onSwitchCamera?: (targetFacing: 'user' | 'environment') => Promise<void> | void;
  onUpgradeToVideo?: () => Promise<void> | void;
  onAddParticipant?: (targetNrp: string) => Promise<{ ok: boolean; error?: string }>;
  onEndCall: () => void;
}

const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

interface PeerMediaTileProps {
  participant: CallParticipant;
  stream: MediaStream | null;
  videoTrack?: any;
  callType: 'voice' | 'video';
  streamVersion?: number;
  playUnlockSeq?: number;
  onAudioBlocked?: () => void;
  onAudioUnlocked?: () => void;
}

const PeerMediaTile: React.FC<PeerMediaTileProps> = ({
  participant,
  stream,
  videoTrack,
  callType,
  streamVersion = 0,
  playUnlockSeq = 0,
  onAudioBlocked,
  onAudioUnlocked,
}) => {
  const tileVideoRef = useRef<HTMLVideoElement>(null);
  const onAudioBlockedRef = useRef(onAudioBlocked);
  onAudioBlockedRef.current = onAudioBlocked;
  const onAudioUnlockedRef = useRef(onAudioUnlocked);
  onAudioUnlockedRef.current = onAudioUnlocked;
  const [hasVideoTrack, setHasVideoTrack] = useState(false);

  useEffect(() => {
    const el = tileVideoRef.current;

    // LiveKit track attachment path (calls track.attach(videoElement) cleanly)
    if (videoTrack && typeof videoTrack.attach === 'function') {
      if (!el) return;
      el.poster = TRANSPARENT_POSTER;
      el.controls = false;
      el.playsInline = true;
      el.autoplay = true;
      el.setAttribute('playsinline', '');
      el.setAttribute('autoplay', '');
      el.muted = false;
      el.volume = 1.0;

      if (!participant.isVideoMuted) {
        try {
          videoTrack.attach(el);
        } catch {}
        setHasVideoTrack(true);
        el.play()
          .then(() => {
            onAudioUnlockedRef.current?.();
          })
          .catch((err: any) => {
            if (err?.name === 'NotAllowedError') {
              onAudioBlockedRef.current?.();
              el.muted = true;
              el.play().catch(() => {});
            }
          });
      } else {
        setHasVideoTrack(false);
      }

      return () => {
        try {
          videoTrack.detach(el);
        } catch {}
      };
    }

    if (!stream) {
      setHasVideoTrack(false);
      if (el && el.srcObject) {
        el.srcObject = null;
      }
      return;
    }

    const syncVideo = (forceRebind: boolean = false) => {
      const videoTracks = stream.getVideoTracks();
      const hasVideo = videoTracks.some((t) => t.readyState !== 'ended');
      setHasVideoTrack(hasVideo);

      const videoEl = tileVideoRef.current;
      if (!videoEl) return;

      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      } else if (forceRebind && (videoEl.videoWidth === 0 || videoEl.readyState < 2 || videoEl.paused)) {
        videoEl.srcObject = null;
        videoEl.srcObject = stream;
      }
      videoEl.poster = TRANSPARENT_POSTER;
      videoEl.controls = false;
      videoEl.playsInline = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('autoplay', '');
      videoEl.volume = 1.0;
      videoEl.muted = false;

      if (callType === 'video' || stream.getTracks().length > 0) {
        videoEl
          .play()
          .then(() => {
            onAudioUnlockedRef.current?.();
          })
          .catch((err: any) => {
            if (err?.name === 'NotAllowedError') {
              onAudioBlockedRef.current?.();
              videoEl.muted = true;
              videoEl.play().catch(() => {});
            }
          });
      }
    };

    syncVideo(false);

    const boundTracks = new Set<MediaStreamTrack>();
    const onTrackUnmute = () => syncVideo(true);
    const onTrackStateChange = () => syncVideo(false);
    const bindTrackEvents = () => {
      stream.getTracks().forEach((track) => {
        if (boundTracks.has(track)) return;
        boundTracks.add(track);
        track.addEventListener('unmute', onTrackUnmute);
        track.addEventListener('mute', onTrackStateChange);
        track.addEventListener('ended', onTrackStateChange);
      });
    };

    const handleTrackChange = () => {
      bindTrackEvents();
      syncVideo(true);
    };

    bindTrackEvents();
    stream.addEventListener('addtrack', handleTrackChange);
    stream.addEventListener('removetrack', handleTrackChange);
    return () => {
      stream.removeEventListener('addtrack', handleTrackChange);
      stream.removeEventListener('removetrack', handleTrackChange);
      boundTracks.forEach((track) => {
        track.removeEventListener('unmute', onTrackUnmute);
        track.removeEventListener('mute', onTrackStateChange);
        track.removeEventListener('ended', onTrackStateChange);
      });
    };
  }, [videoTrack, participant.isVideoMuted, stream, callType, streamVersion, playUnlockSeq, participant.status]);

  const showVideo =
    callType === 'video' && !participant.isVideoMuted && hasVideoTrack && Boolean(videoTrack || stream);

  const statusText =
    participant.status === 'connected'
      ? 'Terhubung'
      : participant.status === 'ringing'
      ? 'Berdering...'
      : participant.status === 'connecting'
      ? 'Menghubungkan...'
      : 'Memanggil...';

  return (
    <div className="relative w-full h-full min-h-[120px] bg-[#111B21] rounded-2xl overflow-hidden border border-[#222D34] shadow-lg flex items-center justify-center">
      <video
        ref={tileVideoRef}
        data-peer-nrp={normalizeNrp(participant.peerNrp)}
        poster={TRANSPARENT_POSTER}
        autoPlay
        playsInline
        controls={false}
        disablePictureInPicture
        onLoadedMetadata={() => {
          tileVideoRef.current?.play().catch(() => {});
        }}
        onCanPlay={() => {
          tileVideoRef.current?.play().catch(() => {});
        }}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-150 ${
          showVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {!showVideo && (
        <div className="relative z-10 flex flex-col items-center justify-center px-2 text-center">
          {participant.avatar ? (
            <img
              src={participant.avatar}
              alt={participant.peerName}
              className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover border-2 border-[#00A884] mb-2"
            />
          ) : (
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-2xl sm:text-3xl mb-2">
              {getInitial(participant.peerName)}
            </div>
          )}
          <span className="text-xs font-semibold text-white truncate max-w-[140px]">
            {participant.peerName}
          </span>
          <span className="text-[10px] font-mono text-gray-400 tabular-nums">
            NRP {participant.peerNrp}
          </span>
          <span
            className={`mt-1 text-[10px] font-medium px-2 py-0.5 rounded-full ${
              participant.status === 'connected'
                ? 'bg-[#00A884]/15 text-[#25D366]'
                : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {statusText}
          </span>
        </div>
      )}

      {/* Bottom label overlay when showing video */}
      {showVideo && (
        <div className="absolute bottom-2 left-2 right-2 z-10 flex items-center justify-between pointer-events-none">
          <span className="bg-black/65 backdrop-blur-xs text-white text-[11px] font-medium px-2 py-0.5 rounded-lg truncate max-w-[85%]">
            {participant.peerName}
          </span>
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${
              participant.status === 'connected' ? 'bg-[#25D366]' : 'bg-amber-400 animate-pulse'
            }`}
          />
        </div>
      )}
    </div>
  );
};

export const CallScreen: React.FC<CallScreenProps> = ({
  peerNrp,
  peerName,
  rank,
  avatar,
  type,
  callStatus,
  localStream,
  remoteStream,
  remoteStreamsByNrp,
  remoteStreamVersion = 0,
  participants,
  directoryPeers = [],
  currentUserNrp = '',
  onSwitchCamera,
  onUpgradeToVideo,
  onAddParticipant,
  onEndCall,
}) => {
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(type === 'video');
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const [isUpgradingVideo, setIsUpgradingVideo] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [playUnlockSeq, setPlayUnlockSeq] = useState(0);
  const [livekitStatus, setLivekitStatus] = useState(() => p2pManager.getLiveKitStatus());

  // Add-participant modal state
  const [showAddParticipant, setShowAddParticipant] = useState(false);
  const [participantSearch, setParticipantSearch] = useState('');
  const [addingTargetNrp, setAddingTargetNrp] = useState<string | null>(null);
  const [participantNotice, setParticipantNotice] = useState<string | null>(null);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const prevTypeRef = useRef(type);

  const cleanPrimaryNrp = normalizeNrp(peerNrp);
  const effectiveRemoteStream =
    remoteStream ||
    (cleanPrimaryNrp ? remoteStreamsByNrp?.[cleanPrimaryNrp] : undefined) ||
    p2pManager.remoteStream;
  const livekitVideoTracks = livekitStatus.active ? p2pManager.getLiveKitVideoTracksByNrp() : {};
  const localLiveKitTrack = livekitStatus.active ? p2pManager.getLiveKitLocalVideoTrack() : null;
  const effectiveRemotePeers: CallParticipant[] =
    participants && participants.length > 0
      ? participants.map((p) => {
          const cleanP = normalizeNrp(p.peerNrp);
          const mappedStream =
            (cleanP ? remoteStreamsByNrp?.[cleanP] : undefined) ||
            remoteStreamsByNrp?.[p.peerNrp] ||
            p.remoteStream ||
            (cleanP ? p2pManager.remoteStreamsByNrp?.[cleanP] : undefined) ||
            null;
          const mappedVideoTrack =
            p.videoTrack ||
            (cleanP ? livekitVideoTracks[cleanP] : undefined) ||
            livekitVideoTracks[p.peerNrp] ||
            null;
          return {
            ...p,
            remoteStream: mappedStream,
            videoTrack: mappedVideoTrack,
          };
        })
      : [
          {
            peerNrp,
            peerName,
            rank,
            avatar,
            remoteStream: effectiveRemoteStream,
            videoTrack: cleanPrimaryNrp ? livekitVideoTracks[cleanPrimaryNrp] || null : null,
            status: callStatus,
          },
        ];
  const isGroupGrid = effectiveRemotePeers.length >= 2;
  const totalParticipants = Math.max(1 + effectiveRemotePeers.length, livekitStatus.active ? livekitStatus.participantCount : 1);
  const primaryRemotePeer = effectiveRemotePeers[0];
  const primaryRemoteVideoTrack = primaryRemotePeer?.videoTrack || null;
  const hasPrimaryRemoteVideo = Boolean(
    !primaryRemotePeer?.isVideoMuted &&
      (primaryRemoteVideoTrack ||
        (effectiveRemoteStream &&
          (effectiveRemoteStream.getVideoTracks().length > 0 || !livekitStatus.active)))
  );
  const hasLocalVideoTrack = Boolean(
    (localLiveKitTrack && !isVideoOff) || (localStream && localStream.getVideoTracks().length > 0)
  );

  // Auto-enable speaker and keep camera active (not slashed) on video call start/upgrade
  useEffect(() => {
    if (type === 'video') {
      setIsSpeakerOn(true);
      setIsVideoOff(false);
    }
    prevTypeRef.current = type;
  }, [type]);

  useEffect(() => {
    const handleAudioUnlocked = () => {
      setAudioBlocked(false);
      setPlayUnlockSeq((n) => n + 1);
    };
    window.addEventListener('waau-audio-unlocked', handleAudioUnlocked);
    return () => {
      window.removeEventListener('waau-audio-unlocked', handleAudioUnlocked);
    };
  }, []);

  const playRemoteMedia = () => {
    setAudioBlocked(false);
    setPlayUnlockSeq((n) => n + 1);
    p2pManager.unlockAudioPlaybackNow();

    const streamToPlay = effectiveRemoteStream;
    if (!streamToPlay) return;

    if (type === 'video' && !isGroupGrid && remoteVideoRef.current) {
      const videoElement = remoteVideoRef.current;
      if (videoElement.srcObject !== streamToPlay) {
        videoElement.srcObject = streamToPlay;
      }
      videoElement.muted = false;
      videoElement.volume = 1.0;
      videoElement.playsInline = true;
      videoElement
        .play()
        .then(() => setAudioBlocked(false))
        .catch((err: any) => {
          if (err?.name === 'NotAllowedError') {
            setAudioBlocked(true);
            videoElement.muted = true;
            videoElement.play().catch(() => {});
          }
        });
    }

    if (remoteAudioRef.current) {
      const audioElement = remoteAudioRef.current;
      if (audioElement.srcObject !== streamToPlay) {
        audioElement.srcObject = streamToPlay;
      }
      audioElement.muted = type === 'video';
      audioElement.volume = 1.0;
      (audioElement as any).playsInline = true;
      if (type === 'voice') {
        audioElement
          .play()
          .then(() => setAudioBlocked(false))
          .catch((err: any) => {
            if (err?.name === 'NotAllowedError') {
              setAudioBlocked(true);
            }
          });
      }
    }
  };

  useEffect(() => {
    const handleLiveKitState = (evt: Event) => {
      const detail = (evt as CustomEvent).detail;
      if (detail) {
        setLivekitStatus(detail);
      } else {
        setLivekitStatus(p2pManager.getLiveKitStatus());
      }
    };
    setLivekitStatus(p2pManager.getLiveKitStatus());
    window.addEventListener('waau-livekit-state', handleLiveKitState);
    return () => {
      window.removeEventListener('waau-livekit-state', handleLiveKitState);
    };
  }, []);

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;

    if (localLiveKitTrack && typeof localLiveKitTrack.attach === 'function' && !isVideoOff) {
      el.muted = true;
      el.playsInline = true;
      el.autoplay = true;
      el.setAttribute('playsinline', '');
      el.setAttribute('autoplay', '');
      try {
        localLiveKitTrack.attach(el);
      } catch {}
      el.play().catch(() => {});
      return () => {
        try {
          localLiveKitTrack.detach(el);
        } catch {}
      };
    }

    if (localStream && hasLocalVideoTrack && !isVideoOff) {
      el.srcObject = localStream;
      el.muted = true;
      el.playsInline = true;
      el.play().catch(() => {});
    }
  }, [localLiveKitTrack, localStream, type, isGroupGrid, hasLocalVideoTrack, isVideoOff, remoteStreamVersion]);

  useEffect(() => {
    if (isGroupGrid || type !== 'video') return;
    const el = remoteVideoRef.current;
    if (!el) return;

    if (primaryRemoteVideoTrack && typeof primaryRemoteVideoTrack.attach === 'function') {
      el.muted = false;
      el.volume = 1.0;
      el.playsInline = true;
      el.autoplay = true;
      el.setAttribute('playsinline', '');
      el.setAttribute('autoplay', '');
      try {
        primaryRemoteVideoTrack.attach(el);
      } catch {}
      el.play().catch((err: any) => {
        if (err?.name === 'NotAllowedError') {
          setAudioBlocked(true);
          el.muted = true;
          el.play().catch(() => {});
        }
      });
      return () => {
        try {
          primaryRemoteVideoTrack.detach(el);
        } catch {}
      };
    }
  }, [primaryRemoteVideoTrack, isGroupGrid, type, hasPrimaryRemoteVideo, remoteStreamVersion, playUnlockSeq]);

  useEffect(() => {
    if (primaryRemoteVideoTrack) return;
    const streamToBind = effectiveRemoteStream;
    if (!streamToBind) return;
    playRemoteMedia();

    const handleAddTrack = () => {
      playRemoteMedia();
    };
    streamToBind.addEventListener('addtrack', handleAddTrack);
    return () => {
      streamToBind.removeEventListener('addtrack', handleAddTrack);
    };
  }, [primaryRemoteVideoTrack, effectiveRemoteStream, type, callStatus, isGroupGrid, remoteStreamVersion]);

  useEffect(() => {
    try {
      (window as any).AndroidBridge?.setSpeakerphone?.(isSpeakerOn);
      (window as any).AndroidBridge?.setSpeakerphoneOn?.(isSpeakerOn);
    } catch (e) {}
  }, [isSpeakerOn, callStatus]);

  useEffect(() => {
    if (callStatus !== 'connected') {
      setDurationSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      setDurationSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [callStatus]);

  useEffect(() => {
    if (!participantNotice) return;
    const t = setTimeout(() => setParticipantNotice(null), 3500);
    return () => clearTimeout(t);
  }, [participantNotice]);

  const toggleMute = () => {
    const nextMuted = !isMuted;
    if (p2pManager.isLiveKitGroupActive) {
      setIsMuted(nextMuted);
      void p2pManager.setLiveKitMicrophoneEnabled(!nextMuted);
      if (localStream) {
        localStream.getAudioTracks().forEach((track) => {
          track.enabled = !nextMuted;
        });
      }
      return;
    }
    if (localStream) {
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
      setIsMuted(nextMuted);
    }
  };

  const handleUpgradeVideoClick = async () => {
    if (isUpgradingVideo || !onUpgradeToVideo) return;
    setIsUpgradingVideo(true);
    try {
      await onUpgradeToVideo();
      setIsVideoOff(false);
      setIsSpeakerOn(true);
    } finally {
      setIsUpgradingVideo(false);
    }
  };

  const toggleVideo = () => {
    if (p2pManager.isLiveKitGroupActive) {
      if (type === 'voice') {
        void handleUpgradeVideoClick();
        return;
      }
      const nextOff = !isVideoOff;
      setIsVideoOff(nextOff);
      void p2pManager.setLiveKitCameraEnabled(!nextOff);
      return;
    }
    if (!localStream) return;
    const videoTracks = localStream.getVideoTracks();
    if (videoTracks.length === 0) {
      void handleUpgradeVideoClick();
      return;
    }
    const nextOff = !isVideoOff;
    videoTracks.forEach((track) => {
      track.enabled = !nextOff;
    });
    setIsVideoOff(nextOff);
  };

  const toggleSpeaker = () => {
    const next = !isSpeakerOn;
    setIsSpeakerOn(next);
    try {
      (window as any).AndroidBridge?.setSpeakerphone?.(next);
      (window as any).AndroidBridge?.setSpeakerphoneOn?.(next);
    } catch (e) {}
    p2pManager.resumeRemoteAudioPlayback();
  };

  const handleFlipCamera = async () => {
    if (isSwitchingCamera || !onSwitchCamera) return;
    if (!hasLocalVideoTrack) {
      await handleUpgradeVideoClick();
      return;
    }
    const nextFacing = cameraFacing === 'user' ? 'environment' : 'user';
    setIsSwitchingCamera(true);
    try {
      await onSwitchCamera(nextFacing);
      setCameraFacing(nextFacing);
    } finally {
      setIsSwitchingCamera(false);
    }
  };

  const handleInvitePeer = async (target: UserProfile) => {
    if (!onAddParticipant || addingTargetNrp) return;
    p2pManager.unlockAudioPlaybackNow();
    setAudioBlocked(false);
    setAddingTargetNrp(target.id);
    try {
      const res = await onAddParticipant(target.id);
      if (res.ok) {
        setParticipantNotice(`Mengundang ${target.name} (${target.id})...`);
        setShowAddParticipant(false);
        setParticipantSearch('');
      } else {
        setParticipantNotice(res.error || 'Gagal menambahkan peserta.');
      }
    } finally {
      setAddingTargetNrp(null);
    }
  };

  const formatDuration = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const activeNrpSet = new Set<string>([
    normalizeNrp(currentUserNrp),
    ...effectiveRemotePeers.map((p) => normalizeNrp(p.peerNrp)),
  ]);

  const inviteCandidates = directoryPeers
    .filter((p) => {
      const cleanId = normalizeNrp(p.id);
      if (!cleanId || activeNrpSet.has(cleanId)) return false;
      const q = participantSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        cleanId.includes(q) ||
        (p.unit && p.unit.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  const headerTitle = isGroupGrid
    ? `Panggilan Grup (${totalParticipants}/4)`
    : peerName;

  const headerSubtitle = isGroupGrid
    ? effectiveRemotePeers.map((p) => p.peerName.split(' ')[0] || p.peerNrp).join(', ')
    : `${rank} · NRP: ${peerNrp}`;

  return (
    <div
      onClick={() => {
        if (audioBlocked) playRemoteMedia();
      }}
      style={{
        paddingTop: 'max(env(safe-area-inset-top), 16px)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 16px)',
      }}
      className="fixed inset-0 h-[100dvh] w-full overflow-hidden z-[90] bg-[#0B141A] flex flex-col justify-between text-white px-4 select-none animate-fadeIn"
    >
      {/* Hidden audio element for remote WebRTC voice audio */}
      <audio ref={remoteAudioRef} data-waau-call-media="true" autoPlay playsInline />

      {/* Top Header info */}
      <div className="flex flex-col items-center pt-1 z-20 flex-shrink-0 w-full max-w-md mx-auto">
        <div className="w-full flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-[#00A884] font-semibold bg-[#00A884]/10 px-2.5 py-1 rounded-full border border-[#00A884]/20 min-w-0 flex-shrink-0">
              <Shield className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">AES-256-GCM</span>
            </div>

            {(isGroupGrid || livekitStatus.active || Boolean(livekitStatus.error)) && (
              <span
                className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border whitespace-nowrap flex-shrink-0 ${
                  livekitStatus.error
                    ? 'bg-red-500/20 text-red-300 border-red-400/45'
                    : livekitStatus.connected
                    ? 'bg-[#00A884]/20 text-[#25D366] border-[#00A884]/45'
                    : 'bg-amber-500/20 text-amber-300 border-amber-400/45'
                }`}
                title={
                  livekitStatus.error ||
                  (livekitStatus.connected
                    ? `LK OK (${livekitStatus.participantCount})`
                    : livekitStatus.stage || 'LK: Sambung Server...')
                }
              >
                {livekitStatus.error
                  ? 'LK ERR'
                  : livekitStatus.connected
                  ? `LK OK (${livekitStatus.participantCount})`
                  : 'LK...'}
              </span>
            )}
          </div>

          {onAddParticipant && totalParticipants < 4 && (
            <button
              type="button"
              onClick={() => {
                p2pManager.unlockAudioPlaybackNow();
                setAudioBlocked(false);
                setShowAddParticipant(true);
              }}
              className="flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold bg-[#202C33] hover:bg-[#2A3942] text-[#00A884] px-3 py-1 rounded-full border border-[#00A884]/35 transition-colors flex-shrink-0 active:scale-95"
              title="Tambah Peserta Panggilan (Maks 4)"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Peserta ({totalParticipants}/4)</span>
            </button>
          )}
          {totalParticipants >= 4 && (
            <div className="flex items-center gap-1 text-[11px] font-semibold bg-[#202C33] text-gray-300 px-2.5 py-1 rounded-full border border-[#222D34] flex-shrink-0">
              <Users className="w-3.5 h-3.5 text-[#00A884]" />
              <span>4/4 Penuh</span>
            </div>
          )}
        </div>

        <h2 className="text-xl sm:text-2xl font-bold text-center tracking-tight truncate max-w-full px-2">
          {headerTitle}
        </h2>
        <p className="text-xs text-gray-400 mt-0.5 tabular-nums truncate max-w-full px-2">
          {headerSubtitle}
        </p>
        {livekitStatus.error && (
          <p className="mt-1 text-xs font-medium text-red-300 bg-red-500/15 border border-red-400/35 px-3 py-1 rounded-xl text-center max-w-full break-words">
            {livekitStatus.error}
          </p>
        )}
        <p className="text-sm font-medium text-gray-200 mt-1 tabular-nums">
          {livekitStatus.error
            ? 'LK ERR'
            : livekitStatus.connected
            ? callStatus === 'connected'
              ? formatDuration(durationSeconds)
              : callStatus === 'calling'
              ? `Memanggil... (LK OK ${livekitStatus.participantCount})`
              : `LK OK (${livekitStatus.participantCount})`
            : livekitStatus.stage ||
              (callStatus === 'calling'
                ? 'LK: Buat Token...'
                : callStatus === 'ringing'
                ? 'Berdering...'
                : 'LK: Sambung Server...')}
        </p>
        {participantNotice && (
          <span className="mt-1.5 text-[11px] font-medium text-[#25D366] bg-[#00A884]/15 border border-[#00A884]/30 px-3 py-0.5 rounded-full">
            {participantNotice}
          </span>
        )}
        {audioBlocked && (
          <button
            type="button"
            onClick={playRemoteMedia}
            className="mt-2 px-3.5 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-semibold animate-pulse"
          >
            Ketuk untuk mengaktifkan suara panggilan
          </button>
        )}
      </div>

      {/* Center avatar / 1-on-1 video / multi-participant grid */}
      <div className="flex-1 min-h-0 flex items-center justify-center relative my-2.5 sm:my-4 overflow-hidden">
        {isGroupGrid ? (
          <div className="w-full h-full max-w-md overflow-hidden">
            <div className="w-full h-full grid grid-cols-2 gap-2.5 auto-rows-fr">
              {effectiveRemotePeers.slice(0, 3).map((peer) => {
                const cleanPeerNrp = normalizeNrp(peer.peerNrp);
                const tileStream =
                  (cleanPeerNrp ? remoteStreamsByNrp?.[cleanPeerNrp] : undefined) ||
                  remoteStreamsByNrp?.[peer.peerNrp] ||
                  peer.remoteStream ||
                  (cleanPeerNrp ? p2pManager.remoteStreamsByNrp?.[cleanPeerNrp] : undefined) ||
                  null;
                return (
                  <PeerMediaTile
                    key={peer.peerNrp}
                    participant={peer}
                    stream={tileStream}
                    videoTrack={peer.videoTrack}
                    callType={type}
                    streamVersion={remoteStreamVersion}
                    playUnlockSeq={playUnlockSeq}
                    onAudioBlocked={() => setAudioBlocked(true)}
                    onAudioUnlocked={() => setAudioBlocked(false)}
                  />
                );
              })}

              {/* Local participant tile in group view */}
              <div className="relative w-full h-full min-h-[120px] bg-[#111B21] rounded-2xl overflow-hidden border border-[#222D34] shadow-lg flex items-center justify-center">
                {type === 'video' && !isVideoOff && hasLocalVideoTrack ? (
                  <video
                    ref={localVideoRef}
                    poster={TRANSPARENT_POSTER}
                    autoPlay
                    playsInline
                    muted
                    controls={false}
                    disablePictureInPicture
                    className={`w-full h-full object-cover ${cameraFacing === 'user' ? 'scale-x-[-1]' : ''}`}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center px-2 text-center">
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#005C4B] text-white font-bold flex items-center justify-center text-xl mb-2 border-2 border-[#00A884]">
                      Anda
                    </div>
                    <span className="text-xs font-semibold text-white">Saya</span>
                    <span className="text-[10px] font-mono text-gray-400 tabular-nums">
                      {currentUserNrp ? `NRP ${currentUserNrp}` : 'Lokal'}
                    </span>
                  </div>
                )}
                <span className="absolute bottom-2 left-2 bg-black/65 text-white text-[11px] font-medium px-2 py-0.5 rounded-lg">
                  Anda
                </span>
              </div>
            </div>
          </div>
        ) : type === 'video' ? (
          <div className="w-full h-full max-w-md bg-black rounded-3xl overflow-hidden relative border border-[#222D34] shadow-2xl flex items-center justify-center">
            {hasPrimaryRemoteVideo ? (
              <video
                ref={remoteVideoRef}
                data-waau-call-media="true"
                poster={TRANSPARENT_POSTER}
                autoPlay
                playsInline
                controls={false}
                disablePictureInPicture
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center justify-center px-4 text-center">
                {avatar ? (
                  <img
                    src={avatar}
                    alt={peerName}
                    className="w-24 h-24 sm:w-28 sm:h-28 rounded-full object-cover border-4 border-[#00A884] mb-3"
                  />
                ) : (
                  <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-3xl sm:text-4xl mb-3">
                    {getInitial(peerName)}
                  </div>
                )}
                <span
                  className={`text-xs font-medium px-3 py-1 rounded-full text-center max-w-[90%] break-words ${
                    livekitStatus.error
                      ? 'bg-red-500/20 text-red-300'
                      : livekitStatus.connected
                      ? 'bg-[#00A884]/20 text-[#25D366]'
                      : 'bg-amber-500/20 text-amber-300 animate-pulse'
                  }`}
                >
                  {livekitStatus.error
                    ? `LK ERR: ${livekitStatus.error}`
                    : livekitStatus.connected
                    ? `LK OK (${livekitStatus.participantCount})`
                    : livekitStatus.stage || 'LK: Sambung Server...'}
                </span>
              </div>
            )}

            {/* Picture-in-picture local camera stream */}
            {!isVideoOff && hasLocalVideoTrack && (
              <div className="absolute bottom-3 right-3 w-20 h-28 sm:w-28 sm:h-40 bg-gray-900 rounded-2xl border-2 border-white/25 overflow-hidden shadow-2xl">
                <video
                  ref={localVideoRef}
                  poster={TRANSPARENT_POSTER}
                  autoPlay
                  playsInline
                  muted
                  controls={false}
                  disablePictureInPicture
                  className={`w-full h-full object-cover ${cameraFacing === 'user' ? 'scale-x-[-1]' : ''}`}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="relative flex flex-col items-center">
            {(callStatus === 'ringing' || callStatus === 'connecting') && (
              <div className="absolute inset-0 -m-5 bg-[#00A884]/20 rounded-full animate-ping" />
            )}
            {avatar ? (
              <img
                src={avatar}
                alt={peerName}
                className="w-28 h-28 sm:w-36 sm:h-36 rounded-full object-cover border-4 border-[#00A884] relative z-10 shadow-2xl"
              />
            ) : (
              <div className="w-28 h-28 sm:w-36 sm:h-36 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-4xl sm:text-5xl border-4 border-[#25D366]/40 relative z-10 shadow-2xl">
                {getInitial(peerName)}
              </div>
            )}
            {callStatus === 'connecting' && (
              <span
                className={`mt-3 text-xs font-semibold px-3.5 py-1 rounded-full border text-center max-w-[90%] break-words ${
                  livekitStatus.error
                    ? 'text-red-300 bg-red-500/10 border-red-400/25'
                    : livekitStatus.connected
                    ? 'text-[#25D366] bg-[#00A884]/10 border-[#00A884]/25'
                    : 'text-amber-300 bg-amber-500/10 border-amber-400/20'
                }`}
              >
                {livekitStatus.error
                  ? `LK ERR: ${livekitStatus.error}`
                  : livekitStatus.connected
                  ? `LK OK (${livekitStatus.participantCount})`
                  : livekitStatus.stage || 'LK: Sambung Server...'}
              </span>
            )}
            {callStatus === 'connected' && (
              <span
                className={`mt-3 text-xs font-semibold px-3.5 py-1 rounded-full border ${
                  livekitStatus.error
                    ? 'text-red-300 bg-red-500/10 border-red-400/25'
                    : 'text-[#25D366] bg-[#00A884]/10 border-[#00A884]/25'
                }`}
              >
                {livekitStatus.error
                  ? `LK ERR: ${livekitStatus.error}`
                  : `LK OK (${livekitStatus.participantCount})`}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Thumb-Friendly Control Deck */}
      <div className="w-full max-w-md mx-auto bg-[#111B21]/95 border border-[#222D34] rounded-3xl px-3 sm:px-4 py-3.5 sm:py-4 flex flex-col items-center gap-3.5 z-20 flex-shrink-0 shadow-2xl">
        <div
          className={`w-full ${
            type === 'video' ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-3 gap-4 max-w-[280px] mx-auto'
          }`}
        >
          {/* Speaker */}
          <button
            type="button"
            onClick={toggleSpeaker}
            className="flex flex-col items-center gap-1 min-w-0 group"
            title="Speaker"
          >
            <span
              className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition-all shadow-md active:scale-95 ${
                isSpeakerOn
                  ? 'bg-white text-[#111B21]'
                  : 'bg-[#202C33] text-white hover:bg-[#2A3942]'
              }`}
            >
              {isSpeakerOn ? <Volume2 className="w-5 h-5 sm:w-6 sm:h-6" /> : <VolumeX className="w-5 h-5 sm:w-6 sm:h-6" />}
            </span>
            <span className="text-[11px] font-medium text-gray-300 truncate max-w-full">Speaker</span>
          </button>

          {/* Video Call Only: Balik Kamera */}
          {type === 'video' && (
            <button
              type="button"
              onClick={handleFlipCamera}
              disabled={isSwitchingCamera}
              className="flex flex-col items-center gap-1 min-w-0 group disabled:opacity-60"
              title="Balik Kamera"
            >
              <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#202C33] text-white hover:bg-[#2A3942] flex items-center justify-center transition-all shadow-md active:scale-95">
                <SwitchCamera className="w-5 h-5 sm:w-6 sm:h-6" />
              </span>
              <span className="text-[11px] font-medium text-gray-300 truncate max-w-full">Balik</span>
            </button>
          )}

          {/* Voice Call: Upgrade ke Video | Video Call: Kamera On/Off */}
          {type === 'voice' ? (
            <button
              type="button"
              onClick={handleUpgradeVideoClick}
              disabled={isUpgradingVideo || !onUpgradeToVideo}
              className="flex flex-col items-center gap-1 min-w-0 group disabled:opacity-60"
              title="Aktifkan Video"
            >
              <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-[#202C33] text-white hover:bg-[#2A3942] flex items-center justify-center transition-all shadow-md active:scale-95">
                <Video className="w-5 h-5 sm:w-6 sm:h-6" />
              </span>
              <span className="text-[11px] font-medium text-gray-300 truncate max-w-full">
                {isUpgradingVideo ? 'Memuat...' : 'Kamera'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleVideo}
              disabled={isUpgradingVideo}
              className="flex flex-col items-center gap-1 min-w-0 group disabled:opacity-60"
              title={isVideoOff ? 'Nyalakan Kamera' : 'Matikan Kamera'}
            >
              <span
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition-all shadow-md active:scale-95 ${
                  isVideoOff
                    ? 'bg-white text-[#111B21]'
                    : 'bg-[#202C33] text-white hover:bg-[#2A3942]'
                }`}
              >
                {isVideoOff ? (
                  <VideoOff className="w-5 h-5 sm:w-6 sm:h-6" />
                ) : (
                  <Video className="w-5 h-5 sm:w-6 sm:h-6" />
                )}
              </span>
              <span className="text-[11px] font-medium text-gray-300 truncate max-w-full">Kamera</span>
            </button>
          )}

          {/* Mute */}
          <button
            type="button"
            onClick={toggleMute}
            className="flex flex-col items-center gap-1 min-w-0 group"
            title={isMuted ? 'Buka Mikrofon' : 'Bisukan'}
          >
            <span
              className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition-all shadow-md active:scale-95 ${
                isMuted
                  ? 'bg-white text-[#111B21]'
                  : 'bg-[#202C33] text-white hover:bg-[#2A3942]'
              }`}
            >
              {isMuted ? <MicOff className="w-5 h-5 sm:w-6 sm:h-6" /> : <Mic className="w-5 h-5 sm:w-6 sm:h-6" />}
            </span>
            <span className="text-[11px] font-medium text-gray-300 truncate max-w-full">
              {isMuted ? 'Unmute' : 'Mute'}
            </span>
          </button>
        </div>

        {/* End Call CTA */}
        <button
          type="button"
          onClick={onEndCall}
          className="w-full max-w-[240px] h-12 sm:h-14 bg-red-600 hover:bg-red-700 text-white rounded-full flex items-center justify-center gap-2.5 shadow-xl transition-transform active:scale-95 font-semibold text-sm"
          title="Akhiri Panggilan"
        >
          <PhoneOff className="w-5 h-5 sm:w-6 sm:h-6" />
          <span>Akhiri Panggilan</span>
        </button>
      </div>

      {/* Add Participant Picker Modal (from Registered NRP Directory) */}
      {showAddParticipant && (
        <div
          className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowAddParticipant(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#111B21] border border-[#222D34] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80dvh]"
          >
            <div className="px-4 py-3 bg-[#202C33] border-b border-[#222D34] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white">Tambah Peserta Panggilan</h3>
                <p className="text-[11px] text-gray-400">
                  Pilih rekan dari direktori NRP (maksimal 4 orang)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddParticipant(false)}
                className="p-1.5 rounded-full hover:bg-[#2A3942] text-gray-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 border-b border-[#222D34]">
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#202C33] border border-[#374248]">
                <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
                <input
                  type="text"
                  placeholder="Cari nama atau 6 digit NRP..."
                  value={participantSearch}
                  onChange={(e) => setParticipantSearch(e.target.value)}
                  className="bg-transparent text-sm text-white w-full focus:outline-none placeholder-gray-400"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#222D34]">
              {inviteCandidates.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-gray-400">
                  Tidak ada rekan lain di direktori NRP yang tersedia untuk ditambahkan.
                </div>
              ) : (
                inviteCandidates.map((peer) => (
                  <button
                    key={peer.id}
                    type="button"
                    disabled={addingTargetNrp === peer.id}
                    onClick={() => handleInvitePeer(peer)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#202C33] transition-colors text-left disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="relative flex-shrink-0">
                        {peer.avatar ? (
                          <img
                            src={peer.avatar}
                            alt={peer.name}
                            className="w-10 h-10 rounded-full object-cover border border-gray-700"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-[#00A884] text-white font-bold flex items-center justify-center text-sm">
                            {getInitial(peer.name)}
                          </div>
                        )}
                        <span
                          className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-[#111B21] ${
                            peer.isOnline ? 'bg-[#25D366]' : 'bg-gray-500'
                          }`}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white truncate">
                            {peer.name}
                          </span>
                          <span
                            className={`text-[10px] font-semibold flex-shrink-0 ${
                              peer.isOnline ? 'text-[#25D366]' : 'text-gray-400'
                            }`}
                          >
                            {peer.isOnline ? 'Online' : 'Offline'}
                          </span>
                        </div>
                        <p className="text-xs text-gray-400 font-mono truncate">
                          NRP {peer.id} · {peer.unit || peer.rank || 'TNI AU'}
                        </p>
                      </div>
                    </div>

                    <span className="px-3 py-1.5 rounded-full bg-[#00A884] text-white text-xs font-semibold flex-shrink-0">
                      {addingTargetNrp === peer.id ? 'Memanggil...' : 'Undang'}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
