import type { MatchDelivery } from '../types/app.ts';

const VOICE_STORAGE_KEY = 'powerplay_female_commentary_enabled';

export function isCommentaryVoiceEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  const saved = window.localStorage.getItem(VOICE_STORAGE_KEY);
  return saved === null ? true : saved === 'true';
}

export function setCommentaryVoiceEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(VOICE_STORAGE_KEY, String(enabled));
  if (!enabled && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

const FEMALE_VOICE_HINTS = [
  'google uk english female',
  'google us english',
  'microsoft heera',
  'microsoft neerja',
  'microsoft aria',
  'microsoft jenny',
  'microsoft zira',
  'samantha',
  'veena',
  'karen',
  'moira',
  'tessa',
  'victoria',
  'fiona',
  'serena',
  'female',
  'woman',
  'zira',
  'aria',
  'jenny',
  'heera',
  'neerja',
  'kalpana',
  'swara',
  'kavya',
  'aditi',
  'raveena',
];

const MALE_VOICE_HINTS = [
  'male',
  'david',
  'mark',
  'george',
  'daniel',
  'james',
  'alex',
  'fred',
  'tom',
  'arthur',
  'prabhat',
  'ravi',
  'rishi',
  'madhur',
  'guy',
  'andrew',
  'brian',
];

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  try {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      window.speechSynthesis.getVoices();
    });
  } catch {
    // ignore
  }
}

function pickFemaleEnglishVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const isEn = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().startsWith('en');
  const nameOf = (v: SpeechSynthesisVoice) => v.name.toLowerCase();

  // 1. Prefer Indian English female voice if available
  const enInFemale = voices.find(
    (v) =>
      v.lang.toLowerCase() === 'en-in' &&
      !MALE_VOICE_HINTS.some((m) => nameOf(v).includes(m)) &&
      FEMALE_VOICE_HINTS.some((f) => nameOf(v).includes(f)),
  );
  if (enInFemale) return enInFemale;

  // 2. Any explicit English female voice
  const enFemale = voices.find(
    (v) =>
      isEn(v) &&
      !MALE_VOICE_HINTS.some((m) => nameOf(v).includes(m)) &&
      FEMALE_VOICE_HINTS.some((f) => nameOf(v).includes(f)),
  );
  if (enFemale) return enFemale;

  // 3. Indian English voice (tuned pitch upward slightly)
  const enIn = voices.find((v) => v.lang.toLowerCase() === 'en-in' && !MALE_VOICE_HINTS.some((m) => nameOf(v).includes(m)));
  if (enIn) return enIn;

  // 4. Any English voice not obviously male
  const nonMaleEn = voices.find((v) => isEn(v) && !MALE_VOICE_HINTS.some((m) => nameOf(v).includes(m)));
  if (nonMaleEn) return nonMaleEn;

  // 5. Fallback to first English voice
  return voices.find(isEn) ?? voices[0] ?? null;
}

/**
 * Formats ONLY the punchy ball-by-ball result for loud spoken commentary.
 */
export function formatBallResultSpeech(d: MatchDelivery): string {
  if (d.extraType === 'wide') {
    if (d.extras >= 5) return 'Wide, FOUR!';
    if (d.extras > 1) return `Wide, ${d.extras} runs`;
    return 'Wide ball!';
  }

  if (d.extraType === 'no_ball') {
    if (d.runsBatter === 6) return 'No ball, SIX!';
    if (d.runsBatter === 4) return 'No ball, FOUR!';
    if (d.runsBatter > 0) return `No ball, ${d.runsBatter} ${d.runsBatter === 1 ? 'run' : 'runs'}`;
    return 'No ball!';
  }

  if (d.isWicket) {
    const wt = (d.wicketType ?? '').toLowerCase();
    if (wt === 'bowled') return 'OUT! Bowled!';
    if (wt === 'lbw') return 'OUT! LBW!';
    if (wt === 'run_out') return 'OUT! Run out!';
    if (wt === 'stumped') return 'OUT! Stumped!';
    if (wt === 'caught') return 'OUT! Caught!';
    return 'OUT! Wicket!';
  }

  if (d.extraType === 'leg_bye') {
    return d.totalRuns === 1 ? 'One leg bye' : `${d.totalRuns} leg byes`;
  }
  if (d.extraType === 'bye') {
    return d.totalRuns === 1 ? 'One bye' : `${d.totalRuns} byes`;
  }

  if (d.runsBatter === 6) return 'SIX!';
  if (d.runsBatter === 4) return 'FOUR!';
  if (d.runsBatter === 3) return 'Three runs';
  if (d.runsBatter === 2) return 'Two runs';
  if (d.runsBatter === 1) return 'One run';
  return 'Dot ball';
}

export function speakCommentaryResult(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const trimmed = text.trim();
  if (!trimmed) return;

  try {
    // Cancel stale queued balls so live audio stays crisp and loud
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(trimmed);
    const chosen = pickFemaleEnglishVoice();
    if (chosen) {
      utterance.voice = chosen;
      utterance.lang = chosen.lang || 'en-IN';
    } else {
      utterance.lang = 'en-IN';
    }
    utterance.volume = 1.0; // Loudest allowed volume
    utterance.rate = trimmed.includes('SIX') || trimmed.includes('FOUR') || trimmed.includes('OUT') ? 1.02 : 1.1;
    // Slightly higher pitch ensures a bright female stadium-announcer tone across engines
    utterance.pitch = chosen && FEMALE_VOICE_HINTS.some((f) => chosen.name.toLowerCase().includes(f)) ? 1.12 : 1.28;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore autoplay or synthesis errors safely
  }
}

export function speakBallDelivery(d: MatchDelivery): void {
  if (!isCommentaryVoiceEnabled()) return;
  speakCommentaryResult(formatBallResultSpeech(d));
}
