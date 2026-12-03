import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { RetailPlan, RetailScenario } from "@/engine/retail/types";
import { money, num } from "./format";

export function StoreCharts({ scenario, plan }: { scenario: RetailScenario; plan: RetailPlan }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const cur = scenario.currency;
  const byId = new Map(scenario.skus.map((s) => [s.id, s]));

  const liquidityData = [
    { name: "المصروف للشراء", value: Math.max(0, plan.spend), fill: "var(--color-primary)" },
    { name: "الكاش المتبقي", value: Math.max(0, plan.cashLeft), fill: "var(--color-success)" },
    { name: "بضاعة راكدة", value: Math.max(0, plan.deadStockValue), fill: "var(--color-warning)" },
    { name: "مبيعات مهددة", value: Math.max(0, plan.revenueAtRisk), fill: "var(--color-critical)" },
  ];

  const skuData = plan.skus
    .map((p) => {
      const s = byId.get(p.id);
      if (!s) return null;
      const shortName = s.name.length > 16 ? `${s.name.slice(0, 15)}…` : s.name;
      return {
        name: shortName,
        fullName: s.name,
        stock: s.stock,
        orderQty: p.orderQty,
        score: p.orderQty + s.stock,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.orderQty - a.orderQty || b.score - a.score)
    .slice(0, 7);

  if (!mounted) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" />
        <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" />
      </div>
    );
  }

  return (
    <section aria-label="الرسوم البيانية والتحليل البصري" className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">توزيع السيولة والمخاطر</h3>
            <p className="text-xs text-muted-foreground">مقارنة الكاش المُصرف والاحتياطي مع المخزون الراكد والمبيعات المهددة</p>
          </div>
        </div>
        <div className="h-52 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={liquidityData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} />
              <YAxis
                tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
              />
              <Tooltip
                cursor={{ fill: "var(--color-muted)", opacity: 0.4 }}
                contentStyle={{
                  backgroundColor: "var(--color-popover)",
                  borderColor: "var(--color-border)",
                  borderRadius: "0.75rem",
                  fontSize: "12px",
                  direction: "rtl",
                }}
                formatter={(value: number) => [money(value, cur), "القيمة"]}
              />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={44}>
                {liquidityData.map((entry) => (
                  <Cell key={entry.name} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">المخزون الحالي مقابل خطة الشراء</h3>
            <p className="text-xs text-muted-foreground">أهم الأصناف من حيث كمية الطلب المقترحة والمخزون المتاح</p>
          </div>
        </div>
        <div className="h-52 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={skuData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" />
              <XAxis dataKey="name" tick={{ fontSize: 10, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }} axisLine={false} tickLine={false} />
              <Tooltip
                cursor={{ fill: "var(--color-muted)", opacity: 0.4 }}
                contentStyle={{
                  backgroundColor: "var(--color-popover)",
                  borderColor: "var(--color-border)",
                  borderRadius: "0.75rem",
                  fontSize: "12px",
                  direction: "rtl",
                }}
                formatter={(value: number, name: string) => [
                  `${num(value)} قطعة`,
                  name === "orderQty" ? "الكمية المطلوبة" : "المخزون الحالي",
                ]}
              />
              <Bar dataKey="stock" name="stock" fill="var(--color-chart-2)" radius={[4, 4, 0, 0]} maxBarSize={24} />
              <Bar dataKey="orderQty" name="orderQty" fill="var(--color-primary)" radius={[4, 4, 0, 0]} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}
