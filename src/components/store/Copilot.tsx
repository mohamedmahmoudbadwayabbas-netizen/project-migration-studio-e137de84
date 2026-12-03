import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bot, Check, RotateCcw, Send, Sparkles, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { askRetail } from "@/lib/retail.functions";
import type { RetailPlan, RetailScenario } from "@/engine/retail/types";
import { money } from "./format";

interface Msg {
  id: string;
  role: "user" | "ai";
  text: string;
  applied?: boolean;
  proposal?: { scenario: RetailScenario; plan: RetailPlan; delta: number };
}

const SUGGESTIONS = [
  "معايا 200 ألف زيادة، أوزعهم إزاي؟",
  "مورد البركة هيتأخر 5 أيام",
  "الطلب على الماوس هيزيد 50% الشهر ده",
  "ليه رفضت عرض الكابلات؟",
];

const WELCOME_MSG: Msg = {
  id: "welcome",
  role: "ai",
  text: "أنا شريكك في القرارات. اسألني عن الخطة الحالية أو جرّب أي سيناريو «ماذا لو»، وكل رقم بيتحسب حتميًا من محرك التحسين الرياضي.",
};

export function Copilot({ scenario, onApply }: { scenario: RetailScenario; onApply: (s: RetailScenario) => void }) {
  const ask = useServerFn(askRetail);
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([WELCOME_MSG]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs.length]);

  const m = useMutation({
    mutationFn: (message: string) => ask({ data: { scenario, message } }),
    onSuccess: (r) => {
      setMsgs((x) => [
        ...x,
        r.error
          ? { id: `ai_${Date.now()}`, role: "ai", text: r.error }
          : {
              id: `ai_${Date.now()}`,
              role: "ai",
              text: r.reply,
              ...(r.scenario && r.plan && r.profitDelta !== null
                ? { proposal: { scenario: r.scenario, plan: r.plan, delta: r.profitDelta } }
                : {}),
            },
      ]);
    },
    onError: () =>
      setMsgs((x) => [
        ...x,
        { id: `err_${Date.now()}`, role: "ai", text: "تعذّر الوصول للمساعد الآن. حاول مرة أخرى بعد قليل." },
      ]),
  });

  const send = (text: string) => {
    const t = text.trim();
    if (!t || m.isPending) return;
    setMsgs((x) => [...x, { id: `u_${Date.now()}`, role: "user", text: t }]);
    setInput("");
    m.mutate(t);
  };

  const applyProposal = (msgId: string, nextScenario: RetailScenario) => {
    onApply(nextScenario);
    setMsgs((x) => x.map((item) => (item.id === msgId ? { ...item, applied: true } : item)));
  };

  return (
    <section aria-label="المساعد" className="flex h-full min-h-[480px] flex-col rounded-2xl border border-border bg-card shadow-xs">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3.5">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Sparkles className="size-4" />
          </span>
          <div>
            <h2 className="text-sm font-bold">اسأل عن متجرك</h2>
            <p className="text-[11px] text-muted-foreground">محاكاة سيناريوهات «ماذا لو»</p>
          </div>
        </div>
        {msgs.length > 1 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 text-xs text-muted-foreground"
            onClick={() => setMsgs([WELCOME_MSG])}
          >
            <RotateCcw className="size-3.5" />
            جديد
          </Button>
        )}
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {msgs.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-2.5 ${msg.role === "user" ? "flex-row-reverse" : ""}`}
          >
            <span
              className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${
                msg.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"
              }`}
            >
              {msg.role === "user" ? <User className="size-3.5" /> : <Bot className="size-3.5" />}
            </span>
            <div
              className={`max-w-[85%] rounded-2xl p-3 text-sm leading-relaxed ${
                msg.role === "user"
                  ? "rounded-te-xs bg-primary text-primary-foreground"
                  : "rounded-ts-xs bg-muted/70 text-foreground"
              }`}
            >
              <p className="whitespace-pre-wrap">{msg.text.replace(/\*\*/g, "")}</p>
              {msg.proposal && (
                <div className="mt-3 rounded-xl border border-border bg-card p-3 text-foreground shadow-xs">
                  <div className="text-xs text-muted-foreground">الربح المتوقع بعد التغيير</div>
                  <div className="mt-0.5 flex flex-wrap items-baseline gap-2 font-bold tabular-nums">
                    <span>{money(msg.proposal.plan.netProfit, scenario.currency)}</span>
                    <span className={`text-xs ${msg.proposal.delta >= 0 ? "text-success" : "text-critical"}`}>
                      ({msg.proposal.delta >= 0 ? "+" : "−"}
                      {money(Math.abs(msg.proposal.delta), scenario.currency)})
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant={msg.applied ? "secondary" : "default"}
                    className="mt-2.5 w-full gap-1.5"
                    disabled={msg.applied}
                    onClick={() => applyProposal(msg.id, msg.proposal!.scenario)}
                  >
                    {msg.applied ? (
                      <>
                        <Check className="size-3.5 text-success" /> تم التطبيق على اللوحة
                      </>
                    ) : (
                      "تطبيق على اللوحة"
                    )}
                  </Button>
                </div>
              )}
            </div>
          </div>
        ))}
        {m.isPending && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="flex size-7 items-center justify-center rounded-full bg-muted">
              <Bot className="size-3.5 animate-pulse" />
            </span>
            <div className="animate-pulse rounded-2xl bg-muted/70 px-3.5 py-2 text-xs">بحسب السيناريو في المحرك الرياضي…</div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="flex flex-wrap gap-1.5 border-t border-border/50 px-3 pt-2.5 pb-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={m.isPending}
            onClick={() => send(s)}
            className="rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form
        className="flex items-end gap-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <Textarea
          aria-label="رسالتك"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={1}
          placeholder="اكتب سؤالك أو السيناريو…"
          className="min-h-10 resize-none rounded-xl"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
        />
        <Button type="submit" size="icon" aria-label="إرسال" disabled={m.isPending || !input.trim()} className="shrink-0 rounded-xl">
          <Send className="size-4" />
        </Button>
      </form>
    </section>
  );
}
