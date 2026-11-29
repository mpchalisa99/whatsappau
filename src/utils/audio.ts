/**
 * Web Audio Ringtone & Vibration Utility for WhatsappAU
 */

class SoundManager {
  private ctx: AudioContext | null = null;
  private ringtoneInterval: any = null;
  private activeOscillators: OscillatorNode[] = [];
  private isRinging: boolean = false;

  private initContext() {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  /**
   * Play continuous incoming call ringtone (Dual Tone 440Hz + 480Hz)
   */
  startIncomingRingtone() {
    this.stopRingtone();
    this.isRinging = true;

    try {
      this.initContext();
    } catch (e) {
      console.warn('AudioContext not allowed yet:', e);
    }

    // Trigger Android / mobile vibration
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate([600, 400, 600, 400, 600, 1000]);
      } catch (e) {
        // ignore
      }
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

        // Repeat vibration
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try {
            navigator.vibrate([500, 300, 500, 300]);
          } catch (e) {}
        }
      } catch (err) {
        console.error('Error playing ringtone burst:', err);
      }
    };

    playBurst();
    this.ringtoneInterval = setInterval(() => {
      if (!this.isRinging) return;
      playBurst();
    }, 3000);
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
   * Immediately stop all ringtones, audio contexts, oscillators, tags, and vibrations
   */
  stopAllRingtones() {
    this.stopRingtone();
  }

  /**
   * Immediately stop any ringing or calling sounds and vibrations
   */
  stopRingtone() {
    this.isRinging = false;
    if (this.ringtoneInterval) {
      clearInterval(this.ringtoneInterval);
      this.ringtoneInterval = null;
    }

    this.activeOscillators.forEach((osc) => {
      try {
        osc.stop();
        osc.disconnect();
      } catch (e) {}
    });
    this.activeOscillators = [];

    // Stop all audio elements on page
    if (typeof document !== 'undefined') {
      const audioElements = document.querySelectorAll('audio');
      audioElements.forEach((audio) => {
        try {
          audio.pause();
          audio.currentTime = 0;
        } catch (e) {}
      });
    }

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(0);
      } catch (e) {}
    }

    try {
      (window as any).AndroidBridge?.stopRingtone?.();
    } catch (e) {
      console.warn('AndroidBridge stopRingtone error:', e);
    }
  }
}

export const soundManager = new SoundManager();

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    // If user returns to app and we are not expecting an active call ring, ensure all sounds are quiet
    if (!soundManager['isRinging']) {
      soundManager.stopAllRingtones();
    }
  });
}

