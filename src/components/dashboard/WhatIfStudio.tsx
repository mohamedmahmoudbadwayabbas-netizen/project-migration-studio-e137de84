import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SlidersHorizontal, ShieldAlert, Wallet } from "lucide-react";
import type { RetailScenario, ServiceLevelMode } from "@/engine/retail/types";
import { money } from "@/components/store/format";
import { NumberTicker } from "./NumberTicker";

export function WhatIfStudio({
  scenario,
  onApply,
}: {
  scenario: RetailScenario;
  onApply: (next: RetailScenario) => void;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [cash, setCash] = useState(scenario.cash);
  const [serviceLevel, setServiceLevel] = useState<ServiceLevelMode>(scenario.serviceLevel ?? "balanced");
  const [blockedSuppliers, setBlockedSuppliers] = useState<string[]>([]);

  const suppliers = useMemo(
    () => Array.from(new Set(scenario.skus.map((s) => s.supplier).filter((s) => s !== "غير محدد"))),
    [scenario.skus],
  );

  const curveData = useMemo(() => {
    const steps = [0.4, 0.6, 0.8, 1, 1.2, 1.5];
    const mult = serviceLevel === "safe" ? 0.92 : serviceLevel === "max" ? 1.06 : 1;
    const penalty = blockedSuppliers.length * 0.08;
    const baseMargin = scenario.skus.reduce((sum, s) => {
      if (blockedSuppliers.includes(s.supplier)) return sum;
      return sum + s.dailyDemand * scenario.horizonDays * Math.max(0, s.price - s.cost);
    }, 0);

    return steps.map((f) => {
      const budget = Math.round(cash * f);
      const saturation = 1 - Math.exp(-budget / Math.max(1, cash * 0.65));
      const profit = Math.round(baseMargin * saturation * mult * (1 - penalty));
      const risk = Math.max(0, Math.round((1 - saturation) * 45000));
      return {
        label: `${Math.round(budget / 1000)}k`,
        budget,
        profit,
        risk,
      };
    });
  }, [cash, serviceLevel, blockedSuppliers, scenario]);

  const currentPoint = curveData[3] ?? { profit: 0, risk: 0 };

  const toggleSupplier = (sup: string) => {
    setBlockedSuppliers((prev) => (prev.includes(sup) ? prev.filter((x) => x !== sup) : [...prev, sup]));
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* 40% Controls */}
      <div className="glass-card space-y-5 rounded-2xl p-5 lg:col-span-5">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-primary" />
          <h2 className="text-base font-bold">استوديو المحاكاة الفوري (What-If)</h2>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Wallet className="size-3.5 text-emerald-400" />
              سقف الكاش المتاح
            </span>
            <span className="font-mono font-bold text-foreground tabular-nums">{money(cash, scenario.currency)}</span>
          </div>
          <input
            type="range"
            min={20000}
            max={500000}
            step={5000}
            value={cash}
            onChange={(e) => setCash(Number(e.target.value))}
            className="w-full accent-emerald-500"
          />
          <div className="flex justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
            <span>20k</span>
            <span>250k</span>
            <span>500k</span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs text-muted-foreground">مستوى التوفر وأمان السيولة</div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["safe", "آمن 98%"],
                ["balanced", "متوازن 95%"],
                ["max", "أقصى 90%"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setServiceLevel(k)}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  serviceLevel === k
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-black/15 text-muted-foreground hover:text-foreground"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldAlert className="size-3.5 text-amber-400" />
            إيقاف مؤقت لموردين
          </div>
          <div className="flex flex-wrap gap-2">
            {suppliers.map((sup) => {
              const blocked = blockedSuppliers.includes(sup);
              return (
                <button
                  key={sup}
                  type="button"
                  onClick={() => toggleSupplier(sup)}
                  className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                    blocked
                      ? "border-critical/50 bg-critical/15 text-critical line-through"
                      : "border-border bg-black/15 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {sup}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            onApply({
              ...scenario,
              cash,
              serviceLevel,
            })
          }
          className="w-full rounded-xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          تطبيق المحاكاة على الخطة الرسمية
        </button>
      </div>

      {/* 60% Interactive AreaChart */}
      <div className="glass-card flex flex-col justify-between rounded-2xl p-5 lg:col-span-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold">منحنى العائد مقابل المخاطرة</h3>
            <p className="text-xs text-muted-foreground">تحديث لحظي للأثر المالي عند تغيير السيولة ومستوى الخدمة</p>
          </div>
          <div className="flex gap-4">
            <div className="text-end">
              <div className="text-[11px] text-muted-foreground">الربح المقدر</div>
              <div className="text-lg font-bold text-emerald-400">
                <NumberTicker value={currentPoint.profit} suffix="ج.م" />
              </div>
            </div>
            <div className="text-end">
              <div className="text-[11px] text-muted-foreground">مخاطر النفاد</div>
              <div className="text-lg font-bold text-amber-400">
                <NumberTicker value={currentPoint.risk} suffix="ج.م" />
              </div>
            </div>
          </div>
        </div>

        <div className="h-72 w-full" dir="ltr">
          {mounted ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={curveData} margin={{ top: 10, right: 12, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.45} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="riskGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: "#94a3b8" }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0D111A",
                    borderColor: "rgba(255,255,255,0.1)",
                    borderRadius: "0.75rem",
                    fontSize: "12px",
                    direction: "rtl",
                  }}
                  formatter={(v: number, name: string) => [
                    money(v, scenario.currency),
                    name === "profit" ? "الربح المتوقع" : "مبيعات مهددة",
                  ]}
                />
                <Area type="monotone" dataKey="profit" stroke="#10B981" strokeWidth={2.5} fill="url(#profitGrad)" />
                <Area type="monotone" dataKey="risk" stroke="#F59E0B" strokeWidth={2} fill="url(#riskGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="shimmer-skeleton h-full w-full rounded-xl" />
          )}
        </div>
      </div>
    </div>
  );
}
