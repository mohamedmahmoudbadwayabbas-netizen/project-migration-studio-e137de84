import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { askRetail } from "@/lib/retail.functions";
import type { RetailPlan, RetailScenario } from "@/engine/retail/types";
import { money } from "./format";

interface Msg { role: "user" | "ai"; text: string; proposal?: { scenario: RetailScenario; plan: RetailPlan; delta: number } }

const SUGGESTIONS = ["معايا 200 ألف زيادة، أوزعهم إزاي؟", "مورد البركة هيتأخر 5 أيام", "الطلب على الماوس هيزيد 50% الشهر ده", "ليه رفضت عرض الكابلات؟"];

export function Copilot({ scenario, onApply }: { scenario: RetailScenario; onApply: (s: RetailScenario) => void }) {
  const ask = useServerFn(askRetail);
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "ai", text: "أنا شريكك في القرارات. اسألني أو جرّب سيناريو، وكل رقم بيتحسب من محرك التحسين مش من خيالي." },
  ]);
  const m = useMutation({
    mutationFn: (message: string) => ask({ data: { scenario, message } }),
    onSuccess: (r) => {
      setMsgs((x) => [...x, r.error
        ? { role: "ai", text: r.error }
        : { role: "ai", text: r.reply, ...(r.scenario && r.plan && r.profitDelta !== null ? { proposal: { scenario: r.scenario, plan: r.plan, delta: r.profitDelta } } : {}) }]);
    },
    onError: () => setMsgs((x) => [...x, { role: "ai", text: "تعذّر الوصول للمساعد الآن. حاول مرة أخرى." }]),
  });
  const send = (text: string) => {
    const t = text.trim();
    if (!t || m.isPending) return;
    setMsgs((x) => [...x, { role: "user", text: t }]);
    setInput("");
    m.mutate(t);
  };

  return (
    <section aria-label="المساعد" className="flex h-full min-h-[520px] flex-col rounded-2xl border border-border bg-card">
      <header className="flex items-center gap-2 border-b border-border p-4">
        <Sparkles className="size-4 text-primary" />
        <h2 className="font-semibold">اسأل عن متجرك</h2>
      </header>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {msgs.map((msg, i) => (
          <div key={i} className={msg.role === "user" ? "ms-8 rounded-xl bg-primary p-3 text-sm text-primary-foreground" : "me-4 rounded-xl bg-muted p-3 text-sm"}>
            <p className="whitespace-pre-wrap">{msg.text.replace(/\*\*/g, "")}</p>
            {msg.proposal && (
              <div className="mt-3 rounded-lg border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">الربح المتوقع بعد التغيير</div>
                <div className="font-bold tabular-nums">
                  {money(msg.proposal.plan.netProfit, scenario.currency)}{" "}
                  <span className={msg.proposal.delta >= 0 ? "text-success" : "text-critical"}>
                    ({msg.proposal.delta >= 0 ? "+" : "−"}{money(Math.abs(msg.proposal.delta), scenario.currency)})
                  </span>
                </div>
                <Button size="sm" className="mt-2" onClick={() => onApply(msg.proposal!.scenario)}>تطبيق على اللوحة</Button>
              </div>
            )}
          </div>
        ))}
        {m.isPending && <div className="me-4 animate-pulse rounded-xl bg-muted p-3 text-sm text-muted-foreground">بحسب السيناريو…</div>}
      </div>
      <div className="flex flex-wrap gap-2 px-4 pb-2">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-muted">{s}</button>
        ))}
      </div>
      <form className="flex gap-2 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); send(input); }}>
        <Textarea aria-label="رسالتك" value={input} onChange={(e) => setInput(e.target.value)} rows={1} placeholder="اكتب سؤالك أو السيناريو…" className="min-h-10 resize-none"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }} />
        <Button type="submit" size="icon" aria-label="إرسال" disabled={m.isPending}><Send className="size-4" /></Button>
      </form>
    </section>
  );
}
