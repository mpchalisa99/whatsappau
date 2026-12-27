import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  CheckCircle2,
  Layers,
  Maximize2,
  Mic,
  ShieldCheck,
} from 'lucide-react';

export interface NativePermissionsStatus {
  isNative: boolean;
  sdkInt: number;
  mic: boolean;
  camera: boolean;
  notifications: boolean;
  battery: boolean;
  overlay: boolean;
  fullScreenIntent: boolean;
}

type PermissionStepId = 'media' | 'notifications' | 'battery' | 'overlay' | 'fullScreenIntent';

interface PermissionsSetupModalProps {
  onClose: () => void;
}

function readNativePermissions(): NativePermissionsStatus {
  try {
    const bridge = (window as any).AndroidBridge;
    if (bridge && typeof bridge.getPermissionsStatus === 'function') {
      const raw = bridge.getPermissionsStatus();
      const parsed = JSON.parse(raw);
      return {
        isNative: Boolean(parsed.isNative),
        sdkInt: Number(parsed.sdkInt || 34),
        mic: Boolean(parsed.mic),
        camera: Boolean(parsed.camera),
        notifications: Boolean(parsed.notifications),
        battery: Boolean(parsed.battery),
        overlay: Boolean(parsed.overlay),
        fullScreenIntent: Boolean(parsed.fullScreenIntent),
      };
    }
  } catch {}

  const webNotifGranted =
    typeof Notification === 'undefined' || Notification.permission === 'granted';

  return {
    isNative: false,
    sdkInt: 0,
    mic: false,
    camera: false,
    notifications: webNotifGranted,
    battery: true,
    overlay: true,
    fullScreenIntent: true,
  };
}

export const PermissionsSetupModal: React.FC<PermissionsSetupModalProps> = ({ onClose }) => {
  const [status, setStatus] = useState<NativePermissionsStatus>(() => readNativePermissions());
  const [isAutoRunning, setIsAutoRunning] = useState(false);
  const [activeStep, setActiveStep] = useState<PermissionStepId | null>(null);
  const attemptedRef = useRef<Set<PermissionStepId>>(new Set());
  const waitingForResumeRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    const next = readNativePermissions();
    if (!next.isNative && typeof navigator !== 'undefined' && navigator.permissions?.query) {
      try {
        const micPerm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        const camPerm = await navigator.permissions.query({ name: 'camera' as PermissionName });
        next.mic = micPerm.state === 'granted';
        next.camera = camPerm.state === 'granted';
      } catch {}
    }
    setStatus(next);
    return next;
  }, []);

  const finishSetup = useCallback(() => {
    try {
      localStorage.setItem('permissions_setup_done', 'true');
    } catch {}
    setIsAutoRunning(false);
    setActiveStep(null);
    onClose();
  }, [onClose]);

  const isStepGranted = useCallback(
    (step: PermissionStepId, s: NativePermissionsStatus): boolean => {
      switch (step) {
        case 'media':
          return s.mic && s.camera;
        case 'notifications':
          return s.notifications;
        case 'battery':
          return s.battery;
        case 'overlay':
          return s.overlay;
        case 'fullScreenIntent':
          return s.fullScreenIntent;
      }
    },
    []
  );

  const triggerSingleStep = useCallback(
    async (step: PermissionStepId): Promise<'inline_done' | 'external_wait'> => {
      const bridge = (window as any).AndroidBridge;
      setActiveStep(step);

      if (step === 'media') {
        if (bridge && typeof bridge.requestMediaPermissions === 'function') {
          waitingForResumeRef.current = true;
          bridge.requestMediaPermissions();
          return 'external_wait';
        }
        try {
          const stream = await navigator.mediaDevices?.getUserMedia({ audio: true, video: true });
          stream?.getTracks().forEach((t) => t.stop());
        } catch {}
        await refreshStatus();
        return 'inline_done';
      }

      if (step === 'notifications') {
        if (bridge && typeof bridge.requestNotificationPermission === 'function') {
          waitingForResumeRef.current = true;
          bridge.requestNotificationPermission();
          return 'external_wait';
        }
        if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
          try {
            await Notification.requestPermission();
          } catch {}
        }
        await refreshStatus();
        return 'inline_done';
      }

      if (step === 'battery') {
        if (bridge && typeof bridge.requestIgnoreBatteryOptimizations === 'function') {
          waitingForResumeRef.current = true;
          bridge.requestIgnoreBatteryOptimizations();
          return 'external_wait';
        }
        return 'inline_done';
      }

      if (step === 'overlay') {
        if (bridge && typeof bridge.requestOverlayPermission === 'function') {
          waitingForResumeRef.current = true;
          bridge.requestOverlayPermission();
          return 'external_wait';
        }
        return 'inline_done';
      }

      if (step === 'fullScreenIntent') {
        if (bridge && typeof bridge.requestFullScreenIntentPermission === 'function') {
          waitingForResumeRef.current = true;
          bridge.requestFullScreenIntentPermission();
          return 'external_wait';
        }
        return 'inline_done';
      }

      return 'inline_done';
    },
    [refreshStatus]
  );

  const runNextPendingStep = useCallback(
    async (latestStatus: NativePermissionsStatus) => {
      const order: PermissionStepId[] = [
        'media',
        'notifications',
        'battery',
        'overlay',
        'fullScreenIntent',
      ];

      for (const step of order) {
        if (!isStepGranted(step, latestStatus) && !attemptedRef.current.has(step)) {
          attemptedRef.current.add(step);
          const result = await triggerSingleStep(step);
          if (result === 'external_wait') {
            return;
          }
          latestStatus = await refreshStatus();
        }
      }

      setIsAutoRunning(false);
      setActiveStep(null);
      const allNowGranted = order.every((step) => isStepGranted(step, latestStatus));
      if (allNowGranted) {
        finishSetup();
      }
    },
    [finishSetup, isStepGranted, refreshStatus, triggerSingleStep]
  );

  useEffect(() => {
    void refreshStatus();

    const handleResumeOrUpdate = () => {
      setTimeout(() => {
        void refreshStatus().then((latest) => {
          if (isAutoRunning && waitingForResumeRef.current) {
            waitingForResumeRef.current = false;
            void runNextPendingStep(latest);
          }
        });
      }, 220);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleResumeOrUpdate();
      }
    };

    window.addEventListener('waau-permissions-updated', handleResumeOrUpdate);
    window.addEventListener('focus', handleResumeOrUpdate);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('waau-permissions-updated', handleResumeOrUpdate);
      window.removeEventListener('focus', handleResumeOrUpdate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isAutoRunning, refreshStatus, runNextPendingStep]);

  const handleGrantAll = async () => {
    attemptedRef.current.clear();
    waitingForResumeRef.current = false;
    setIsAutoRunning(true);
    const latest = await refreshStatus();
    await runNextPendingStep(latest);
  };

  const items: Array<{
    id: PermissionStepId;
    title: string;
    desc: string;
    granted: boolean;
    icon: React.ReactNode;
  }> = [
    {
      id: 'media',
      title: 'Mikrofon & Kamera',
      desc: 'Wajib untuk panggilan suara dan video LiveKit',
      granted: status.mic && status.camera,
      icon: <Mic className="w-4 h-4" />,
    },
    {
      id: 'notifications',
      title: 'Notifikasi Panggilan & Pesan',
      desc: 'Menampilkan dering panggilan saat layar terkunci',
      granted: status.notifications,
      icon: <Bell className="w-4 h-4" />,
    },
    {
      id: 'battery',
      title: 'Abaikan Penghemat Baterai',
      desc: 'Menjaga koneksi sinyal tetap aktif di latar belakang',
      granted: status.battery,
      icon: <BatteryCharging className="w-4 h-4" />,
    },
    {
      id: 'overlay',
      title: 'Tampil di Atas Aplikasi Lain',
      desc: 'Munculkan layar Terima/Tolak di atas layar kunci',
      granted: status.overlay,
      icon: <Layers className="w-4 h-4" />,
    },
    {
      id: 'fullScreenIntent',
      title: 'Izin Layar Penuh (Android 14+)',
      desc: 'Nyalakan layar penuh otomatis saat panggilan masuk',
      granted: status.fullScreenIntent,
      icon: <Maximize2 className="w-4 h-4" />,
    },
  ];

  const allGranted = items.every((item) => item.granted);

  return (
    <div className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-md rounded-2xl bg-[#111B21] border border-[#233138] text-white shadow-2xl overflow-hidden">
        <div className="px-5 pt-5 pb-4 bg-[#18242C] border-b border-[#233138] flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#00A884]/15 border border-[#00A884]/35 flex items-center justify-center shrink-0 text-[#00A884]">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white leading-tight">
              Izin Panggilan & Siaga Taktis
            </h2>
            <p className="text-xs text-gray-300 mt-1 leading-relaxed">
              Aktifkan izin berikut agar panggilan masuk langsung berdering dan membuka layar penuh meski aplikasi ditutup atau HP terkunci.
            </p>
          </div>
        </div>

        <div className="p-4 space-y-2.5 max-h-[58vh] overflow-y-auto">
          {items.map((item, idx) => {
            const isCurrent = activeStep === item.id;
            return (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                  item.granted
                    ? 'bg-[#00A884]/10 border-[#00A884]/35'
                    : isCurrent
                      ? 'bg-[#202C33] border-[#00A884]'
                      : 'bg-[#0B141A]/70 border-[#233138]'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      item.granted
                        ? 'bg-[#00A884]/20 text-[#00A884]'
                        : 'bg-[#202C33] text-gray-300'
                    }`}
                  >
                    {item.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white leading-snug">
                      {idx + 1}. {item.title}
                    </div>
                    <div className="text-[11px] text-gray-400 leading-snug mt-0.5">
                      {item.desc}
                    </div>
                  </div>
                </div>

                {item.granted ? (
                  <div className="flex items-center gap-1 text-[#00A884] text-xs font-semibold shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Aktif</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      waitingForResumeRef.current = false;
                      void triggerSingleStep(item.id);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#202C33] hover:bg-[#2A3942] border border-[#32424D] text-[11px] font-semibold text-white shrink-0 transition-colors"
                  >
                    Atur
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="px-4 py-3.5 bg-[#0B141A]/60 border-t border-[#233138] flex flex-col gap-2">
          {allGranted ? (
            <button
              type="button"
              onClick={finishSetup}
              className="w-full py-3 rounded-xl bg-[#00A884] hover:bg-[#00C49A] text-[#0B141A] font-bold text-sm transition-colors"
            >
              Selesai & Masuk Aplikasi
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={isAutoRunning}
                onClick={() => void handleGrantAll()}
                className="w-full py-3 rounded-xl bg-[#00A884] hover:bg-[#00C49A] disabled:opacity-70 text-[#0B141A] font-bold text-sm transition-colors"
              >
                {isAutoRunning ? 'Meminta Izin Berurutan...' : 'Izinkan Semua'}
              </button>
              <button
                type="button"
                onClick={finishSetup}
                className="w-full py-2.5 rounded-xl bg-transparent hover:bg-white/5 text-gray-300 font-medium text-xs transition-colors"
              >
                Lewati / Nanti
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
