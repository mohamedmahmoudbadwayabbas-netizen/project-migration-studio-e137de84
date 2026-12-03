import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, ArrowLeft, Boxes, Calculator, CheckCircle2, Cpu, ShieldCheck, Sparkles, Store, Wallet } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "قرار (Qarar) — محرك ذكاء القرارات الحتمي (MILP)" },
      { name: "description", content: "محرك قرارات حتمي يحوّل بيانات عملك إلى نموذج تحسين ويقترح قرارات قابلة للتدقيق." },
      { property: "og:title", content: "قرار (Qarar) — محرك ذكاء القرارات الحتمي (MILP)" },
      { property: "og:description", content: "محرك قرارات حتمي يحوّل بيانات عملك إلى نموذج تحسين ويقترح قرارات قابلة للتدقيق." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const PIPELINE = [
  { step: "01", title: "نموذج أعمال ديناميكي", desc: "استيراد المخزون والأسعار والمهل وعروض الموردين من قاعدة المتجر أو البيانات التجريبية.", icon: Boxes },
  { step: "02", title: "مُترجم MILP حتمي", desc: "تحويل القيود المالية والمساحية إلى نموذج رياضي يُحلّ بمحرك HiGHS WASM بدقة تامة.", icon: Cpu },
  { step: "03", title: "مدقق ما بعد الحل", desc: "التحقق من السيولة، الحد الأدنى للطلب (MOQ)، ومخاطر النفاد قبل عرض أي رقم.", icon: ShieldCheck },
  { step: "04", title: "شريك ذكي وموافقات", desc: "محاكاة سيناريوهات «ماذا لو» وشرح القرارات بلغة واضحة وقائمة اعتماد فورية.", icon: Sparkles },
];

const FEATURES = [
  {
    title: "حتمية رياضية بدون تخمين",
    desc: "نفس البيانات تعطي نفس الخطة دائمًا. الذكاء الاصطناعي يشرح الأرقام فقط ولا يخترع أي رقم من عنده.",
    icon: Calculator,
  },
  {
    title: "ثلاث استراتيجيات للسيولة",
    desc: "قارن بين أقصى أمان للسيولة (50%)، التوازن (80%)، وأقصى مبيعات (100%) بضغطة واحدة.",
    icon: Wallet,
  },
  {
    title: "شفافية الحقائق والافتراضات",
    desc: "تمييز فوري بين الأرقام المقاسة من قاعدة البيانات والافتراضات القابلة للتعديل من صاحب المتجر.",
    icon: CheckCircle2,
  },
];

function Index() {
  return (
    <div dir="rtl" lang="ar" className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border/70 bg-card/70 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
              <Store className="size-5" />
            </span>
            <div>
              <div className="text-base font-bold leading-none">قرار — Qarar</div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">محرك ذكاء القرارات الحتمي</div>
            </div>
          </div>
          <nav className="flex items-center gap-2 text-sm">
            <Link to="/store" className="rounded-lg px-3 py-1.5 font-medium text-foreground hover:bg-muted">
              لوحة المتجر
            </Link>
            <a href="/demo" className="rounded-lg px-3 py-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              العرض الحي
            </a>
            <a
              href="/health"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Activity className="size-3.5 text-success" />
              /health
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12 lg:py-20">
        <section className="rounded-3xl bg-ink p-8 text-ink-foreground shadow-lg lg:p-12">
          <div className="inline-flex items-center gap-2 rounded-full border border-ink-foreground/15 bg-ink-foreground/10 px-3.5 py-1 text-xs font-medium">
            <Cpu className="size-3.5 text-success" />
            <span>مدعوم بمحرك التحسين الرياضي HiGHS MILP</span>
          </div>
          <h1 className="mt-5 max-w-3xl text-3xl font-bold leading-tight lg:text-5xl">
            ماذا تشتري، بأي كمية، وأي عرض مورد ترفض؟
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed opacity-80 lg:text-lg">
            نموذج أعمال ديناميكي ← مُترجم MILP حتمي ← مدقق ما بعد الحل ← شرح بالذكاء الاصطناعي وقائمة موافقات قابلة للتنفيذ الفوري.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              to="/store"
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-sm font-bold text-primary-foreground shadow-sm transition-all hover:bg-primary/90"
            >
              لوحة قرارات المتجر
              <ArrowLeft className="size-4" />
            </Link>
            <Link
              to="/store"
              search={{ src: "live" }}
              className="inline-flex items-center gap-2 rounded-xl border border-ink-foreground/20 bg-ink-foreground/10 px-5 py-3 text-sm font-semibold text-ink-foreground transition-colors hover:bg-ink-foreground/20"
            >
              <Wallet className="size-4" />
              متجر الوادي (بيانات حية)
            </Link>
            <a
              href="/demo"
              className="inline-flex items-center gap-2 rounded-xl border border-ink-foreground/20 px-5 py-3 text-sm font-medium text-ink-foreground/90 transition-colors hover:bg-ink-foreground/10"
            >
              فتح واجهة العرض الحي
            </a>
          </div>
        </section>

        <section aria-label="مسار عمل المحرك" className="mt-12">
          <h2 className="text-xl font-bold">كيف يعمل المحرك؟</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PIPELINE.map((item) => (
              <div key={item.step} className="rounded-2xl border border-border bg-card p-5 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <item.icon className="size-5" />
                  </span>
                  <span className="text-xs font-bold tabular-nums text-muted-foreground">{item.step}</span>
                </div>
                <h3 className="mt-4 font-bold">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-label="مميزات المنصة" className="mt-12 grid gap-4 md:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border border-border bg-card p-6 shadow-xs">
              <f.icon className="size-6 text-primary" />
              <h3 className="mt-3 text-base font-bold">{f.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{f.desc}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
