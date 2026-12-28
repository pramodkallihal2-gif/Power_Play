export type FieldPreset = 'attacking' | 'balanced' | 'defensive';

export interface FieldSlot {
  id: string;
  label: string;
  ring: 'in' | 'out';
  angleDeg: number; // 0 = straight down the ground (behind bowler), 180 = behind wicketkeeper
}

export interface FieldPlacement {
  preset: FieldPreset;
  slots: FieldSlot[];
}

// 9 outfield positions (bowler and wicketkeeper are always fixed at pitch ends)
export const BASE_FIELD_POSITIONS: ReadonlyArray<{ id: string; label: string; angleDeg: number }> = [
  { id: 'slip', label: 'Slip / Third', angleDeg: 215 },
  { id: 'point', label: 'Point / Deep Point', angleDeg: 265 },
  { id: 'cover', label: 'Cover / Extra Cover', angleDeg: 310 },
  { id: 'midoff', label: 'Mid-off / Long-off', angleDeg: 342 },
  { id: 'midon', label: 'Mid-on / Long-on', angleDeg: 18 },
  { id: 'midwicket', label: 'Mid-wicket / Cow Corner', angleDeg: 62 },
  { id: 'squareleg', label: 'Square Leg / Deep Sq', angleDeg: 95 },
  { id: 'fineleg', label: 'Fine Leg', angleDeg: 142 },
  { id: 'gully', label: 'Short Mid / Backward', angleDeg: 238 },
];

export function getPowerplayOversLimit(oversLimit: number): number {
  if (oversLimit <= 5) return 2;
  if (oversLimit <= 10) return 3;
  return 6;
}

export function isPowerplayOver(currentOver: number, oversLimit: number, isSuperOver = false): boolean {
  if (isSuperOver) return true;
  return currentOver < getPowerplayOversLimit(oversLimit);
}

export function maxOutsideFielders(currentOver: number, oversLimit: number, isSuperOver = false): number {
  return isPowerplayOver(currentOver, oversLimit, isSuperOver) ? 2 : 5;
}

export function buildFieldPreset(
  preset: FieldPreset,
  currentOver: number,
  oversLimit: number,
  isSuperOver = false,
): FieldPlacement {
  const maxOut = maxOutsideFielders(currentOver, oversLimit, isSuperOver);

  // Preferred outside fielder IDs per preset
  let outsideOrder: string[];
  if (preset === 'attacking') {
    outsideOrder = ['fineleg', 'midwicket'];
  } else if (preset === 'balanced') {
    outsideOrder = ['midwicket', 'midoff', 'midon', 'point'];
  } else {
    outsideOrder = ['midwicket', 'midoff', 'midon', 'cover', 'fineleg'];
  }

  const allowedOut = new Set(outsideOrder.slice(0, maxOut));
  const slots: FieldSlot[] = BASE_FIELD_POSITIONS.map((pos) => ({
    id: pos.id,
    label: pos.label,
    angleDeg: pos.angleDeg,
    ring: allowedOut.has(pos.id) ? 'out' : 'in',
  }));

  return { preset, slots };
}

export function validateFieldPlacement(
  placement: FieldPlacement,
  currentOver: number,
  oversLimit: number,
  isSuperOver = false,
): { valid: boolean; error?: string; outsideCount: number; maxOutside: number } {
  const maxOutside = maxOutsideFielders(currentOver, oversLimit, isSuperOver);
  if (!Array.isArray(placement.slots) || placement.slots.length !== 9) {
    return { valid: false, error: 'Field must contain exactly 9 outfielders (excluding bowler and keeper).', outsideCount: 0, maxOutside };
  }
  const outsideCount = placement.slots.filter((s) => s.ring === 'out').length;
  if (outsideCount > maxOutside) {
    const phase = isPowerplayOver(currentOver, oversLimit, isSuperOver) ? 'Powerplay' : 'non-Powerplay';
    return {
      valid: false,
      error: `Maximum ${maxOutside} fielders allowed outside the 30-yard circle during ${phase} overs (selected ${outsideCount}).`,
      outsideCount,
      maxOutside,
    };
  }
  return { valid: true, outsideCount, maxOutside };
}

export function enforceFieldRules(
  placement: FieldPlacement,
  currentOver: number,
  oversLimit: number,
  isSuperOver = false,
): FieldPlacement {
  const maxOutside = maxOutsideFielders(currentOver, oversLimit, isSuperOver);
  let outSoFar = 0;
  const slots = placement.slots.map((s) => {
    if (s.ring === 'out') {
      if (outSoFar < maxOutside) {
        outSoFar++;
        return s;
      }
      return { ...s, ring: 'in' as const };
    }
    return s;
  });
  return { preset: placement.preset, slots };
}

export function inferPresetFromSlots(slots: FieldSlot[]): FieldPreset {
  const out = slots.filter((s) => s.ring === 'out').length;
  if (out <= 2) return 'attacking';
  if (out >= 5) return 'defensive';
  return 'balanced';
}
