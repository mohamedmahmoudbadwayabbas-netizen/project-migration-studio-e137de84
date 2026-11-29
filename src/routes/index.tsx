import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "محرك ذكاء القرارات الحتمي (MILP)" },
      { name: "description", content: "محرك قرارات حتمي يحوّل بيانات عملك إلى نموذج تحسين ويقترح قرارات قابلة للتدقيق." },
      { property: "og:title", content: "محرك ذكاء القرارات الحتمي (MILP)" },
      { property: "og:description", content: "محرك قرارات حتمي يحوّل بيانات عملك إلى نموذج تحسين ويقترح قرارات قابلة للتدقيق." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-background px-6 py-16 text-foreground">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-3xl font-bold text-primary">محرك ذكاء القرارات الحتمي (MILP)</h1>
        <p className="mt-4 text-muted-foreground">
          نموذج أعمال ديناميكي ← مُترجم MILP حتمي ← مدقق ما بعد الحل ← شرح بالذكاء الاصطناعي وقائمة موافقات.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/store" className="rounded-md bg-primary px-5 py-2.5 font-semibold text-primary-foreground hover:bg-primary/90">
            لوحة قرارات المتجر
          </Link>
          {/* /demo and /health are raw server pages, so plain anchors */}
          <a href="/demo" className="rounded-md border border-border px-5 py-2.5 font-semibold text-primary hover:bg-accent">
            فتح واجهة العرض الحي
          </a>
          <a href="/health" className="rounded-md border border-border px-5 py-2.5 font-semibold text-primary hover:bg-accent">
            /health
          </a>
        </div>
      </div>
    </main>
  );
}
