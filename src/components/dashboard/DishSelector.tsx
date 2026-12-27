// Compact antenna / service-line switcher for the TopBar.
// Defaults to the locally connected Starlink Wi-Fi dish when reachable, and
// lets users with multiple dishes on their Starlink account switch between
// them in one tap.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, ChevronDownIcon, CloudIcon, LayoutGridIcon, WifiIcon } from "lucide-react";
import type { CloudServiceLineSummary } from "../../lib/starlinkCloud";
import { dishShortLabel } from "../../hooks/useDishSelector";

interface DishSelectorProps {
  lines: CloudServiceLineSummary[];
  activeCloudLine: CloudServiceLineSummary | null;
  lanOnline: boolean;
  localDishId?: string;
  remoteOverride: boolean;
  switching: boolean;
  onSelectLocal: () => void;
  onSelectLine: (line: CloudServiceLineSummary) => void;
  onOpenMultiDish?: () => void;
}

function shortLocalName(localDishId: string | undefined, fallback: string): string {
  if (!localDishId) return fallback;
  const tail = localDishId.split("-").pop() ?? localDishId;
  const hex = tail.slice(-6).toUpperCase();
  return hex ? `STARLINK ${hex}` : fallback;
}

export function DishSelector({
  lines,
  activeCloudLine,
  lanOnline,
  localDishId,
  remoteOverride,
  switching,
  onSelectLocal,
  onSelectLine,
  onOpenMultiDish,
}: DishSelectorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const showingLocal = lanOnline && !remoteOverride;
  const localMatchLine = localDishId ? lines.find((l) => l.dishId === localDishId) : undefined;
  const triggerLabel = showingLocal
    ? localMatchLine?.nickname?.trim() || t("remote.localShort")
    : activeCloudLine
      ? dishShortLabel(activeCloudLine)
      : t("remote.badge");

  const canSwitch = lines.length > 1 || (lanOnline && lines.length > 0);

  if (!canSwitch) {
    // Single-antenna remote pill (no dropdown needed)
    if (!showingLocal) {
      return (
        <span className='inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-sky-400/25 bg-sky-500/12 px-2.5 py-1 text-[11.5px] font-semibold text-sky-300'>
          <span className='size-[7px] flex-none rounded-full bg-sky-400 animate-[status-pulse_2.2s_steps(6)_infinite]' />
          {t("remote.badge")}
        </span>
      );
    }
    return null;
  }

  return (
    <div ref={containerRef} className='relative'>
      <button
        type='button'
        disabled={switching}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup='menu'
        aria-expanded={open}
        className={`inline-flex max-w-[148px] sm:max-w-[200px] items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
          showingLocal
            ? "border-emerald-500/25 bg-emerald-500/12 text-emerald-300 hover:bg-emerald-500/20"
            : "border-sky-400/25 bg-sky-500/12 text-sky-300 hover:bg-sky-500/20"
        }`}
      >
        <span
          className={`size-[7px] flex-none rounded-full animate-[status-pulse_2.2s_steps(6)_infinite] ${
            showingLocal ? "bg-emerald-400" : "bg-sky-400"
          }`}
        />
        <span className='truncate'>{switching ? t("remote.switching") : triggerLabel}</span>
        <ChevronDownIcon
          className={`size-3.5 flex-none transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role='menu'
          style={{ backgroundColor: "var(--page)" }}
          className='fixed inset-x-3.5 top-[58px] z-50 overflow-hidden rounded-2xl border border-border p-2 shadow-[0_16px_48px_rgba(0,0,0,0.75)] animate-[rise_160ms_ease_both] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[276px]'
        >
          {lanOnline && (
            <>
              <div className='px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground'>
                {t("remote.currentWifi")}
              </div>
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setOpen(false);
                  onSelectLocal();
                }}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                  showingLocal ? "bg-emerald-500/12 text-foreground" : "hover:bg-secondary/70"
                }`}
              >
                <span className='flex size-7 flex-none items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400'>
                  <WifiIcon className='size-3.5' />
                </span>
                <div className='min-w-0 flex-1'>
                  <div className='truncate text-[12.5px] font-semibold text-foreground'>
                    {localMatchLine?.nickname?.trim() ||
                      shortLocalName(localDishId, t("remote.localShort"))}
                  </div>
                  <div className='truncate text-[11px] text-emerald-400'>
                    {t("remote.connectedLocally")}
                  </div>
                </div>
                {showingLocal && <CheckIcon className='size-4 flex-none text-emerald-400' />}
              </button>
              <div className='my-1.5 h-px bg-border/70' />
            </>
          )}

          <div className='px-2.5 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.07em] text-muted-foreground'>
            {t("remote.accountDishes", { count: lines.length })}
          </div>
          <div className='max-h-[260px] overflow-y-auto thin-scroll flex flex-col gap-0.5'>
            {lines.map((line) => {
              const isLocalMatch = Boolean(lanOnline && localDishId && line.dishId === localDishId);
              const isSelected =
                !showingLocal &&
                activeCloudLine?.serviceLineNumber === line.serviceLineNumber &&
                activeCloudLine?.dishId === line.dishId;
              const label = dishShortLabel(line);
              return (
                <button
                  key={`${line.serviceLineNumber}::${line.dishId ?? ""}`}
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setOpen(false);
                    onSelectLine(line);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer ${
                    isSelected ? "bg-sky-500/14 text-foreground" : "hover:bg-secondary/70"
                  }`}
                >
                  <span className='relative flex size-7 flex-none items-center justify-center rounded-lg bg-sky-500/12 text-sky-400'>
                    <CloudIcon className='size-3.5' />
                    <span
                      className={`absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-card ${
                        line.online || isLocalMatch ? "bg-emerald-400" : "bg-muted-foreground/50"
                      }`}
                    />
                  </span>
                  <div className='min-w-0 flex-1'>
                    <div className='flex items-center gap-1.5'>
                      <span className='truncate text-[12.5px] font-semibold text-foreground'>
                        {label}
                      </span>
                      {isLocalMatch && (
                        <span className='rounded bg-emerald-500/15 px-1 py-0.5 text-[9.5px] font-semibold text-emerald-400'>
                          {t("remote.wifiTag")}
                        </span>
                      )}
                    </div>
                    <div className='truncate text-[11px] text-muted-foreground'>
                      {line.address ?? line.serviceLineNumber}
                    </div>
                  </div>
                  {isSelected && <CheckIcon className='size-4 flex-none text-sky-400' />}
                </button>
              );
            })}
          </div>

          {onOpenMultiDish && lines.length > 0 && (
            <>
              <div className='my-1.5 h-px bg-border/70' />
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setOpen(false);
                  onOpenMultiDish();
                }}
                className='flex w-full items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] font-semibold text-sky-400 transition-colors hover:bg-sky-500/12 cursor-pointer'
              >
                <LayoutGridIcon className='size-3.5' />
                {t("remote.allDishes")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
