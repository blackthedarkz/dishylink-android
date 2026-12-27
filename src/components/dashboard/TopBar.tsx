// Sticky status strip: wordmark on the left; live connection state, dish
// identity, alerts and the theme toggle on the right. Below 1080px the secondary
// status readouts (country, uptime) drop so the strip stays on one line.

import { LaptopIcon } from "../../assets/icons/LaptopIcon";
import { useTranslation } from "react-i18next";
import { MoonIcon } from "../../assets/icons/MoonIcon";
import { SunIcon } from "../../assets/icons/SunIcon";
import { nextTheme, type ThemeName } from "../../lib/theme";
import type { DishConnectionState } from "../../hooks/useDishTelemetry";
import type { DishStatusJson } from "@core/dishClient";
import type { TranslationKey } from "../../i18n";
import { formatUptime } from "../../lib/format";
import { AlertsMenu } from "../alerts/AlertsMenu";
import { AppLogo } from "../../assets/icons/AppLogo";
import type { DeviceAlerts } from "../../hooks/useDeviceAlerts";
import type { DishSelectorState } from "../../hooks/useDishSelector";
import { DishSelector } from "./DishSelector";

interface TopBarProps {
  connectionState: DishConnectionState;
  cloudRemoteOnline?: boolean;
  dishSelector?: DishSelectorState;
  localDishId?: string;
  status: DishStatusJson | null;
  theme: ThemeName;
  onCycleTheme: () => void;
  deviceAlerts: DeviceAlerts;
  notificationsOn: boolean;
  notificationsBlockedReason: string | null;
  onToggleNotifications: () => void;
  onOpenMultiDish?: () => void;
}

const CONNECTION_LABEL: Record<DishConnectionState, TranslationKey> = {
  connecting: "status.connecting",
  online: "status.online",
  unreachable: "status.dishUnreachable",
};

// The status dot: a 7px disc that pulses while the link is live or being found,
// and sits still once the dish is unreachable. The halo moves in steps of under a
// pixel because it never stops: eased, it repainted the window on every display
// frame, about a quarter of a CPU core for seven pixels.
const statusDot = "size-[7px] flex-none rounded-full";
const CONNECTION_DOT: Record<DishConnectionState, string> = {
  connecting: "bg-ink-muted animate-[status-pulse_1s_steps(6)_infinite]",
  online: "bg-status-good animate-[status-pulse_2.2s_steps(6)_infinite]",
  unreachable: "bg-status-critical",
};

// One face per mode; the button shows the mode it is in.
const THEME_ICON: Record<ThemeName, typeof SunIcon> = {
  light: SunIcon,
  dark: MoonIcon,
  system: LaptopIcon,
};

// Read-only status readouts (divider-separated, no button feel) and round icon
// button — repeated in the strip.
const statusItem =
  "inline-flex items-center gap-[7px] whitespace-nowrap text-[12.5px] font-medium text-ink-secondary";
const statusDivider = "border-l border-input pl-2.5";
const iconButton =
  "inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-0 bg-card text-ink-secondary transition-colors hover:text-foreground";

export function TopBar({
  connectionState,
  cloudRemoteOnline = false,
  dishSelector,
  localDishId,
  status,
  theme,
  onCycleTheme,
  deviceAlerts,
  notificationsOn,
  notificationsBlockedReason,
  onToggleNotifications,
  onOpenMultiDish,
}: TopBarProps) {
  const { t } = useTranslation();
  const ThemeIcon = THEME_ICON[theme];
  const lanOnline = connectionState === "online";
  const showingRemote =
    (connectionState === "unreachable" && cloudRemoteOnline) ||
    Boolean(dishSelector?.remoteOverride);
  const showSelector =
    Boolean(dishSelector) &&
    (dishSelector!.lines.length > 1 || showingRemote || (lanOnline && dishSelector!.lines.length > 0));

  return (
    <header className='sticky top-0 z-20 flex items-center justify-between gap-2 sm:gap-4 bg-gradient-to-b from-[color-mix(in_srgb,var(--page)_72%,transparent)] via-[color-mix(in_srgb,var(--page)_42%,transparent)] to-transparent max-[640px]:bg-none max-[640px]:bg-[color-mix(in_srgb,var(--page)_88%,transparent)] max-[640px]:backdrop-blur-md px-3.5 sm:px-6 pt-3.5 pb-3.5 sm:pb-4'>
      <div className='flex min-w-0 items-center gap-2 sm:gap-[11px]'>
        <AppLogo size={26} className='flex-none' />
        <span className='text-[15px] sm:text-[17px] font-bold tracking-[0.14em] sm:tracking-[0.16em]'>DishyDroid</span>
      </div>
      <div className='flex flex-none flex-wrap items-center justify-end gap-2 sm:gap-3'>
        <div className='flex items-center gap-2.5'>
          {showSelector && dishSelector ? (
            <DishSelector
              lines={dishSelector.lines}
              activeCloudLine={dishSelector.activeCloudLine}
              lanOnline={lanOnline}
              localDishId={localDishId}
              remoteOverride={dishSelector.remoteOverride}
              switching={dishSelector.switching}
              onSelectLocal={dishSelector.selectLocal}
              onSelectLine={(line) => void dishSelector.selectLine(line)}
              onOpenMultiDish={onOpenMultiDish}
            />
          ) : showingRemote ? (
            <span className='inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-sky-400/25 bg-sky-500/12 px-2.5 py-1 text-[11.5px] font-semibold text-sky-300'>
              <span className={`${statusDot} bg-sky-400 animate-[status-pulse_2.2s_steps(6)_infinite]`} />
              {t("remote.badge")}
            </span>
          ) : (
            <span className={statusItem}>
              <span className={`${statusDot} ${CONNECTION_DOT[connectionState]} `} />
              {t(CONNECTION_LABEL[connectionState])}
            </span>
          )}
          {status?.deviceInfo?.countryCode && (
            <span className={`${statusItem} ${statusDivider} max-[640px]:hidden`}>
              {status.deviceInfo.countryCode}
            </span>
          )}
          {status?.deviceState?.uptimeS && (
            <span className={`${statusItem} ${statusDivider} max-[640px]:hidden`}>
              {t("status.uptime", {
                duration: formatUptime(Number(status.deviceState.uptimeS), t),
              })}
            </span>
          )}
        </div>

        <AlertsMenu
          alerts={deviceAlerts}
          notificationsOn={notificationsOn}
          notificationsBlockedReason={notificationsBlockedReason}
          onToggleNotifications={onToggleNotifications}
        />
        <button
          className={iconButton}
          onClick={onCycleTheme}
          aria-label={t("status.switchTheme", { theme, next: nextTheme(theme) })}
          title={t("status.colorTheme", { theme })}
        >
          <ThemeIcon />
        </button>
      </div>
    </header>
  );
}
