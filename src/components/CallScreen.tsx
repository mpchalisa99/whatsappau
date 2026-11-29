import React, { useState, useEffect } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Volume2, Shield } from 'lucide-react';

interface CallScreenProps {
  peerName: string;
  rank: string;
  avatar: string;
  type: 'voice' | 'video';
  direction: 'incoming' | 'outgoing';
  darkMode: boolean;
  onEndCall: () => void;
}

export const CallScreen: React.FC<CallScreenProps> = ({
  peerName,
  rank,
  avatar,
  type,
  direction,
  darkMode,
  onEndCall,
}) => {
  const [callStatus, setCallStatus] = useState<'ringing' | 'connected'>(direction === 'incoming' ? 'ringing' : 'ringing');
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);

  useEffect(() => {
    // Simulate ringtone connection after 2.5 seconds for outgoing call
    const timer = setTimeout(() => {
      setCallStatus('connected');
    }, direction === 'incoming' ? 1000 : 2500);
    return () => clearTimeout(timer);
  }, [direction]);

  useEffect(() => {
    let interval: any;
    if (callStatus === 'connected') {
      interval = setInterval(() => {
        setDurationSeconds((s) => s + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [callStatus]);

  const formatDuration = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B141A] flex flex-col justify-between text-white p-6 select-none">
      {/* Top Header info */}
      <div className="flex flex-col items-center pt-8">
        <div className="flex items-center gap-1.5 text-xs text-[#00A884] font-semibold bg-[#00A884]/10 px-3 py-1 rounded-full mb-4 border border-[#00A884]/20">
          <Shield className="w-3.5 h-3.5" />
          <span>End-to-End Encrypted Call</span>
        </div>
        <h2 className="text-xl font-bold text-center">{peerName}</h2>
        <p className="text-xs text-gray-400 mt-1">{rank}</p>
        <p className="text-sm font-medium text-gray-300 mt-2">
          {callStatus === 'ringing'
            ? direction === 'incoming'
              ? 'Panggilan Masuk...'
              : 'Memanggil...'
            : formatDuration(durationSeconds)}
        </p>
      </div>

      {/* Center avatar or video feed */}
      <div className="flex-1 flex items-center justify-center relative my-6">
        {type === 'video' && callStatus === 'connected' && !isVideoOff ? (
          <div className="w-full h-full max-w-md max-h-[60vh] bg-black rounded-2xl overflow-hidden relative border border-gray-800 shadow-2xl flex items-center justify-center">
            <img src={avatar} alt="" className="w-full h-full object-cover opacity-90" />
            <div className="absolute bottom-4 right-4 w-28 h-40 bg-gray-900 rounded-xl border border-gray-700 overflow-hidden shadow-lg flex items-center justify-center">
              <span className="text-[10px] text-gray-400">Kamera Anda</span>
            </div>
          </div>
        ) : (
          <div className="relative">
            <div className="absolute inset-0 bg-[#00A884]/20 rounded-full animate-ping" />
            <img
              src={avatar}
              alt=""
              className="w-36 h-36 rounded-full object-cover border-4 border-[#00A884] relative z-10 shadow-2xl"
            />
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="flex flex-col items-center pb-8 gap-6">
        <div className="flex items-center gap-6">
          <button
            onClick={() => setIsMuted(!isMuted)}
            className={`p-4 rounded-full transition-colors ${
              isMuted ? 'bg-red-500 text-white' : 'bg-[#222D34] text-white hover:bg-[#2A3942]'
            }`}
            title="Mute"
          >
            {isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>

          {type === 'video' && (
            <button
              onClick={() => setIsVideoOff(!isVideoOff)}
              className={`p-4 rounded-full transition-colors ${
                isVideoOff ? 'bg-red-500 text-white' : 'bg-[#222D34] text-white hover:bg-[#2A3942]'
              }`}
              title="Video"
            >
              {isVideoOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
            </button>
          )}

          <button
            className="p-4 rounded-full bg-[#222D34] text-white hover:bg-[#2A3942] transition-colors"
            title="Speaker"
          >
            <Volume2 className="w-6 h-6" />
          </button>
        </div>

        <button
          onClick={onEndCall}
          className="w-16 h-16 bg-red-600 hover:bg-red-700 text-white rounded-full flex items-center justify-center shadow-xl transition-transform hover:scale-105"
          title="Akhiri Panggilan"
        >
          <PhoneOff className="w-7 h-7" />
        </button>
      </div>
    </div>
  );
};
