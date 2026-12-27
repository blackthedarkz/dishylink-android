// Electricity cost estimator (daily & monthly) + snow melt heater power alert.
// Automatically picks sensible default currency and kWh rate by UI language,
// and persists the user's custom rate in localStorage.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ZapIcon, FlameIcon } from "lucide-react";

const TARIFF_KEY = "dishydroid-energy-tariff";
const CURRENCY_KEY = "dishydroid-energy-currency";

const CURRENCIES = ["R$", "$", "€", "£"] as const;

function defaultForLocale(lang: string): { currency: string; tariff: number } {
  const lower = lang.toLowerCase();
  if (lower.startsWith("pt")) return { currency: "R$", tariff: 0.85 };
  if (lower.startsWith("de") || lower.startsWith("fr") || lower.startsWith("es")) {
    return { currency: "€", tariff: 0.28 };
  }
  return { currency: "$", tariff: 0.16 };
}

function readStoredTariff(lang: string): { currency: string; tariff: number } {
  const fallback = defaultForLocale(lang);
  try {
    const cur = localStorage.getItem(CURRENCY_KEY) || fallback.currency;
    const raw = localStorage.getItem(TARIFF_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return {
      currency: cur,
      tariff: Number.isFinite(parsed) && parsed > 0 ? parsed : fallback.tariff,
    };
  } catch {
    return fallback;
  }
}

export function EnergyCostCard({
  livePowerW,
  averagePowerW,
}: {
  livePowerW: number;
  averagePowerW: number;
}) {
  const { t, i18n } = useTranslation();
  const initial = readStoredTariff(i18n.language);
  const [currency, setCurrency] = useState(initial.currency);
  const [tariffStr, setTariffStr] = useState(String(initial.tariff));

  const watts = averagePowerW > 0 ? averagePowerW : livePowerW;
  const tariff = Math.max(0, Number(tariffStr.replace(",", ".")) || 0);
  const kwhPerDay = (watts / 1000) * 24;
  const dailyCost = kwhPerDay * tariff;
  const monthlyCost = dailyCost * 30;
  const heaterActive = livePowerW >= 95;

  const updateCurrency = (next: string) => {
    setCurrency(next);
    try {
      localStorage.setItem(CURRENCY_KEY, next);
    } catch {}
  };

  const updateTariff = (next: string) => {
    setTariffStr(next);
    const n = Number(next.replace(",", "."));
    if (Number.isFinite(n) && n > 0) {
      try {
        localStorage.setItem(TARIFF_KEY, String(n));
      } catch {}
    }
  };

  return (
    <section className='rounded-2xl border border-border/80 bg-card p-3.5 sm:p-4'>
      <div className='mb-3 flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <ZapIcon className='size-4 text-amber-400' />
          <h2 className='text-[12.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground'>
            {t("toolkit.energyCostTitle")}
          </h2>
        </div>

        <div className='flex items-center gap-1.5'>
          <select
            aria-label='Currency'
            value={currency}
            onChange={(e) => updateCurrency(e.target.value)}
            className='rounded-lg border border-border bg-secondary/70 px-1.5 py-1 text-[11.5px] font-semibold text-foreground outline-none'
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type='number'
            step='0.01'
            min='0'
            aria-label={t("toolkit.energyCostTariff")}
            value={tariffStr}
            onChange={(e) => updateTariff(e.target.value)}
            className='w-16 rounded-lg border border-border bg-secondary/70 px-2 py-1 font-mono text-[11.5px] text-foreground outline-none tabular-nums'
          />
          <span className='text-[11px] text-muted-foreground'>/kWh</span>
        </div>
      </div>

      <div className='grid grid-cols-2 gap-2.5'>
        <div className='rounded-xl border border-border/60 bg-secondary/35 p-3'>
          <div className='text-[11px] text-muted-foreground'>{t("toolkit.energyCostDaily")}</div>
          <div className='mt-0.5 font-mono text-[18px] font-bold tabular-nums text-foreground'>
            {currency} {dailyCost.toFixed(2)}
          </div>
          <div className='text-[11px] text-muted-foreground tabular-nums'>
            {kwhPerDay.toFixed(2)} kWh/d
          </div>
        </div>
        <div className='rounded-xl border border-border/60 bg-secondary/35 p-3'>
          <div className='text-[11px] text-muted-foreground'>{t("toolkit.energyCostMonthly")}</div>
          <div className='mt-0.5 font-mono text-[18px] font-bold tabular-nums text-foreground'>
            {currency} {monthlyCost.toFixed(2)}
          </div>
          <div className='text-[11px] text-muted-foreground tabular-nums'>
            {(kwhPerDay * 30).toFixed(1)} kWh/m
          </div>
        </div>
      </div>

      {heaterActive && (
        <div className='mt-2.5 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] font-medium text-amber-300'>
          <FlameIcon className='size-4 flex-none' />
          <span>{t("toolkit.energyHeaterAlert", { watts: livePowerW.toFixed(0) })}</span>
        </div>
      )}
    </section>
  );
}
