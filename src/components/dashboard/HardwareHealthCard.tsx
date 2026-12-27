// Hardware, Cable & PoE health monitor. Translates raw Starlink dish alert
// flags into clear, actionable advice in the user's active language.

import { useTranslation } from "react-i18next";
import { AlertTriangleIcon, FlameIcon, CableIcon, RefreshCwIcon } from "lucide-react";
import type { DishStatusJson } from "@core/dishClient";
import type { TranslationKey } from "@core/i18n/resources";

interface HealthIssue {
  id: string;
  severity: "critical" | "warning" | "info";
  titleKey: TranslationKey;
  descKey: TranslationKey;
  Icon: typeof AlertTriangleIcon;
}

export function detectHardwareIssues(status: DishStatusJson | null): HealthIssue[] {
  if (!status) return [];
  const alerts = (status.alerts ?? {}) as Record<string, boolean | undefined>;
  const issues: HealthIssue[] = [];

  if (alerts.slowEthernetSpeeds) {
    issues.push({
      id: "slowEth",
      severity: "critical",
      titleKey: "toolkit.healthSlowEthTitle",
      descKey: "toolkit.healthSlowEthDesc",
      Icon: CableIcon,
    });
  }
  if (alerts.thermalThrottle || alerts.thermalShutdown) {
    issues.push({
      id: "thermal",
      severity: "critical",
      titleKey: "toolkit.healthThermalTitle",
      descKey: "toolkit.healthThermalDesc",
      Icon: FlameIcon,
    });
  }
  if (alerts.motorsStuck) {
    issues.push({
      id: "motors",
      severity: "critical",
      titleKey: "toolkit.healthMotorTitle",
      descKey: "toolkit.healthMotorDesc",
      Icon: AlertTriangleIcon,
    });
  }
  if (alerts.powerSupplyThermalThrottle) {
    issues.push({
      id: "psu",
      severity: "warning",
      titleKey: "toolkit.healthPsuTitle",
      descKey: "toolkit.healthPsuDesc",
      Icon: FlameIcon,
    });
  }
  if (alerts.mastNotNearVertical) {
    issues.push({
      id: "mast",
      severity: "warning",
      titleKey: "toolkit.healthMastTitle",
      descKey: "toolkit.healthMastDesc",
      Icon: AlertTriangleIcon,
    });
  }
  if (alerts.isHeating) {
    issues.push({
      id: "heating",
      severity: "info",
      titleKey: "toolkit.healthHeatingTitle",
      descKey: "toolkit.healthHeatingDesc",
      Icon: FlameIcon,
    });
  }
  if (status.softwareUpdateState === "REBOOT_REQUIRED" || alerts.installPending) {
    issues.push({
      id: "update",
      severity: "info",
      titleKey: "toolkit.healthUpdateTitle",
      descKey: "toolkit.healthUpdateDesc",
      Icon: RefreshCwIcon,
    });
  }
  return issues;
}

export function HardwareHealthCard({ status }: { status: DishStatusJson | null }) {
  const { t } = useTranslation();
  const issues = detectHardwareIssues(status);
  if (issues.length === 0) return null;

  return (
    <section className='rounded-2xl border border-amber-500/25 bg-card p-3.5 sm:p-4'>
      <div className='mb-2.5 flex items-center gap-2'>
        <AlertTriangleIcon className='size-4 text-amber-400' />
        <h2 className='text-[12.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground'>
          {t("toolkit.healthTitle")}
        </h2>
      </div>
      <div className='flex flex-col gap-2'>
        {issues.map(({ id, severity, titleKey, descKey, Icon }) => {
          const tone =
            severity === "critical"
              ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
              : severity === "warning"
                ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                : "border-sky-500/25 bg-sky-500/10 text-sky-300";
          return (
            <div key={id} className={`flex items-start gap-2.5 rounded-xl border p-3 ${tone}`}>
              <Icon className='mt-0.5 size-4 flex-none' />
              <div className='min-w-0'>
                <div className='text-[13px] font-semibold leading-tight text-foreground'>
                  {t(titleKey)}
                </div>
                <div className='mt-0.5 text-[12px] text-muted-foreground leading-snug'>
                  {t(descKey)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
