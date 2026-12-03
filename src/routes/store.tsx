import { useEffect, useState, useTransition } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  Code2,
  Database,
  FlaskConical,
  LayoutDashboard,
  Moon,
  SlidersHorizontal,
  Sparkles,
  Store,
  Sun,
} from "lucide-react";
import {
  DEMO_PREVIEW_BACKTEST,
  DEMO_PREVIEW_CERTIFICATE,
  DEMO_PREVIEW_FACTS,
  DEMO_PREVIEW_PLAN,
  DEMO_PREVIEW_SCENARIO,
} from "@/components/dashboard/demo-data";
import { DataProvenanceVault } from "@/components/dashboard/DataProvenanceVault";
import { DeveloperConnect } from "@/components/dashboard/DeveloperConnect";
import { ExecutiveCommandCenter } from "@/components/dashboard/ExecutiveCommandCenter";
import { HistoricalBacktestLab } from "@/components/dashboard/HistoricalBacktestLab";
import { OnboardingWizard } from "@/components/dashboard/OnboardingWizard";
import { WhatIfStudio } from "@/components/dashboard/WhatIfStudio";
import { DEMO_STORE } from "@/engine/retail/demo-store";
import type { DataFact } from "@/engine/retail/store-mapper";
import type { RetailPlan, RetailScenario, ServiceLevelMode } from "@/engine/retail/types";
import { solveRetail } from "@/lib/retail.functions";

export const Route = createFileRoute("/store")({
  head: () => ({
    meta: [
      { title: "مركز القيادة التنفيذي — قرار (Qarar)" },
      { name: "description", content: "منصة ذكاء القرارات التنفيذية للمتاجر: الشراء، الصلاحية، السيولة، وإثبات القيمة." },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { src?: "live"; view?: string } => ({
    ...(search["src"] === "live" ? { src: "live" as const } : {}),
    ...(typeof search["view"] === "string" ? { view: search["view"] } : {}),
  }),
  component: StoreDashboardPage,
});

type ViewId = "command" | "whatif" | "vault" | "backtest" | "onboarding" | "connect";

const NAV_ITEMS: ReadonlyArray<{ id: ViewId; label: string; icon: typeof LayoutDashboard }> = [
  { id: "command", label: "مركز القيادة", icon: LayoutDashboard },
  { id: "whatif", label: "استوديو المحاكاة", icon: SlidersHorizontal },
  { id: "vault", label: "خزينة الحقائق", icon: Database },
  { id: "backtest", label: "مختبر القيمة", icon: FlaskConical },
  { id: "onboarding", label: "التهيئة الذكية", icon: Sparkles },
  { id: "connect", label: "الربط البرمجي", icon: Code2 },
];

function isViewId(v: string | undefined): v is ViewId {
  return v === "command" || v === "whatif" || v === "vault" || v === "backtest" || v === "onboarding" || v === "connect";
}

function StoreDashboardPage() {
  const { src, view: initialView } = Route.useSearch();
  const [view, setView] = useState<ViewId>(isViewId(initialView) ? initialView : "command");
  const [dark, setDark] = useState(true);
  const [scenario, setScenario] = useState<RetailScenario>(src === "live" ? DEMO_PREVIEW_SCENARIO : DEMO_STORE);
  const [plan, setPlan] = useState<RetailPlan>(DEMO_PREVIEW_PLAN);
  const [facts, setFacts] = useState<DataFact[]>(DEMO_PREVIEW_FACTS);
  const [solving, startTransition] = useTransition();

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
  };

  const recompute = (next: RetailScenario) => {
    setScenario(next);
    const missingCount = next.skus.filter((s) => s.demandStatus === "missing").length;
    setFacts((prev) =>
      prev.map((f) =>
        f.field.includes("بدون تاريخ بيع")
          ? missingCount === 0
            ? { field: "معدل البيع الفعلي", source: "measured", detail: "جميع الأصناف تملك بيانات طلب مؤكدة" }
            : f
          : f,
      ),
    );
    startTransition(() => {
      void solveRetail({ data: next })
        .then((res) => setPlan(res))
        .catch(() => {
          // Demo/Preview fallback when unauthenticated in browser preview
        });
    });
  };

  const handleStrategy = (mode: ServiceLevelMode) => {
    recompute({ ...scenario, serviceLevel: mode });
  };

  return (
    <div dir="rtl" lang="ar" className="bg-obsidian-grid min-h-screen bg-background font-sans text-foreground">
      {view !== "onboarding" && (
        <header className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-2xl">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <Link to="/" className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                  <Store className="size-5" />
                </span>
                <div>
                  <div className="text-sm font-bold leading-none">قرار — Qarar</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{scenario.storeName}</div>
                </div>
              </Link>
              <span className="hidden rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400 sm:inline-flex">
                {src === "live" ? "متجر متصل (بيانات حية)" : "وضع المعاينة التفاعلية"}
              </span>
            </div>

            <nav aria-label="أقسام المنصة" className="flex flex-wrap items-center gap-1 rounded-xl bg-black/20 p-1 ring-1 ring-white/[0.06]">
              {NAV_ITEMS.map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setView(item.id)}
                    className={`relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      active ? "text-primary-foreground font-semibold" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="nav-tab"
                        transition={{ type: "spring", stiffness: 360, damping: 30 }}
                        className="absolute inset-0 rounded-lg bg-primary"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-1.5">
                      <item.icon className="size-3.5" />
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dark ? "تفعيل الوضع النهاري" : "تفعيل الوضع الليلي"}
              className="rounded-xl border border-border bg-card p-2 text-muted-foreground transition-colors hover:text-foreground"
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </button>
          </div>
        </header>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {view === "command" && (
          <ExecutiveCommandCenter
            scenario={scenario}
            plan={plan}
            certificate={{
              ...DEMO_PREVIEW_CERTIFICATE,
              netProfit: plan.netProfit,
              spend: plan.spend,
              cashLeft: plan.cashLeft,
            }}
            solving={solving}
            onStrategyChange={handleStrategy}
            onApplyScenario={recompute}
          />
        )}
        {view === "whatif" && <WhatIfStudio scenario={scenario} onApply={recompute} />}
        {view === "vault" && (
          <DataProvenanceVault scenario={scenario} facts={facts} onUpdateScenario={recompute} />
        )}
        {view === "backtest" && <HistoricalBacktestLab report={DEMO_PREVIEW_BACKTEST} />}
        {view === "onboarding" && (
          <OnboardingWizard
            baseScenario={scenario}
            onComplete={(next) => {
              recompute(next);
              setView("command");
            }}
            onExit={() => setView("command")}
          />
        )}
        {view === "connect" && <DeveloperConnect onOpenCsvWizard={() => setView("onboarding")} />}
      </main>
    </div>
  );
}
