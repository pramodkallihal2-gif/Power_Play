import { useState } from 'react';
import {
  buildFieldPreset,
  inferPresetFromSlots,
  isPowerplayOver,
  maxOutsideFielders,
  type FieldPlacement,
  type FieldPreset,
  type FieldSlot,
} from '../lib/fielding.ts';

interface FieldVisualizerProps {
  placement?: FieldPlacement;
  fieldSetting: FieldPreset;
  currentOver: number;
  oversLimit: number;
  isSuperOver: boolean;
  canEdit: boolean;
  busy?: boolean;
  onSavePreset: (preset: FieldPreset) => void;
  onSavePlacement: (placement: FieldPlacement) => void;
}

export function FieldVisualizer({
  placement,
  fieldSetting,
  currentOver,
  oversLimit,
  isSuperOver,
  canEdit,
  busy = false,
  onSavePreset,
  onSavePlacement,
}: FieldVisualizerProps) {
  const [ruleError, setRuleError] = useState<string | null>(null);

  const inPP = isPowerplayOver(currentOver, oversLimit, isSuperOver);
  const maxOut = maxOutsideFielders(currentOver, oversLimit, isSuperOver);
  const activePlacement: FieldPlacement =
    placement && Array.isArray(placement.slots) && placement.slots.length === 9
      ? placement
      : buildFieldPreset(fieldSetting, currentOver, oversLimit, isSuperOver);

  const outsideCount = activePlacement.slots.filter((s) => s.ring === 'out').length;
  const insideCount = activePlacement.slots.length - outsideCount;

  const toggleSlot = (slot: FieldSlot) => {
    if (!canEdit || busy) return;
    setRuleError(null);
    const nextRing = slot.ring === 'in' ? 'out' : 'in';
    if (nextRing === 'out' && outsideCount >= maxOut) {
      setRuleError(
        inPP
          ? `Powerplay rule: max ${maxOut} fielders outside the 30-yard circle.`
          : `Fielding rule: max ${maxOut} fielders outside the 30-yard circle.`,
      );
      return;
    }
    const nextSlots = activePlacement.slots.map((s) =>
      s.id === slot.id ? { ...s, ring: nextRing as 'in' | 'out' } : s,
    );
    const nextPlacement: FieldPlacement = {
      preset: inferPresetFromSlots(nextSlots),
      slots: nextSlots,
    };
    onSavePlacement(nextPlacement);
  };

  // Convert angleDeg (0 = top/bowler end, 180 = bottom/keeper end) to SVG coordinates
  const cx = 140;
  const cy = 140;
  const toXY = (angleDeg: number, radius: number) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return {
      x: cx + Math.cos(rad) * radius,
      y: cy + Math.sin(rad) * radius,
    };
  };

  return (
    <div className="bg-[#142038] border border-cyan-500/20 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-100">
            Field Placement{' '}
            <span className="text-xs font-normal text-slate-400">
              · {inPP ? 'Powerplay' : 'Standard Overs'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
            {insideCount} inside · <strong className="text-slate-200">{outsideCount}/{maxOut}</strong> outside 30-yard circle
            {canEdit ? ' · Click a fielder dot to move in/out' : ' · Live view'}
          </p>
        </div>

        {canEdit && (
          <div className="flex items-center gap-1 p-1 bg-slate-800/80 rounded-lg">
            {(['attacking', 'balanced', 'defensive'] as const).map((fs) => (
              <button
                key={fs}
                type="button"
                disabled={busy}
                onClick={() => {
                  setRuleError(null);
                  onSavePreset(fs);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize disabled:opacity-40 ${
                  activePlacement.preset === fs
                    ? 'bg-[#142038] text-slate-100 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {fs}
              </button>
            ))}
          </div>
        )}
      </div>

      {ruleError && (
        <div className="p-2.5 rounded-lg bg-amber-500/12 border border-amber-500/35 text-xs text-amber-300">
          {ruleError}
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-center gap-5">
        <svg
          viewBox="0 0 280 280"
          className="w-60 h-60 shrink-0 select-none"
          role="img"
          aria-label="Cricket field placement diagram"
        >
          {/* Outer grass oval */}
          <circle cx={cx} cy={cy} r={128} fill="#0F7A57" stroke="#0B5C41" strokeWidth="3" />
          {/* Boundary rope */}
          <circle cx={cx} cy={cy} r={116} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2" />
          {/* 30-yard inner circle */}
          <circle
            cx={cx}
            cy={cy}
            r={64}
            fill="rgba(255,255,255,0.06)"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
          {/* Pitch strip */}
          <rect x={cx - 8} y={cy - 24} width={16} height={48} rx={2} fill="#E7D6B5" stroke="#C5AF86" strokeWidth="1" />
          {/* Stumps marks */}
          <line x1={cx - 4} y1={cy - 18} x2={cx + 4} y2={cy - 18} stroke="#5C4033" strokeWidth="1.5" />
          <line x1={cx - 4} y1={cy + 18} x2={cx + 4} y2={cy + 18} stroke="#5C4033" strokeWidth="1.5" />

          {/* Bowler (fixed) */}
          <g>
            <circle cx={cx} cy={cy - 36} r={7} fill="#111C33" stroke="#FFFFFF" strokeWidth="1.5" />
            <text x={cx} y={cy - 33.5} textAnchor="middle" fill="#FFFFFF" fontSize="6.5" fontWeight="bold">
              B
            </text>
          </g>
          {/* Wicketkeeper (fixed) */}
          <g>
            <circle cx={cx} cy={cy + 36} r={7} fill="#F59E0B" stroke="#FFFFFF" strokeWidth="1.5" />
            <text x={cx} y={cy + 38.5} textAnchor="middle" fill="#111C33" fontSize="6" fontWeight="bold">
              WK
            </text>
          </g>

          {/* 9 Interactive Outfielders */}
          {activePlacement.slots.map((slot, idx) => {
            const radius = slot.ring === 'out' ? 104 : 49;
            const pos = toXY(slot.angleDeg, radius);
            return (
              <g
                key={slot.id}
                onClick={() => toggleSlot(slot)}
                className={canEdit ? 'cursor-pointer' : ''}
              >
                <title>
                  {slot.label} ({slot.ring === 'out' ? 'Outside' : 'Inside 30-yd'})
                  {canEdit ? ' — click to move' : ''}
                </title>
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={canEdit ? 9 : 8}
                  fill={slot.ring === 'out' ? '#FFFFFF' : '#10B981'}
                  stroke={slot.ring === 'out' ? '#111C33' : '#FFFFFF'}
                  strokeWidth="1.75"
                />
                <text
                  x={pos.x}
                  y={pos.y + 3}
                  textAnchor="middle"
                  fill={slot.ring === 'out' ? '#111C33' : '#FFFFFF'}
                  fontSize="8"
                  fontWeight="bold"
                >
                  {idx + 1}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="flex-1 w-full space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-3 pb-2 border-b border-cyan-500/20 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Inside 30-yd
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-white border border-slate-900 inline-block" /> Outside rope
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" /> WK
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-slate-950 border border-slate-400 inline-block" /> Bowler
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {activePlacement.slots.map((slot, idx) => (
              <button
                key={slot.id}
                type="button"
                disabled={!canEdit || busy}
                onClick={() => toggleSlot(slot)}
                className={`px-2.5 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors ${
                  slot.ring === 'out'
                    ? 'border-slate-700 bg-[#0F192D]/85 text-slate-100'
                    : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200'
                } ${canEdit ? 'hover:border-[#0D6E4F] cursor-pointer' : 'cursor-default'}`}
              >
                <span className="truncate">
                  <strong className="font-mono mr-1">{idx + 1}.</strong>
                  {slot.label.split(' / ')[slot.ring === 'out' ? 1 : 0] ?? slot.label}
                </span>
                <span className="text-[10px] font-mono uppercase shrink-0">
                  {slot.ring === 'out' ? 'OUT' : 'IN'}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
