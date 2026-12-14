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
} from 'lucide-react';
import { p2pManager } from '../utils/p2pManager';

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
  darkMode: boolean;
  onSwitchCamera?: (targetFacing: 'user' | 'environment') => Promise<void> | void;
  onEndCall: () => void;
}

export const CallScreen: React.FC<CallScreenProps> = ({
  peerNrp,
  peerName,
  rank,
  avatar,
  type,
  callStatus,
  localStream,
  remoteStream,
  onSwitchCamera,
  onEndCall,
}) => {
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(type === 'video');
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);

  const effectiveRemoteStream = remoteStream || p2pManager.remoteStream;

  const playRemoteMedia = () => {
    const streamToPlay = remoteStream || p2pManager.remoteStream;
    if (!streamToPlay) return;

    if (type === 'video' && remoteVideoRef.current) {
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
        .catch((err) => {
          console.error('Remote video play error:', err);
          setAudioBlocked(true);
          videoElement.muted = true;
          videoElement.play().catch(() => {});
        });
    }

    p2pManager.resumeRemoteAudioPlayback();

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
          .catch((err) => {
            console.error('Remote audio play error:', err);
            setAudioBlocked(true);
          });
      }
    }
  };

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      localVideoRef.current.muted = true;
      localVideoRef.current.playsInline = true;
      localVideoRef.current.play().catch(() => {});
    }
  }, [localStream, type]);

  useEffect(() => {
    const streamToBind = remoteStream || p2pManager.remoteStream;
    if (!streamToBind) return;
    playRemoteMedia();

    const handleAddTrack = () => {
      playRemoteMedia();
    };
    streamToBind.addEventListener('addtrack', handleAddTrack);
    return () => {
      streamToBind.removeEventListener('addtrack', handleAddTrack);
    };
  }, [remoteStream, type, callStatus]);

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

  const toggleMute = () => {
    if (localStream) {
      const nextMuted = !isMuted;
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
      setIsMuted(nextMuted);
    }
  };

  const toggleVideo = () => {
    if (localStream) {
      const nextOff = !isVideoOff;
      localStream.getVideoTracks().forEach((track) => {
        track.enabled = !nextOff;
      });
      setIsVideoOff(nextOff);
    }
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
    const nextFacing = cameraFacing === 'user' ? 'environment' : 'user';
    setIsSwitchingCamera(true);
    try {
      await onSwitchCamera(nextFacing);
      setCameraFacing(nextFacing);
    } finally {
      setIsSwitchingCamera(false);
    }
  };

  const formatDuration = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const getInitial = (name: string) => (name || 'P').trim().charAt(0).toUpperCase();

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
      <div className="flex flex-col items-center pt-1 z-20 flex-shrink-0">
        <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-[#00A884] font-semibold bg-[#00A884]/10 px-3 py-1 rounded-full mb-2 border border-[#00A884]/20">
          <Shield className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="whitespace-nowrap">Panggilan Terenkripsi AES-256-GCM</span>
        </div>
        <h2 className="text-xl sm:text-2xl font-bold text-center tracking-tight truncate max-w-full px-2">
          {peerName}
        </h2>
        <p className="text-xs text-gray-400 mt-0.5 tabular-nums">
          {rank} · NRP: {peerNrp}
        </p>
        <p className="text-sm font-medium text-gray-200 mt-1 tabular-nums">
          {callStatus === 'calling' && 'Memanggil...'}
          {callStatus === 'ringing' && 'Berdering...'}
          {callStatus === 'connecting' && 'Menghubungkan audio P2P...'}
          {callStatus === 'connected' && formatDuration(durationSeconds)}
        </p>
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

      {/* Center avatar or real video feed */}
      <div className="flex-1 min-h-0 flex items-center justify-center relative my-2.5 sm:my-4 overflow-hidden">
        {type === 'video' ? (
          <div className="w-full h-full max-w-md bg-black rounded-3xl overflow-hidden relative border border-[#222D34] shadow-2xl flex items-center justify-center">
            {effectiveRemoteStream ? (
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
                <span className="text-xs text-gray-400 animate-pulse">Menghubungkan video P2P...</span>
              </div>
            )}

            {/* Picture-in-picture local camera stream */}
            {!isVideoOff && localStream && (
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
              <span className="mt-3 text-xs font-semibold text-amber-300 bg-amber-500/10 px-3.5 py-1 rounded-full border border-amber-400/20">
                Menyambungkan Jalur Suara...
              </span>
            )}
            {callStatus === 'connected' && (
              <span className="mt-3 text-xs font-semibold text-[#25D366] bg-[#00A884]/10 px-3.5 py-1 rounded-full border border-[#00A884]/25">
                Audio P2P Aktif
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom Thumb-Friendly Control Deck */}
      <div className="w-full max-w-md mx-auto bg-[#111B21]/95 border border-[#222D34] rounded-3xl px-3 sm:px-4 py-3.5 sm:py-4 flex flex-col items-center gap-3.5 z-20 flex-shrink-0 shadow-2xl">
        <div
          className={`w-full ${
            type === 'video' ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-2 gap-6 max-w-[220px] mx-auto'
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

          {/* Video Call Only: Kamera On/Off */}
          {type === 'video' && (
            <button
              type="button"
              onClick={toggleVideo}
              className="flex flex-col items-center gap-1 min-w-0 group"
              title={isVideoOff ? 'Nyalakan Kamera' : 'Matikan Kamera'}
            >
              <span
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center transition-all shadow-md active:scale-95 ${
                  isVideoOff
                    ? 'bg-white text-[#111B21]'
                    : 'bg-[#202C33] text-white hover:bg-[#2A3942]'
                }`}
              >
                {isVideoOff ? <VideoOff className="w-5 h-5 sm:w-6 sm:h-6" /> : <Video className="w-5 h-5 sm:w-6 sm:h-6" />}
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
    </div>
  );
};
