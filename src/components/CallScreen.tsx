import React, { useState, useEffect, useRef } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Volume2, Shield } from 'lucide-react';

interface CallScreenProps {
  peerNrp: string;
  peerName: string;
  rank: string;
  avatar: string;
  type: 'voice' | 'video';
  direction: 'incoming' | 'outgoing';
  callStatus: 'calling' | 'ringing' | 'connected';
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
  direction,
  callStatus,
  localStream,
  remoteStream,
  darkMode,
  onEndCall,
}) => {
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);

  // Attach local stream to preview video
  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, type]);

  // Attach remote stream to remote video or audio element
  useEffect(() => {
    if (remoteStream) {
      if (type === 'video' && remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = remoteStream;
        remoteAudioRef.current.play().catch((e) => console.log('Audio autoplay:', e));
      }
    }
  }, [remoteStream, type]);

  // Call duration timer
  useEffect(() => {
    let interval: any;
    if (callStatus === 'connected') {
      interval = setInterval(() => {
        setDurationSeconds((s) => s + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [callStatus]);

  // Handle Mute toggle
  const toggleMute = () => {
    if (localStream) {
      const nextMuted = !isMuted;
      localStream.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
      setIsMuted(nextMuted);
    }
  };

  // Handle Video Off toggle
  const toggleVideo = () => {
    if (localStream) {
      const nextOff = !isVideoOff;
      localStream.getVideoTracks().forEach((track) => {
        track.enabled = !nextOff;
      });
      setIsVideoOff(nextOff);
    }
  };

  const formatDuration = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div
      style={{
        paddingTop: 'max(env(safe-area-inset-top), 24px)',
        paddingBottom: 'max(env(safe-area-inset-bottom), 24px)',
      }}
      className="fixed inset-0 z-[90] bg-[#0B141A] flex flex-col justify-between text-white px-6 select-none animate-fadeIn"
    >
      {/* Hidden audio element for remote WebRTC audio */}
      <audio ref={remoteAudioRef} autoPlay playsInline />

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
          {callStatus === 'connected' && formatDuration(durationSeconds)}
        </p>
      </div>

      {/* Center avatar or real video feed */}
      <div className="flex-1 flex items-center justify-center relative my-6 overflow-hidden">
        {type === 'video' ? (
          <div className="w-full h-full max-w-md max-h-[65vh] bg-black rounded-3xl overflow-hidden relative border border-gray-800 shadow-2xl flex items-center justify-center">
            {remoteStream ? (
              <video
                ref={remoteVideoRef}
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
            {callStatus === 'ringing' && (
              <div className="absolute inset-0 -m-6 bg-[#00A884]/20 rounded-full animate-ping" />
            )}
            <img
              src={avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80'}
              alt=""
              className="w-36 h-36 rounded-full object-cover border-4 border-[#00A884] relative z-10 shadow-2xl"
            />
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
            onClick={() => setIsSpeakerOn(!isSpeakerOn)}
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
