import { useEffect, useState, type ChangeEvent } from 'react';
import { Music, RotateCcw, Sparkles, Trophy, Upload, Volume2 } from 'lucide-react';
import { apiJson } from '../lib/firebase.ts';
import {
  clearLocalCustomAudio,
  getActiveCustomAudioInfo,
  getWinnerGlimpseInfo,
  playChampionAudio,
  playNotifySound,
  refreshCustomAudioMeta,
  setLocalCustomAudio,
  stopCustomAudio,
  type CustomAudioKind,
  type CustomAudioMetaItem,
} from '../lib/notify-sound.ts';

interface CustomAudioManagerProps {
  isAdmin: boolean;
  /** 'admin' renders the dedicated Administration block including Winner Glimpse; 'settings' renders user audio overrides. */
  variant?: 'admin' | 'settings';
}

export function CustomAudioManager({ isAdmin, variant = 'settings' }: CustomAudioManagerProps) {
  const [audioInfo, setAudioInfo] = useState<Record<CustomAudioKind, CustomAudioMetaItem | null>>({
    victory_anthem: null,
    defeat_sting: null,
    champion_audio: null,
  });
  const [glimpseInfo, setGlimpseInfo] = useState<ReturnType<typeof getWinnerGlimpseInfo>>(null);
  const [glimpseVideoErr, setGlimpseVideoErr] = useState(false);
  const [audioMsg, setAudioMsg] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState<string | null>(null);
  const [audioBusy, setAudioBusy] = useState<CustomAudioKind | 'winner_glimpse' | null>(null);

  const syncAudioState = async () => {
    await refreshCustomAudioMeta();
    setAudioInfo({
      victory_anthem: getActiveCustomAudioInfo('victory_anthem'),
      defeat_sting: getActiveCustomAudioInfo('defeat_sting'),
      champion_audio: getActiveCustomAudioInfo('champion_audio'),
    });
    setGlimpseInfo(getWinnerGlimpseInfo());
    setGlimpseVideoErr(false);
  };

  useEffect(() => {
    void syncAudioState();
    return () => stopCustomAudio();
  }, []);

  const handleAudioUpload = async (kind: CustomAudioKind, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const maxMb = kind === 'champion_audio' ? 10 : 6;
    if (file.size > maxMb * 1024 * 1024) {
      setAudioErr(`Audio file must be under ${maxMb} MB.`);
      setAudioMsg(null);
      return;
    }
    setAudioBusy(kind);
    setAudioMsg(null);
    setAudioErr(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Could not read audio file.'));
        reader.readAsDataURL(file);
      });
      const mimeType = file.type || 'audio/mpeg';
      const slotLabel =
        kind === 'victory_anthem'
          ? 'Victory'
          : kind === 'champion_audio'
            ? 'Tournament Champion'
            : 'Losing';
      if (isAdmin) {
        await apiJson(`/api/audio/${kind}`, {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            mimeType,
            dataBase64: dataUrl,
          }),
        });
        clearLocalCustomAudio(kind);
        setAudioMsg(`Saved global ${slotLabel} match audio: ${file.name} (plays for every player).`);
      } else {
        const ok = setLocalCustomAudio(kind, { dataUrl, filename: file.name, mimeType });
        if (!ok) {
          throw new Error('File is too large for browser storage. Try a shorter clip under 2 MB.');
        }
        setAudioMsg(`Saved personal ${slotLabel} sound: ${file.name} on this device.`);
      }
      await syncAudioState();
    } catch (err) {
      setAudioErr(err instanceof Error ? err.message : 'Unable to save custom audio.');
    } finally {
      setAudioBusy(null);
    }
  };

  const handleGlimpseUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      setAudioErr('Winner glimpse file must be under 25 MB.');
      setAudioMsg(null);
      return;
    }
    setAudioBusy('winner_glimpse');
    setAudioMsg(null);
    setAudioErr(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });
      const ext = file.name.toLowerCase().split('.').pop() ?? '';
      const extMimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
        mp4: 'video/mp4',
        webm: 'video/webm',
        mov: 'video/quicktime',
        m4v: 'video/x-m4v',
        '3gp': 'video/3gpp',
        '3g2': 'video/3gpp2',
        mpeg: 'video/mpeg',
        mpg: 'video/mpeg',
        mkv: 'video/x-matroska',
        avi: 'video/x-msvideo',
        ogv: 'video/ogg',
      };
      const mimeType = file.type || extMimeMap[ext] || 'video/mp4';
      await apiJson('/api/audio/winner_glimpse', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          mimeType,
          dataBase64: dataUrl,
        }),
      });
      setAudioMsg(`Saved Tournament Winner Glimpse: ${file.name} (shown to the champion when a tournament finishes).`);
      await syncAudioState();
    } catch (err) {
      setAudioErr(err instanceof Error ? err.message : 'Unable to save winner glimpse media.');
    } finally {
      setAudioBusy(null);
    }
  };

  const handleAudioReset = async (kind: CustomAudioKind | 'winner_glimpse') => {
    setAudioBusy(kind);
    setAudioMsg(null);
    setAudioErr(null);
    try {
      if (kind !== 'winner_glimpse') {
        stopCustomAudio();
        clearLocalCustomAudio(kind);
      }
      if (isAdmin) {
        await apiJson(`/api/audio/${kind}`, { method: 'DELETE' });
      }
      setAudioMsg(
        kind === 'winner_glimpse'
          ? 'Removed custom Winner Glimpse. Default champion trophy graphic will be shown.'
          : kind === 'champion_audio'
            ? 'Removed Tournament Champion Audio. Falls back to Global Victory Match Sound.'
            : `Reset ${kind === 'victory_anthem' ? 'Victory' : 'Losing'} sound to built-in stadium audio.`,
      );
      await syncAudioState();
    } catch (err) {
      setAudioErr(err instanceof Error ? err.message : 'Unable to reset media.');
    } finally {
      setAudioBusy(null);
    }
  };

  const soundSlots: Array<{ kind: 'victory_anthem' | 'defeat_sting'; label: string; desc: string; accent: string }> = [
    {
      kind: 'victory_anthem',
      label: 'Victory Match Sound',
      desc: 'Plays automatically for the winning franchise and championship celebration.',
      accent: 'border-emerald-500/40 bg-emerald-500/8',
    },
    {
      kind: 'defeat_sting',
      label: 'Losing Match Sound',
      desc: 'Plays automatically when a team loses a match.',
      accent: 'border-rose-500/40 bg-rose-500/8',
    },
  ];

  const isAdminBlock = variant === 'admin';
  const glimpseIsVideo = Boolean(glimpseInfo?.mimeType?.startsWith('video/'));

  return (
    <div
      className={`bg-[#142038] border rounded-xl p-5 sm:p-6 space-y-4 ${
        isAdminBlock ? 'border-amber-400/35' : 'border-cyan-500/25'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Music className={`w-5 h-5 shrink-0 mt-0.5 ${isAdminBlock ? 'text-amber-300' : 'text-cyan-300'}`} />
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-100">
              {isAdminBlock
                ? 'Match Result Audio & Winner Glimpse (Global)'
                : 'Custom Victory & Losing Sounds'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {isAdmin
                ? 'Upload global Victory/Losing audio (max 6 MB) and a Tournament Winner Glimpse image, GIF, or short video (MP4, MOV, WebM, M4V, 3GP · max 25 MB) shown when a tournament finishes.'
                : 'Upload your own MP3, WAV, OGG, or M4A clips on this device, or use the official sounds configured by the Admin.'}
            </p>
          </div>
        </div>
        {isAdmin && (
          <span className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-400/40 text-[10px] font-bold uppercase tracking-wide text-amber-200">
            Admin Global Media
          </span>
        )}
      </div>

      {audioMsg && (
        <div className="p-3 rounded-lg bg-emerald-500/12 border border-emerald-400/35 text-xs text-emerald-100">
          {audioMsg}
        </div>
      )}
      {audioErr && (
        <div className="p-3 rounded-lg bg-rose-500/12 border border-rose-400/35 text-xs text-rose-200">
          {audioErr}
        </div>
      )}

      <div className={isAdminBlock ? 'grid md:grid-cols-2 gap-4' : 'space-y-3'}>
        {soundSlots.map((slot) => {
          const info = audioInfo[slot.kind];
          return (
            <div key={slot.kind} className={`p-4 rounded-xl border ${slot.accent} space-y-3 flex flex-col justify-between`}>
              <div>
                <p className="text-sm font-bold text-slate-100">{slot.label}</p>
                <p className="text-[11px] text-slate-400 mt-0.5">{slot.desc}</p>
                <p className="text-[11px] font-mono text-cyan-200 mt-2 truncate">
                  {info
                    ? `Active: ${info.filename} (${info.source === 'server' ? 'Global' : 'This device'})`
                    : 'Active: Built-in stadium audio'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0D6E4F] hover:bg-[#09573E] text-white text-xs font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{audioBusy === slot.kind ? 'Uploading...' : info ? 'Replace Audio' : 'Upload Audio'}</span>
                  <input
                    type="file"
                    accept="audio/*"
                    disabled={audioBusy !== null}
                    onChange={(e) => void handleAudioUpload(slot.kind, e)}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => playNotifySound(slot.kind)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-100 text-xs font-semibold"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Preview
                </button>
                <button
                  type="button"
                  onClick={() => stopCustomAudio()}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 text-xs font-medium"
                >
                  Stop
                </button>
                {info && (
                  <button
                    type="button"
                    disabled={audioBusy !== null}
                    onClick={() => void handleAudioReset(slot.kind)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 text-xs font-medium"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Default
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Tournament Winner Glimpse Uploader (Administration block only) */}
      {isAdminBlock && isAdmin && (
        <div className="p-4 rounded-xl border border-amber-400/40 bg-gradient-to-br from-amber-500/10 to-slate-900/60 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Trophy className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                  Tournament Winner Glimpse
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                </p>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Upload a celebration image, GIF, or short video clip (PNG, JPG, WebP, GIF, MP4, MOV, WebM, M4V, 3GP, MKV, AVI · max 25 MB). Shown to the winning team as soon as a tournament finishes!
                </p>
                <p className="text-[11px] font-mono text-amber-200 mt-1.5 truncate">
                  {glimpseInfo ? `Active: ${glimpseInfo.filename}` : 'Active: Default champion trophy showcase'}
                </p>
              </div>
            </div>
          </div>

          {glimpseInfo && (
            <div className="rounded-xl overflow-hidden border border-amber-400/35 bg-black/50 max-w-md">
              {glimpseIsVideo ? (
                glimpseVideoErr ? (
                  <div className="p-4 text-xs text-amber-200 bg-amber-500/10">
                    Uploaded video saved ({glimpseInfo.filename}), but this browser couldn&apos;t preview its codec. Try MP4 (H.264) or upload a Champion Audio fallback below.
                  </div>
                ) : (
                  <video
                    src={glimpseInfo.url}
                    controls
                    muted
                    loop
                    playsInline
                    preload="metadata"
                    onError={() => setGlimpseVideoErr(true)}
                    className="w-full max-h-56 object-contain bg-black"
                  />
                )
              ) : (
                <img
                  src={glimpseInfo.url}
                  alt="Winner glimpse preview"
                  className="w-full max-h-56 object-cover"
                />
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>
                {audioBusy === 'winner_glimpse'
                  ? 'Uploading...'
                  : glimpseInfo
                    ? 'Replace Winner Glimpse'
                    : 'Upload Image / Short Video'}
              </span>
              <input
                type="file"
                accept="image/*,video/*,.mp4,.webm,.mov,.m4v,.3gp,.3g2,.mkv,.avi,.ogv"
                disabled={audioBusy !== null}
                onChange={(e) => void handleGlimpseUpload(e)}
                className="hidden"
              />
            </label>
            {glimpseInfo && (
              <button
                type="button"
                disabled={audioBusy !== null}
                onClick={() => void handleAudioReset('winner_glimpse')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 text-xs font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>

          {/* Dedicated Champion Audio Fallback / Companion */}
          <div className="pt-3 mt-3 border-t border-amber-400/25 space-y-2.5">
            <div>
              <p className="text-xs font-bold text-amber-200">
                Tournament Champion Audio (Used if no video glimpse or video cannot play)
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Upload an MP3, WAV, OGG, M4A, or AAC anthem (max 10 MB) that plays when the tournament ends and champions are crowned.
              </p>
              <p className="text-[11px] font-mono text-cyan-200 mt-1 truncate">
                {audioInfo.champion_audio
                  ? `Active: ${audioInfo.champion_audio.filename} (Global)`
                  : 'Active: Falls back to Global Victory Match Sound'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {audioBusy === 'champion_audio'
                    ? 'Uploading...'
                    : audioInfo.champion_audio
                      ? 'Replace Champion Audio'
                      : 'Upload Champion Audio'}
                </span>
                <input
                  type="file"
                  accept="audio/*"
                  disabled={audioBusy !== null}
                  onChange={(e) => void handleAudioUpload('champion_audio', e)}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => playChampionAudio()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-100 text-xs font-semibold"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => stopCustomAudio()}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 text-xs font-medium"
              >
                Stop
              </button>
              {audioInfo.champion_audio && (
                <button
                  type="button"
                  disabled={audioBusy !== null}
                  onClick={() => void handleAudioReset('champion_audio')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-300 text-xs font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
