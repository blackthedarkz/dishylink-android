// Phone compass assist for manual Starlink Gen 3 / Mini alignment.
// Uses the device's magnetometer (DeviceOrientationEvent) to guide the user
// toward the dish's target azimuth in real time.

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CompassIcon } from "lucide-react";

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  let diff = ((toDeg - fromDeg + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return diff;
}

export function AlignmentCompass({ targetAzimuthDeg }: { targetAzimuthDeg: number }) {
  const { t } = useTranslation();
  const [active, setActive] = useState(false);
  const [heading, setHeading] = useState<number | null>(null);
  const [errorKey, setErrorKey] = useState<"unsupported" | "denied" | null>(null);

  useEffect(() => {
    if (!active) return;

    const handleOrientation = (event: DeviceOrientationEvent) => {
      const webkitHeading = (event as DeviceOrientationEvent & { webkitCompassHeading?: number })
        .webkitCompassHeading;
      if (typeof webkitHeading === "number" && Number.isFinite(webkitHeading)) {
        setHeading(webkitHeading);
        return;
      }
      if (typeof event.alpha === "number" && Number.isFinite(event.alpha)) {
        // Android absolute orientation: compass heading = (360 - alpha) % 360
        setHeading((360 - event.alpha) % 360);
      }
    };

    window.addEventListener("deviceorientationabsolute", handleOrientation as EventListener, true);
    window.addEventListener("deviceorientation", handleOrientation, true);
    return () => {
      window.removeEventListener(
        "deviceorientationabsolute",
        handleOrientation as EventListener,
        true,
      );
      window.removeEventListener("deviceorientation", handleOrientation, true);
    };
  }, [active]);

  const startCompass = async () => {
    setErrorKey(null);
    if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) {
      setErrorKey("unsupported");
      return;
    }
    const reqPerm = (
      DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }
    ).requestPermission;
    if (typeof reqPerm === "function") {
      try {
        const res = await reqPerm();
        if (res !== "granted") {
          setErrorKey("denied");
          return;
        }
      } catch {
        setErrorKey("denied");
        return;
      }
    }
    setActive(true);
  };

  const normalizedTarget = ((targetAzimuthDeg % 360) + 360) % 360;
  const delta = heading != null ? shortestAngleDelta(heading, normalizedTarget) : null;
  const aligned = delta != null && Math.abs(delta) <= 5;

  return (
    <div className='mt-3 rounded-2xl border border-border/80 bg-secondary/35 p-3.5'>
      <div className='flex items-center justify-between gap-2'>
        <span className='inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground'>
          <CompassIcon className='size-4 text-sky-400' />
          {t("toolkit.compassTitle")}
        </span>
        <button
          type='button'
          onClick={() => (active ? setActive(false) : void startCompass())}
          className='rounded-lg border border-border bg-background/70 px-2.5 py-1 text-[11.5px] font-semibold text-foreground hover:border-sky-500/40 hover:text-sky-300 cursor-pointer'
        >
          {active ? t("toolkit.compassStop") : t("toolkit.compassStart")}
        </button>
      </div>

      {errorKey && (
        <p className='mt-2 text-[12px] text-amber-300'>
          {errorKey === "denied" ? t("toolkit.compassDenied") : t("toolkit.compassUnsupported")}
        </p>
      )}

      {active && (
        <div className='mt-3 flex items-center gap-4'>
          {/* Rotating compass indicator */}
          <div className='relative flex size-16 flex-none items-center justify-center rounded-full border border-border bg-background/80'>
            <div
              className='flex size-full items-center justify-center transition-transform duration-150'
              style={{ transform: `rotate(${delta ?? 0}deg)` }}
            >
              <div
                className={`h-6 w-1 rounded-full ${aligned ? "bg-emerald-400" : "bg-sky-400"}`}
                style={{ transform: "translateY(-6px)" }}
              />
            </div>
            <span className='absolute size-2 rounded-full bg-foreground/80' />
          </div>

          <div className='min-w-0 flex-1 text-[12px]'>
            <div
              className={`text-[13.5px] font-semibold ${
                aligned ? "text-emerald-400" : "text-sky-300"
              }`}
            >
              {delta == null
                ? "…"
                : aligned
                  ? t("toolkit.compassAligned")
                  : delta > 0
                    ? t("toolkit.compassDeltaRight", { deg: Math.abs(delta).toFixed(0) })
                    : t("toolkit.compassDeltaLeft", { deg: Math.abs(delta).toFixed(0) })}
            </div>
            <div className='mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11.5px] text-muted-foreground tabular-nums'>
              <span>
                {t("toolkit.compassHeading")}: {heading != null ? `${heading.toFixed(0)}°` : "—"}
              </span>
              <span>
                {t("toolkit.compassTarget")}: {normalizedTarget.toFixed(0)}°
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
