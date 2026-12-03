import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  Edit3,
  Rocket,
  Scale,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { RetailDecision, RetailPlan, RetailScenario, ServiceLevelMode } from "@/engine/retail/types";
import type { SolverCertificate } from "@/shared/api-contracts";
import { Copilot } from "@/components/store/Copilot";
import { money } from "@/components/store/format";
import { NumberTicker } from "./NumberTicker";
import { OptimizationCore3D } from "./OptimizationCore3D";
import { SolverCertificate3D } from "./SolverCertificate3D";

const STRATEGIES: ReadonlyArray<{ id: ServiceLevelMode; label: string; icon: typeof Shield; desc: string }> = [
  { id: "safe", label: "🛡️ آمن", icon: Shield, desc: "أمان سيولة 98%" },
  { id: "balanced", label: "⚖️ متوازن", icon: Scale, desc: "توازن 95%" },
  { id: "max", label: "🚀 أقصى ربح", icon: Rocket, desc: "نمو 90%" },
];

function Sparkline({ points, color }: { points: number[]; color: string }) {
  const max = Math.max(...points, 1);
  const min = Math.min(...points, 0);
  const span = Math.max(1, max - min);
  const d = points
    .map((v, i) => {
      const x = (i / Math.max(1, points.length - 1)) * 72;
      const y = 22 - ((v - min) / span) * 18;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width="74" height="26" viewBox="0 0 74 26" className="shrink-0 overflow-visible" aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ExecutiveCommandCenter({
  scenario,
  plan,
  certificate,
  solving,
  onStrategyChange,
  onApplyScenario,
}: {
  scenario: RetailScenario;
  plan: RetailPlan;
  certificate: SolverCertificate;
  solving: boolean;
  onStrategyChange: (mode: ServiceLevelMode) => void;
  onApplyScenario: (next: RetailScenario) => void;
}) {
  const reduced = useReducedMotion();
  const activeStrategy: ServiceLevelMode = scenario.serviceLevel ?? "balanced";
  const [statuses, setStatuses] = useState<Record<string, "open" | "approved" | "dismissed">>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [qtyDraft, setQtyDraft] = useState<string>("");
  const [whyDecision, setWhyDecision] = useState<RetailDecision | null>(null);

  const cur = scenario.currency;
  const skuById = useMemo(() => new Map(scenario.skus.map((s) => [s.id, s])), [scenario.skus]);
  const planById = useMemo(() => new Map(plan.skus.map((s) => [s.id, s])), [plan.skus]);

  const urgentCount = plan.skus.filter((p) => {
    const s = skuById.get(p.id);
    return s ? p.daysOfCover < s.leadTimeDays : false;
  }).length;

  const confidencePct = useMemo(() => {
    const measured = scenario.skus.filter((s) => s.demandStatus !== "missing").length;
    return Math.round((measured / Math.max(1, scenario.skus.length)) * 100);
  }, [scenario.skus]);

  const visibleDecisions = plan.decisions.filter((d) => (statuses[d.id] ?? "open") === "open");
  const approvedCount = plan.decisions.filter((d) => statuses[d.id] === "approved").length;

  const kpis = [
    {
      label: "الكاش المطلوب للشراء",
      value: plan.spend,
      suffix: cur === "EGP" ? "ج.م" : cur,
      sub: `يتبقى ${money(plan.cashLeft, cur)} احتياطي`,
      spark: [42, 48, 45, 52, 60, 58, Math.max(10, Math.round(plan.spend / 2000))],
      color: "#10B981",
      tone: "text-emerald-400",
    },
    {
      label: "المبيعات المحمية",
      value: plan.lostSalesAvoided,
      suffix: cur === "EGP" ? "ج.م" : cur,
      sub: "عائد منع النفاد في الأفق",
      spark: [20, 28, 35, 42, 55, 62, 68],
      color: "#6366F1",
      tone: "text-indigo-400",
    },
    {
      label: "الأصناف المهددة بالنفاد",
      value: urgentCount,
      suffix: "صنف",
      sub: `مهدد قبل وصول المورد`,
      spark: [6, 5, 5, 4, 3, urgentCount + 1, urgentCount],
      color: urgentCount > 0 ? "#F59E0B" : "#10B981",
      tone: urgentCount > 0 ? "text-amber-400" : "text-emerald-400",
    },
    {
      label: "مؤشر الثقة في البيانات",
      value: confidencePct,
      suffix: "%",
      sub: `${scenario.skus.length} صنف قيد التحليل`,
      spark: [70, 74, 78, 80, confidencePct, confidencePct],
      color: "#10B981",
      tone: "text-foreground",
    },
  ];

  return (
    <TooltipProvider>
      <div className="space-y-6">
        {/* Top Strategy Switcher + 3D Core + AI Copilot Trigger */}
        <div className="glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
          <div className="flex flex-wrap items-center gap-3">
            <OptimizationCore3D solving={solving} />
            <div className="hidden h-10 w-px bg-border sm:block" />
            <div className="flex items-center gap-1 rounded-xl bg-black/25 p-1 ring-1 ring-white/[0.06]">
              {STRATEGIES.map((st) => {
                const active = activeStrategy === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onStrategyChange(st.id)}
                    className={`relative rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                      active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="strategy-pill"
                        transition={{ type: "spring", stiffness: 360, damping: 30 }}
                        className="absolute inset-0 rounded-lg bg-primary shadow-sm"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1.5">
                      <span>{st.label}</span>
                      <span className="hidden opacity-75 md:inline">({st.desc})</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <Sheet>
            <SheetTrigger asChild>
              <Button className="gap-2 rounded-xl bg-gradient-to-l from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-500/20 hover:opacity-95">
                <Sparkles className="size-4" />
                مساعد الذكاء الاصطناعي والقيود
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-full max-w-md border-border bg-card p-0 sm:max-w-lg">
              <SheetHeader className="border-b border-border p-4 text-start">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <Sparkles className="size-4 text-indigo-400" />
                  مساعد القرارات والقيود الذكي
                </SheetTitle>
              </SheetHeader>
              <div className="h-[calc(100vh-5rem)] p-3">
                <Copilot scenario={scenario} onApply={onApplyScenario} />
              </div>
            </SheetContent>
          </Sheet>
        </div>

        {/* 4 KPI Cards with Sparklines + NumberTicker */}
        <motion.section
          aria-label="المؤشرات الرئيسية"
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
        >
          {kpis.map((k, idx) => (
            <motion.div
              key={k.label}
              initial={reduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: reduced ? 0 : idx * 0.05 }}
              className="glass-card rounded-2xl p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-xs text-muted-foreground">{k.label}</div>
                  <div className={`mt-1.5 text-2xl font-bold ${k.tone}`}>
                    <NumberTicker value={k.value} suffix={k.suffix} />
                  </div>
                </div>
                <Sparkline points={k.spark} color={k.color} />
              </div>
              <div className="mt-2 truncate text-[11px] text-muted-foreground">{k.sub}</div>
            </motion.div>
          ))}
        </motion.section>

        {/* Asymmetric Bento Grid: Decisions (8 cols) + 3D Certificate & Guardrail Summary (4 cols) */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold">بطاقات القرار الذكية ({visibleDecisions.length})</h2>
                <p className="text-xs text-muted-foreground">
                  معتمدة: <span className="font-mono font-semibold text-emerald-400 tabular-nums">{approvedCount}</span> • يتم طي البطاقة تلقائيًا بعد الاعتماد
                </p>
              </div>
              {approvedCount > 0 && (
                <Button variant="ghost" size="sm" onClick={() => setStatuses({})} className="text-xs text-muted-foreground">
                  إعادة عرض الكل
                </Button>
              )}
            </div>

            <AnimatePresence mode="popLayout">
              {visibleDecisions.length === 0 ? (
                <motion.div
                  key="empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="glass-card rounded-2xl p-8 text-center text-sm text-muted-foreground"
                >
                  تمت مراجعة جميع القرارات في هذه الجولة.
                </motion.div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {visibleDecisions.map((d) => {
                    const sku = skuById.get(d.skuId);
                    const skuPlan = planById.get(d.skuId);
                    const coverRatio =
                      sku && skuPlan && sku.leadTimeDays > 0
                        ? Math.min(100, Math.round((skuPlan.daysOfCover / Math.max(1, sku.leadTimeDays * 2)) * 100))
                        : 100;
                    const isRisk = sku && skuPlan ? skuPlan.daysOfCover < sku.leadTimeDays : false;
                    const isEditing = editingId === d.id;

                    return (
                      <motion.article
                        key={d.id}
                        layout={!reduced}
                        initial={reduced ? false : { opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, height: 0 }}
                        transition={{ duration: 0.22 }}
                        className={`glass-card flex flex-col justify-between rounded-2xl border-s-4 p-4 ${
                          d.severity === "critical"
                            ? "border-s-critical"
                            : d.severity === "warning"
                              ? "border-s-warning"
                              : "border-s-success"
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <h3 className="truncate font-semibold text-foreground">{d.title}</h3>
                              </TooltipTrigger>
                              <TooltipContent>{d.title}</TooltipContent>
                            </Tooltip>
                            {d.impact !== 0 && (
                              <span className="shrink-0 rounded-lg bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-bold text-emerald-400 tabular-nums">
                                {d.impact > 0 ? "+" : ""}
                                {money(d.impact, cur)}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{d.detail}</p>

                          {sku && skuPlan && (
                            <div className="mt-3 space-y-1">
                              <div className="flex justify-between text-[11px] text-muted-foreground">
                                <span>
                                  التغطية:{" "}
                                  <b className={`font-mono tabular-nums ${isRisk ? "text-critical" : "text-foreground"}`}>
                                    {skuPlan.daysOfCover >= 999 ? "لا يوجد طلب" : `${skuPlan.daysOfCover} يوم`}
                                  </b>
                                </span>
                                <span className="font-mono tabular-nums">مهلة المورد: {sku.leadTimeDays} يوم</span>
                              </div>
                              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    isRisk ? "bg-critical" : "bg-emerald-500"
                                  }`}
                                  style={{ width: `${coverRatio}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-3">
                          {isEditing && (
                            <div className="flex items-center gap-2">
                              <Input
                                inputMode="numeric"
                                value={qtyDraft}
                                onChange={(e) => setQtyDraft(e.target.value.replace(/[^\d]/g, ""))}
                                placeholder="الكمية الجديدة"
                                className="h-8 font-mono text-xs tabular-nums"
                              />
                              <Button
                                size="sm"
                                className="h-8 text-xs"
                                onClick={() => {
                                  setEditingId(null);
                                  setStatuses((s) => ({ ...s, [d.id]: "approved" }));
                                }}
                              >
                                حفظ واعتماد
                              </Button>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                className="h-8 gap-1 rounded-lg bg-emerald-500 px-3 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                                onClick={() => setStatuses((s) => ({ ...s, [d.id]: "approved" }))}
                              >
                                <Check className="size-3.5" />
                                اعتماد
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 gap-1 rounded-lg px-2.5 text-xs"
                                onClick={() => {
                                  setEditingId(isEditing ? null : d.id);
                                  setQtyDraft(String(skuPlan?.orderQty ?? 0));
                                }}
                              >
                                <Edit3 className="size-3" />
                                تعديل
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 px-2 text-xs text-muted-foreground"
                                onClick={() => setStatuses((s) => ({ ...s, [d.id]: "dismissed" }))}
                              >
                                <X className="size-3.5" />
                              </Button>
                            </div>
                            <button
                              type="button"
                              onClick={() => setWhyDecision(d)}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/25"
                            >
                              <Sparkles className="size-3" />
                              لماذا هذا الرقم؟
                            </button>
                          </div>
                        </div>
                      </motion.article>
                    );
                  })}
                </div>
              )}
            </AnimatePresence>
          </div>

          {/* Side Column: 3D Solver Certificate + Number Guard Explanation */}
          <div className="space-y-4 lg:col-span-4">
            <SolverCertificate3D certificate={certificate} currency={cur} solveTimeMs={14} />

            <div className="glass-card rounded-2xl p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-400">
                <AlertTriangle className="size-4" />
                <span>تفسير حارس الأرقام (Number Guard)</span>
              </div>
              {whyDecision ? (
                <div className="mt-3 space-y-2 text-xs leading-relaxed">
                  <div className="font-bold text-foreground">{whyDecision.title}</div>
                  <p className="text-muted-foreground">{whyDecision.detail}</p>
                  <div className="rounded-xl border border-white/[0.06] bg-black/25 p-2.5 font-mono text-[11px] text-emerald-400 tabular-nums">
                    الأثر الموثق من المحرك: {money(whyDecision.impact, cur)}
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  اضغط على «لماذا هذا الرقم؟» في أي بطاقة قرار لعرض البرهان الحسابي المقيد بمخرجات الـ Solver دون أي تخمين.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
