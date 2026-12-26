// DishyDroid official app mark rendered from the bundled high-DPI icon asset.

export function AppLogo({
  size = 26,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src='/logo.png'
      alt='DishyDroid'
      width={size}
      height={size}
      draggable={false}
      className={`rounded-[6px] object-cover select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
