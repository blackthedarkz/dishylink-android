// DishyDroid app mark: stylized phased-array dish with orbital arc, cyan
// satellite node, and telemetry signal waves. Paints the dish in currentColor
// so it adapts seamlessly to light and dark themes.

export function AppLogo({ size = 26, ...props }: React.ComponentProps<"svg"> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox='0 0 108 108'
      fill='none'
      role='img'
      aria-label='DishyDroid'
      {...props}
    >
      {/* Orbital arc */}
      <path
        d='M 18 58 A 38 38 0 0 1 86 32'
        stroke='#22D3EE'
        strokeWidth={4.5}
        strokeLinecap='round'
        opacity={0.9}
      />
      {/* Satellite node */}
      <circle cx='81' cy='29' r='5.5' fill='#22D3EE' />
      {/* Telemetry signal waves */}
      <path
        d='M 50 45 A 11 11 0 0 1 64 40'
        stroke='#22D3EE'
        strokeWidth={3.5}
        strokeLinecap='round'
        opacity={0.85}
      />
      {/* Stylized rectangular dish */}
      <polygon points='25,59 66,45 78,56 37,70' fill='currentColor' />
      {/* Angled mast & cyan telemetry base */}
      <path d='M 54 65 L 51 82' stroke='currentColor' strokeWidth={5} strokeLinecap='round' />
      <path d='M 40 85 L 62 85' stroke='#22D3EE' strokeWidth={4.5} strokeLinecap='round' />
    </svg>
  );
}
