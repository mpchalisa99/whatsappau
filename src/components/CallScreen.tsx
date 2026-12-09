import React, { useState, useEffect, useRef } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Volume2, Shield } from 'lucide-react';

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
  onEndCall,
}) => {
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(type === 'video');
  const [audioBlocked, setAudioBlocked] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);

  const playRemoteMedia = () => {
    if (!remoteStream) return;
    if (type === 'video' && remoteVideoRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteStream) {
        remoteVideoRef.current.srcObject = remoteStream;
      }
      remoteVideoRef.current.muted = false;
      remoteVideoRef.current.volume = 1.0;
      remoteVideoRef.current
        .play()
        .then(() => setAudioBlocked(false))
        .catch(() => setAudioBlocked(true));
    }
    if (remoteAudioRef.current) {
      if (remoteAudioRef.current.srcObject !== remoteStream) {
        remoteAudioRef.current.srcObject = remoteStream;
      }
      // For video calls, remoteVideoRef plays audio so avoid double-playback echo on remoteAudioRef
      remoteAudioRef.current.muted = type === 'video';
      remoteAudioRef.current.volume = 1.0;
      if (type === 'voice') {
        remoteAudioRef.current
          .play()
          .then(() => setAudioBlocked(false))
          .catch(() => setAudioBlocked(true));
      }
    }
  };

  // Attach local stream to preview video
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, type]);

  // Attach remote stream to remote video/audio elements and listen for newly added tracks
  useEffect(() => {
    if (!remoteStream) return;
    playRemoteMedia();

    const handleAddTrack = () => {
      playRemoteMedia();
    };
    remoteStream.addEventListener('addtrack', handleAddTrack);
    return () => {
      remoteStream.removeEventListener('addtrack', handleAddTrack);
    };
  }, [remoteStream, type]);

  // Sync native speaker/earpiece routing when speaker state changes or call connects
  useEffect(() => {
    try {
      (window as any).AndroidBridge?.setSpeakerphoneOn?.(isSpeakerOn);
    } catch (e) {}
  }, [isSpeakerOn, callStatus]);

  // Reset & run call duration timer strictly while media is genuinely connected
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
      (window as any).AndroidBridge?.setSpeakerphoneOn?.(next);
    } catch (e) {}
  };

  const formatDuration = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div
      onClick={() => {
        if (audioBlocked) playRemoteMedia();
      }}
      style={{
        paddingTop: 'max(env(safe-area-inset-top), 24px)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 24px)',
      }}
      className="fixed inset-0 z-[90] bg-[#0B141A] flex flex-col justify-between text-white px-6 select-none animate-fadeIn"
    >
      {/* Hidden audio element for remote WebRTC voice audio */}
      <audio ref={remoteAudioRef} data-waau-call-media="true" autoPlay playsInline />

      {/* Top Header info */}
      <div className="flex flex-col items-center pt-2 z-20">
        <div className="flex items-center gap-1.5 text-xs text-[#00A884] font-semibold bg-[#00A884]/10 px-3.5 py-1 rounded-full mb-3 border border-[#00A884]/20 shadow-xs">
          <Shield className="w-3.5 h-3.5" />
          <span>Panggilan Terenkripsi AES-256-GCM</span>
        </div>
        <h2 className="text-2xl font-bold text-center tracking-tight">{peerName}</h2>
        <p className="text-xs text-gray-400 mt-1">{rank} • NRP: {peerNrp}</p>
        <p className="text-sm font-medium text-gray-300 mt-2">
          {callStatus === 'calling' && 'Memanggil...'}
          {callStatus === 'ringing' && 'Berdering...'}
          {callStatus === 'connecting' && 'Menghubungkan audio P2P...'}
          {callStatus === 'connected' && formatDuration(durationSeconds)}
        </p>
        {audioBlocked && (
          <button
            type="button"
            onClick={playRemoteMedia}
            className="mt-2 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-semibold animate-pulse"
          >
            Ketuk untuk mengaktifkan suara panggilan
          </button>
        )}
      </div>

      {/* Center avatar or real video feed */}
      <div className="flex-1 flex items-center justify-center relative my-6 overflow-hidden">
        {type === 'video' ? (
          <div className="w-full h-full max-w-md max-h-[65vh] bg-black rounded-3xl overflow-hidden relative border border-gray-800 shadow-2xl flex items-center justify-center">
            {remoteStream ? (
              <video
                ref={remoteVideoRef}
                data-waau-call-media="true"
                autoPlay
                playsInline
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="flex flex-col items-center justify-center">
                <img
                  src={avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80'}
                  alt=""
                  className="w-32 h-32 rounded-full object-cover border-4 border-[#00A884] mb-3"
                />
                <span className="text-xs text-gray-400 animate-pulse">Menghubungkan video P2P...</span>
              </div>
            )}

            {/* Picture-in-picture local camera stream */}
            {!isVideoOff && localStream && (
              <div className="absolute bottom-4 right-4 w-28 h-40 bg-gray-900 rounded-2xl border-2 border-white/20 overflow-hidden shadow-2xl">
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover scale-x-[-1]"
                />
              </div>
            )}
          </div>
        ) : (
          <div className="relative flex flex-col items-center">
            {(callStatus === 'ringing' || callStatus === 'connecting') && (
              <div className="absolute inset-0 -m-6 bg-[#00A884]/20 rounded-full animate-ping" />
            )}
            <img
              src={avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80'}
              alt=""
              className="w-36 h-36 rounded-full object-cover border-4 border-[#00A884] relative z-10 shadow-2xl"
            />
            {callStatus === 'connecting' && (
              <span className="mt-4 text-xs font-semibold text-amber-300 flex items-center gap-1.5 bg-amber-500/10 px-3 py-1 rounded-full border border-amber-400/20">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                Menyambungkan Jalur Suara...
              </span>
            )}
            {callStatus === 'connected' && (
              <span className="mt-4 text-xs font-semibold text-[#00A884] flex items-center gap-1.5 bg-[#00A884]/10 px-3 py-1 rounded-full border border-[#00A884]/20">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                Audio P2P Aktif
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="flex flex-col items-center pb-8 gap-6 z-20">
        <div className="flex items-center gap-6">
          <button
            onClick={toggleMute}
            className={`p-4 rounded-full transition-all shadow-lg ${
              isMuted ? 'bg-red-500 text-white' : 'bg-[#222D34] text-white hover:bg-[#2A3942]'
            }`}
            title={isMuted ? 'Buka Mikrofon' : 'Bisukan'}
          >
            {isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>

          {type === 'video' && (
            <button
              onClick={toggleVideo}
              className={`p-4 rounded-full transition-all shadow-lg ${
                isVideoOff ? 'bg-red-500 text-white' : 'bg-[#222D34] text-white hover:bg-[#2A3942]'
              }`}
              title={isVideoOff ? 'Nyalakan Kamera' : 'Matikan Kamera'}
            >
              {isVideoOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
            </button>
          )}

          <button
            onClick={toggleSpeaker}
            className={`p-4 rounded-full transition-all shadow-lg ${
              isSpeakerOn ? 'bg-[#00A884] text-white' : 'bg-[#222D34] text-white hover:bg-[#2A3942]'
            }`}
            title="Speaker"
          >
            <Volume2 className="w-6 h-6" />
          </button>
        </div>

        <button
          onClick={onEndCall}
          className="w-16 h-16 bg-red-600 hover:bg-red-700 text-white rounded-full flex items-center justify-center shadow-2xl transition-transform active:scale-95"
          title="Akhiri Panggilan"
        >
          <PhoneOff className="w-7 h-7" />
        </button>
      </div>
    </div>
  );
};
