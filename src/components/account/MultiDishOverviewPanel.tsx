// Single-screen overview of every Starlink dish on the user's account,
// with 1-tap Open (switch active antenna) and 1-tap Remote Reboot.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SatelliteDishIcon, RotateCwIcon, ArrowRightIcon, CheckIcon } from "lucide-react";
import { DetailsModal } from "../ui/details-modal";
import { Badge } from "../ui/badge";
import { dishShortLabel, type DishSelectorState } from "../../hooks/useDishSelector";
import { runCloudDishAction, selectCloudServiceLine, type CloudServiceLineSummary } from "../../lib/starlinkCloud";

interface MultiDishOverviewPanelProps {
  dishSelector: DishSelectorState;
  localDishId?: string;
  lanOnline: boolean;
  onClose: () => void;
}

export function MultiDishOverviewPanel({
  dishSelector,
  localDishId,
  lanOnline,
  onClose,
}: MultiDishOverviewPanelProps) {
  const { t } = useTranslation();
  const [rebootingKey, setRebootingKey] = useState<string | null>(null);
  const [rebootedKey, setRebootedKey] = useState<string | null>(null);

  const keyOf = (line: CloudServiceLineSummary) => `${line.serviceLineNumber}::${line.dishId ?? ""}`;

  const handleReboot = async (line: CloudServiceLineSummary) => {
    const key = keyOf(line);
    setRebootingKey(key);
    try {
      await selectCloudServiceLine({
        serviceLineNumber: line.serviceLineNumber,
        dishId: line.dishId ?? null,
        routerId: line.routerId ?? null,
      });
      await runCloudDishAction("reboot");
      setRebootedKey(key);
      window.setTimeout(() => setRebootedKey(null), 4000);
    } finally {
      setRebootingKey(null);
    }
  };

  return (
    <DetailsModal title={t("toolkit.multiDishTitle")} size='wide' onClose={onClose}>
      <div className='flex flex-col gap-3 pb-2'>
        <p className='text-[13px] text-muted-foreground'>{t("toolkit.multiDishSubtitle")}</p>

        {dishSelector.lines.length === 0 ? (
          <div className='rounded-xl border border-border bg-secondary/35 p-4 text-[13px] text-muted-foreground'>
            {t("toolkit.multiDishEmpty")}
          </div>
        ) : (
          <div className='flex flex-col gap-2.5'>
            {dishSelector.lines.map((line) => {
              const key = keyOf(line);
              const isLocal = Boolean(lanOnline && localDishId && line.dishId === localDishId);
              const isActive =
                (isLocal && !dishSelector.remoteOverride) ||
                (dishSelector.activeCloudLine?.serviceLineNumber === line.serviceLineNumber &&
                  dishSelector.activeCloudLine?.dishId === line.dishId);
              const isOnline = Boolean(line.online || isLocal);

              return (
                <div
                  key={key}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                    isActive
                      ? "border-sky-500/35 bg-sky-500/[0.07]"
                      : "border-border/80 bg-secondary/35"
                  }`}
                >
                  <div className='flex items-start gap-3 min-w-0 flex-1'>
                    <div className='relative flex size-10 flex-none items-center justify-center rounded-xl border border-border bg-background/70 text-sky-400'>
                      <SatelliteDishIcon className='size-5' />
                      <span
                        className={`absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-card ${
                          isOnline ? "bg-emerald-400" : "bg-muted-foreground/50"
                        }`}
                      />
                    </div>
                    <div className='min-w-0'>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <span className='text-[14px] font-semibold text-foreground truncate'>
                          {dishShortLabel(line)}
                        </span>
                        <Badge variant='status' tone={isOnline ? "good" : "neutral"}>
                          {isOnline ? t("status.online") : "Offline"}
                        </Badge>
                        {isLocal && <Badge tone='neutral'>{t("remote.wifiTag")}</Badge>}
                      </div>
                      <div className='mt-0.5 text-[12px] text-muted-foreground truncate'>
                        {line.address ?? line.serviceLineNumber}
                      </div>
                    </div>
                  </div>

                  <div className='flex items-center gap-2'>
                    <button
                      type='button'
                      disabled={rebootingKey === key || !line.dishId}
                      onClick={() => void handleReboot(line)}
                      className='inline-flex items-center gap-1.5 rounded-xl border border-border bg-background/70 px-3 py-1.5 text-[12px] font-semibold text-foreground transition-colors hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50 cursor-pointer'
                    >
                      {rebootedKey === key ? (
                        <>
                          <CheckIcon className='size-3.5 text-emerald-400' />
                          {t("toolkit.multiDishRebootSent")}
                        </>
                      ) : (
                        <>
                          <RotateCwIcon
                            className={`size-3.5 ${rebootingKey === key ? "animate-spin" : ""}`}
                          />
                          {t("toolkit.multiDishReboot")}
                        </>
                      )}
                    </button>

                    <button
                      type='button'
                      onClick={() => {
                        void dishSelector.selectLine(line);
                        onClose();
                      }}
                      className='inline-flex items-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/15 px-3 py-1.5 text-[12px] font-semibold text-sky-300 transition-colors hover:bg-sky-500/25 cursor-pointer'
                    >
                      {t("toolkit.multiDishOpen")}
                      <ArrowRightIcon className='size-3.5' />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DetailsModal>
  );
}
