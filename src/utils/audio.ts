/**
 * Web Audio & Unlocked HTML5 Audio Ringtone Utility for WhatsappAU
 * Uses a pre-unlocked HTMLAudioElement (in-memory WAV) for reliable Android WebView
 * playback, with graceful fallback to Web Audio API, native AndroidBridge, and vibration.
 */

function createDualToneWavBlobUrl(): string | null {
  if (typeof window === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  try {
    const sampleRate = 8000;
    const durationSec = 3; // 1.2s ring + 1.8s silence
    const numSamples = sampleRate * durationSec;
    const dataSize = numSamples * 2; // 16-bit PCM mono
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);

    const writeString = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // Linear PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // Byte rate
    view.setUint16(32, 2, true); // Block align
    view.setUint16(34, 16, true); // Bits per sample
    writeString(36, 'data');
    view.setUint32(40, dataSize, true);

    const ringEnd = Math.floor(sampleRate * 1.2);
    const fadeSamples = Math.floor(sampleRate * 0.04);

    for (let i = 0; i < numSamples; i++) {
      let sample = 0;
      if (i < ringEnd) {
        const t = i / sampleRate;
        let env = 1;
        if (i < fadeSamples) {
          env = i / fadeSamples;
        } else if (i > ringEnd - fadeSamples) {
          env = (ringEnd - i) / fadeSamples;
        }
        // Dual tone 440Hz + 480Hz
        sample = 0.32 * env * (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 480 * t));
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + i * 2, clamped * 0x7fff, true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

class SoundManager {
  private ctx: AudioContext | null = null;
  private ringtoneAudio: HTMLAudioElement | null = null;
  private ringtoneAudioUrl: string | null = null;
  private isAudioUnlocked: boolean = false;
  private ringtoneInterval: any = null;
  private vibrateInterval: any = null;
  private activeOscillators: OscillatorNode[] = [];
  private isRinging: boolean = false;

  private ensureRingtoneElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (!this.ringtoneAudio) {
      if (!this.ringtoneAudioUrl) {
        this.ringtoneAudioUrl = createDualToneWavBlobUrl();
      }
      if (!this.ringtoneAudioUrl) return null;
      const audio = new Audio(this.ringtoneAudioUrl);
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = 1.0;
      audio.setAttribute('playsinline', 'true');
      this.ringtoneAudio = audio;
    }
    return this.ringtoneAudio;
  }

  private initContext() {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public resumeAudioContext() {
    if (typeof window === 'undefined') return;
    try {
      this.initContext();
    } catch (e) {}

    // Unlock HTML5 Audio element on user gesture (Android WebView autoplay compliance)
    if (!this.isAudioUnlocked && !this.isRinging) {
      const audio = this.ensureRingtoneElement();
      if (audio) {
        try {
          audio.muted = true;
          const playPromise = audio.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise
              .then(() => {
                if (!this.isRinging) {
                  audio.pause();
                  audio.currentTime = 0;
                }
                audio.muted = false;
                this.isAudioUnlocked = true;
              })
              .catch(() => {
                audio.muted = false;
              });
          } else {
            audio.pause();
            audio.currentTime = 0;
            audio.muted = false;
            this.isAudioUnlocked = true;
          }
        } catch {
          audio.muted = false;
        }
      }
    }
  }

  private startVibrationLoop() {
    if (typeof navigator === 'undefined' || !navigator.vibrate) return;
    try {
      navigator.vibrate([600, 400, 600, 400]);
    } catch {}
    if (this.vibrateInterval) {
      clearInterval(this.vibrateInterval);
    }
    this.vibrateInterval = setInterval(() => {
      if (!this.isRinging) return;
      try {
        navigator.vibrate([500, 300, 500, 300]);
      } catch {}
    }, 3000);
  }

  private startWebAudioFallback() {
    if (!this.isRinging) return;
    try {
      this.initContext();
    } catch (e) {
      console.warn('AudioContext not allowed yet:', e);
    }

    const playBurst = () => {
      if (!this.isRinging || !this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(440, now);
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(480, now);

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.25, now + 0.05);
        gain.gain.setValueAtTime(0.25, now + 1.2);
        gain.gain.linearRampToValueAtTime(0, now + 1.25);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(this.ctx.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 1.3);
        osc2.stop(now + 1.3);

        this.activeOscillators.push(osc1, osc2);
      } catch (err) {
        console.error('Error playing ringtone burst:', err);
      }
    };

    playBurst();
    if (this.ringtoneInterval) {
      clearInterval(this.ringtoneInterval);
    }
    this.ringtoneInterval = setInterval(() => {
      if (!this.isRinging) return;
      playBurst();
    }, 3000);
  }

  private triggerNativeRingtoneFallback() {
    try {
      const bridge = (window as any).AndroidBridge;
      if (typeof bridge?.playRingtone === 'function') {
        bridge.playRingtone();
      } else if (typeof bridge?.startRingtone === 'function') {
        bridge.startRingtone();
      }
    } catch {}
  }

  private hasNativeBridge(): boolean {
    try {
      const bridge = (window as any)?.AndroidBridge;
      return Boolean(
        bridge &&
          (typeof bridge.startRingtone === 'function' ||
            typeof bridge.playRingtone === 'function')
      );
    } catch {
      return false;
    }
  }

  private stopLocalWebAudioOnly() {
    if (this.ringtoneAudio) {
      try {
        this.ringtoneAudio.pause();
        this.ringtoneAudio.currentTime = 0;
      } catch {}
    }

    if (this.ringtoneInterval) {
      clearInterval(this.ringtoneInterval);
      this.ringtoneInterval = null;
    }

    if (this.vibrateInterval) {
      clearInterval(this.vibrateInterval);
      this.vibrateInterval = null;
    }

    this.activeOscillators.forEach((osc) => {
      try {
        osc.stop();
        osc.disconnect();
      } catch (e) {}
    });
    this.activeOscillators = [];

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(0);
      } catch (e) {}
    }
  }

  /**
   * Play continuous incoming call ringtone.
   * On Android APK: delegates 100% to native MediaPlayer/Ringtone (USAGE_NOTIFICATION_RINGTONE)
   * and disables WebView HTML5/Web Audio ringtone to avoid blocking, quiet playback, or echo.
   * On web browser fallback: uses HTML5 Audio / Web Audio API.
   */
  startIncomingRingtone() {
    this.stopLocalWebAudioOnly();
    this.isRinging = true;

    if (this.hasNativeBridge()) {
      this.triggerNativeRingtoneFallback();
      return;
    }

    // Web browser fallback only
    this.startVibrationLoop();

    const audio = this.ensureRingtoneElement();
    if (audio) {
      try {
        audio.muted = false;
        audio.loop = true;
        audio.volume = 1.0;
        audio.currentTime = 0;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise
            .then(() => {
              this.isAudioUnlocked = true;
            })
            .catch(() => {
              if (!this.isRinging) return;
              this.startWebAudioFallback();
            });
        }
        return;
      } catch {
        // Fall through to Web Audio fallback
      }
    }

    this.startWebAudioFallback();
  }

  /**
   * Play outgoing calling tone (425Hz beep 1s, silence 2s)
   */
  startOutgoingTone() {
    this.stopRingtone();
    this.isRinging = true;

    try {
      this.initContext();
    } catch (e) {
      console.warn('AudioContext error:', e);
    }

    const playTone = () => {
      if (!this.isRinging || !this.ctx) return;
      try {
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(425, now);

        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.15, now + 0.05);
        gain.gain.setValueAtTime(0.15, now + 0.95);
        gain.gain.linearRampToValueAtTime(0, now + 1.0);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now);
        osc.stop(now + 1.0);

        this.activeOscillators.push(osc);
      } catch (err) {
        console.error('Error playing outgoing tone:', err);
      }
    };

    playTone();
    this.ringtoneInterval = setInterval(() => {
      if (!this.isRinging) return;
      playTone();
    }, 2800);
  }

  /**
   * Immediately stop all ringtones, audio elements, oscillators, and vibrations
   */
  stopAllRingtones() {
    this.stopRingtone();
  }

  /**
   * Immediately stop any ringing or calling sounds and vibrations
   */
  stopRingtone() {
    this.isRinging = false;
    this.stopLocalWebAudioOnly();

    try {
      (window as any).AndroidBridge?.stopRingtone?.();
    } catch (e) {
      console.warn('AndroidBridge stopRingtone error:', e);
    }
  }
}

export const soundManager = new SoundManager();

if (typeof window !== 'undefined') {
  const unlockOnFirstGesture = () => {
    soundManager.resumeAudioContext();
  };
  window.addEventListener('touchstart', unlockOnFirstGesture, { once: true, passive: true });
  window.addEventListener('pointerdown', unlockOnFirstGesture, { once: true, passive: true });
  window.addEventListener('click', unlockOnFirstGesture, { once: true, passive: true });

  window.addEventListener('focus', () => {
    // Only clean up local WebView audio on focus; never kill an active native Android incoming ringtone
    if (!soundManager['isRinging']) {
      soundManager['stopLocalWebAudioOnly']();
    }
  });
}
