// Energetic Web Audio synthesizer, live auctioneer voice, and ServiceWorker OS push notification bar helper

let audioCtx: AudioContext | null = null;
const MUTE_KEY = 'powerplay_sound_muted';
const AUCTION_VOICE_KEY = 'powerplay_auction_voice';
const LOCAL_AUDIO_PREFIX = 'powerplay_custom_audio_';

export type CustomAudioKind = 'victory_anthem' | 'defeat_sting' | 'champion_audio';

export interface CustomAudioMetaItem {
  filename: string;
  mimeType: string;
  updatedAt: string;
  source: 'server' | 'personal';
}

let serverAudioMeta: Record<CustomAudioKind, { filename: string; mimeType: string; updatedAt: string } | null> = {
  victory_anthem: null,
  defeat_sting: null,
  champion_audio: null,
};
let serverWinnerGlimpse: { filename: string; mimeType: string; updatedAt: string; url: string } | null = null;
let metaLoaded = false;
let activeCustomAudioEl: HTMLAudioElement | null = null;

export function getWinnerGlimpseInfo(): typeof serverWinnerGlimpse {
  return serverWinnerGlimpse;
}

export async function refreshCustomAudioMeta(): Promise<typeof serverAudioMeta> {
  if (typeof window === 'undefined') return serverAudioMeta;
  try {
    const res = await fetch('/api/audio/meta', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as {
        audio?: Partial<Record<CustomAudioKind | 'winner_glimpse', { filename: string; mimeType: string; updatedAt: string } | null>>;
      };
      serverAudioMeta = {
        victory_anthem: json.audio?.victory_anthem ?? null,
        defeat_sting: json.audio?.defeat_sting ?? null,
        champion_audio: json.audio?.champion_audio ?? null,
      };
      const wg = json.audio?.winner_glimpse ?? null;
      serverWinnerGlimpse = wg
        ? { ...wg, url: `/api/audio/winner_glimpse?v=${encodeURIComponent(wg.updatedAt)}` }
        : null;
      metaLoaded = true;
    }
  } catch {
    // Ignore transient network errors; fall back to local/built-in audio
  }
  return serverAudioMeta;
}

export function getLocalCustomAudio(kind: CustomAudioKind): { dataUrl: string; filename: string; mimeType: string; updatedAt: string } | null {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_AUDIO_PREFIX}${kind}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { dataUrl?: string; filename?: string; mimeType?: string; updatedAt?: string };
    if (parsed?.dataUrl) {
      return {
        dataUrl: parsed.dataUrl,
        filename: parsed.filename ?? 'custom-audio',
        mimeType: parsed.mimeType ?? 'audio/mpeg',
        updatedAt: parsed.updatedAt ?? '',
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function setLocalCustomAudio(kind: CustomAudioKind, payload: { dataUrl: string; filename: string; mimeType: string }): boolean {
  try {
    window.localStorage.setItem(
      `${LOCAL_AUDIO_PREFIX}${kind}`,
      JSON.stringify({ ...payload, updatedAt: new Date().toISOString() }),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearLocalCustomAudio(kind: CustomAudioKind): void {
  try {
    window.localStorage.removeItem(`${LOCAL_AUDIO_PREFIX}${kind}`);
  } catch {
    // Ignore storage errors
  }
}

export function getActiveCustomAudioInfo(kind: CustomAudioKind): CustomAudioMetaItem | null {
  const local = getLocalCustomAudio(kind);
  if (local) {
    return { filename: local.filename, mimeType: local.mimeType, updatedAt: local.updatedAt, source: 'personal' };
  }
  const srv = serverAudioMeta[kind];
  if (srv) {
    return { ...srv, source: 'server' };
  }
  return null;
}

export function stopCustomAudio(): void {
  if (activeCustomAudioEl) {
    try {
      activeCustomAudioEl.onended = null;
      activeCustomAudioEl.onerror = null;
      activeCustomAudioEl.pause();
      activeCustomAudioEl.currentTime = 0;
    } catch {
      // ignore
    }
    activeCustomAudioEl = null;
  }
}

export function stopAllAudio(): void {
  stopCustomAudio();
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function unlockAudio(): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getCtx();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
}

function tryPlayCustomAudio(kind: CustomAudioKind, onFail?: () => void): boolean {
  if (typeof window === 'undefined') return false;
  const local = getLocalCustomAudio(kind);
  const srv = serverAudioMeta[kind];
  const src = local
    ? local.dataUrl
    : srv
      ? `/api/audio/${kind}?v=${encodeURIComponent(srv.updatedAt)}`
      : null;
  if (!src) return false;
  try {
    stopCustomAudio();
    const audio = new Audio(src);
    audio.volume = 1;
    audio.preload = 'auto';
    let failed = false;
    const handleFailure = () => {
      if (failed) return;
      failed = true;
      if (activeCustomAudioEl === audio) activeCustomAudioEl = null;
      onFail?.();
    };
    audio.onerror = handleFailure;
    audio.onended = () => {
      if (activeCustomAudioEl === audio) activeCustomAudioEl = null;
    };
    activeCustomAudioEl = audio;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        handleFailure();
      });
    }
    return true;
  } catch {
    return false;
  }
}

export function playChampionAudio(): void {
  if (typeof window === 'undefined' || isSoundMuted()) return;
  if (tryPlayCustomAudio('champion_audio', () => playBuiltinSound('victory_anthem'))) return;
  playNotifySound('victory_anthem');
}

// Kick off metadata fetch early so match-end Victory/Losing custom audio plays instantaneously
if (typeof window !== 'undefined' && !metaLoaded) {
  void refreshCustomAudioMeta();
}

export function isSoundMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function isAuctionVoiceEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUCTION_VOICE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAuctionVoiceEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUCTION_VOICE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return null;
  if (!audioCtx) audioCtx = new AudioContextCtor();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export type SoundKind =
  | 'trade'
  | 'chat'
  | 'reminder'
  | 'bid'
  | 'gavel'
  | 'gavel_sold'
  | 'gavel_unsold'
  | 'tick'
  | 'victory_anthem'
  | 'defeat_sting';

export function playNotifySound(kind: SoundKind): void {
  if (typeof window === 'undefined' || isSoundMuted()) return;
  // Prefer custom uploaded Victory or Losing audio when configured, falling back to built-in stadium sound on failure
  if (kind === 'victory_anthem' || kind === 'defeat_sting') {
    navigator.vibrate?.(kind === 'victory_anthem' ? [120, 60, 120, 60, 200] : [200, 80, 120]);
    if (tryPlayCustomAudio(kind, () => playBuiltinSound(kind))) {
      return;
    }
  }
  playBuiltinSound(kind);
}

function playBuiltinSound(kind: SoundKind): void {
  if (typeof window === 'undefined' || isSoundMuted()) return;
  try {
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (
      freq: number,
      startOffset: number,
      duration: number,
      gainLevel: number,
      type: OscillatorType = 'sine',
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.04);
    };

    const cheerNoise = (startOffset: number, duration: number, level = 0.09) => {
      const bufferSize = Math.floor(ctx.sampleRate * duration);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100, now + startOffset);
      filter.Q.setValueAtTime(0.7, now + startOffset);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(level, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now + startOffset);
    };

    if (kind === 'trade') {
      tone(660, 0, 0.18, 0.14, 'triangle');
      tone(880, 0.11, 0.28, 0.15, 'triangle');
      tone(1174.66, 0.22, 0.26, 0.11, 'sine');
      navigator.vibrate?.([70, 40, 70]);
    } else if (kind === 'chat') {
      tone(740, 0, 0.11, 0.11, 'sine');
      tone(1046.5, 0.09, 0.18, 0.11, 'triangle');
      navigator.vibrate?.([40]);
    } else if (kind === 'reminder') {
      tone(587.33, 0, 0.16, 0.13, 'triangle');
      tone(783.99, 0.14, 0.18, 0.14, 'triangle');
      tone(1046.5, 0.28, 0.28, 0.12, 'sine');
      navigator.vibrate?.([90, 50, 90]);
    } else if (kind === 'bid') {
      // Crisp audible auction paddle bump
      tone(520, 0, 0.09, 0.16, 'triangle');
      tone(780, 0.06, 0.15, 0.15, 'triangle');
      navigator.vibrate?.([30]);
    } else if (kind === 'gavel' || kind === 'gavel_sold') {
      // Double wooden gavel crack + bright sold fanfare + stadium cheer burst
      tone(200, 0, 0.12, 0.24, 'square');
      tone(130, 0.02, 0.18, 0.2, 'triangle');
      tone(210, 0.18, 0.12, 0.24, 'square');
      tone(130, 0.2, 0.18, 0.2, 'triangle');
      tone(523.25, 0.34, 0.22, 0.14, 'sawtooth');
      tone(659.25, 0.44, 0.22, 0.14, 'sawtooth');
      tone(783.99, 0.54, 0.38, 0.15, 'triangle');
      tone(1046.5, 0.54, 0.42, 0.13, 'sine');
      cheerNoise(0.32, 0.85, 0.08);
      navigator.vibrate?.([100, 40, 120]);
    } else if (kind === 'gavel_unsold') {
      // Clear dull double thud for unsold lot
      tone(190, 0, 0.14, 0.19, 'triangle');
      tone(145, 0.16, 0.26, 0.16, 'sawtooth');
    } else if (kind === 'tick') {
      // Punchy final-5-second auction heartbeat beep
      tone(1046.5, 0, 0.09, 0.14, 'square');
    } else if (kind === 'victory_anthem') {
      // Uplifting Indian stadium-anthem-inspired victory fanfare (energetic brassy Sa-Re-Ga-Pa progression + crowd cheer)
      const notes: Array<[number, number, number, number]> = [
        [261.63, 0.0, 0.28, 0.12], // Sa
        [293.66, 0.24, 0.22, 0.12], // Re
        [329.63, 0.44, 0.32, 0.13], // Ga
        [329.63, 0.76, 0.22, 0.13], // Ga
        [329.63, 0.96, 0.22, 0.13], // Ga
        [349.23, 1.16, 0.22, 0.13], // Ma
        [392.0, 1.36, 0.38, 0.15], // Pa
        [440.0, 1.72, 0.24, 0.14], // Dha
        [392.0, 1.94, 0.28, 0.15], // Pa
        [523.25, 2.2, 0.65, 0.18], // High Sa!
        [392.0, 2.2, 0.65, 0.11], // Harmony Pa
        [659.25, 2.86, 0.35, 0.15], // High Ga
        [523.25, 3.16, 0.85, 0.19], // Resolution High Sa!
        [392.0, 3.16, 0.85, 0.12],
        [261.63, 3.16, 0.85, 0.14],
      ];
      for (const [freq, start, dur, vol] of notes) {
        tone(freq, start, dur, vol, 'sawtooth');
        tone(freq, start, dur, vol * 0.55, 'triangle');
      }
      // Subtle celebratory stadium drum pulse
      for (let t = 0; t < 3.2; t += 0.4) {
        tone(95, t, 0.14, 0.16, 'sine');
      }
      cheerNoise(2.15, 1.9, 0.11);
      navigator.vibrate?.([120, 60, 120, 60, 200]);
    } else if (kind === 'defeat_sting') {
      // Dramatic descending minor brass sting for match defeat
      const notes: Array<[number, number, number, number]> = [
        [293.66, 0.0, 0.35, 0.13], // D4
        [261.63, 0.34, 0.35, 0.12], // C4
        [233.08, 0.68, 0.38, 0.12], // Bb3
        [220.0, 1.06, 0.9, 0.14], // A3 (low somber resolve)
        [110.0, 1.06, 0.95, 0.13], // A2 bass
      ];
      for (const [freq, start, dur, vol] of notes) {
        tone(freq, start, dur, vol, 'triangle');
        tone(freq * 0.998, start, dur, vol * 0.45, 'sawtooth');
      }
      navigator.vibrate?.([200, 80, 120]);
    }
  } catch {
    // Ignore autoplay/audio device restrictions
  }
}

export function speakAuction(text: string): void {
  if (typeof window === 'undefined' || isSoundMuted() || !isAuctionVoiceEnabled()) return;
  try {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.06;
    utter.pitch = 1.02;
    utter.volume = 0.95;
    // Prefer an energetic English (India or UK/US) voice if installed on device
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => /en-IN/i.test(v.lang)) ??
      voices.find((v) => /en-GB/i.test(v.lang)) ??
      voices.find((v) => /^en/i.test(v.lang));
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech synthesis errors
  }
}

// Sends a real Google/Chrome OS notification bar push via ServiceWorker when installed/registered,
// falling back gracefully to window.Notification.
export function showBrowserNotification(title: string, body: string, tag?: string, url?: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const opts: NotificationOptions & { renotify?: boolean; vibrate?: number[]; data?: { url?: string } } = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    vibrate: [100, 40, 100],
    data: url ? { url } : undefined,
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg && typeof reg.showNotification === 'function') {
          return reg.showNotification(title, opts);
        }
        const n = new Notification(title, opts);
        n.onclick = () => {
          window.focus();
          if (url) window.location.assign(url);
          n.close();
        };
      })
      .catch(() => {
        try {
          new Notification(title, opts);
        } catch {
          // ignore
        }
      });
    return;
  }

  try {
    const n = new Notification(title, opts);
    n.onclick = () => {
      window.focus();
      if (url) window.location.assign(url);
      n.close();
    };
  } catch {
    // Ignore browser notification errors
  }
}
