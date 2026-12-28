interface FranchiseBadgeProps {
  code: string;
  primaryColor: string;
  secondaryColor?: string;
  textColor?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function FranchiseBadge({
  code,
  primaryColor,
  textColor = '#FFFFFF',
  size = 'md',
}: FranchiseBadgeProps) {
  const dims =
    size === 'sm'
      ? 'w-8 h-8 text-[10px] rounded-md'
      : size === 'lg'
        ? 'w-12 h-12 text-sm rounded-lg'
        : 'w-10 h-10 text-xs rounded-lg';

  return (
    <div
      className={`${dims} shrink-0 flex items-center justify-center font-display font-bold tracking-tight select-none border border-black/10`}
      style={{ backgroundColor: primaryColor, color: textColor }}
      aria-label={code}
    >
      {code}
    </div>
  );
}
