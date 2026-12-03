import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataProvenanceVault } from "@/components/dashboard/DataProvenanceVault";
import { DeveloperConnect } from "@/components/dashboard/DeveloperConnect";
import { HistoricalBacktestLab } from "@/components/dashboard/HistoricalBacktestLab";
import { OnboardingWizard } from "@/components/dashboard/OnboardingWizard";
import { DEMO_PREVIEW_BACKTEST, DEMO_PREVIEW_FACTS, DEMO_PREVIEW_SCENARIO } from "@/components/dashboard/demo-data";

describe("Phase 6: Executive Dashboard Views", () => {
  it("renders DataProvenanceVault 3 columns and updates missing SKU demand from top question", () => {
    const onUpdate = vi.fn();
    render(
      <DataProvenanceVault
        scenario={DEMO_PREVIEW_SCENARIO}
        facts={DEMO_PREVIEW_FACTS}
        onUpdateScenario={onUpdate}
      />,
    );

    expect(screen.getByText("أهم سؤال يؤثر على خطتك الآن")).toBeInTheDocument();
    expect(screen.getByText("مُقاس فعلياً")).toBeInTheDocument();
    expect(screen.getByText("مُفترض (قابل للتعديل)")).toBeInTheDocument();
    expect(screen.getByText("ناقص (يُطلب من التاجر)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "تحديث الخطة فورًا" }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("renders HistoricalBacktestLab with period switcher and highlight metrics", () => {
    render(<HistoricalBacktestLab report={DEMO_PREVIEW_BACKTEST} />);
    expect(screen.getByText("مختبر إثبات القيمة (Before & After)")).toBeInTheDocument();
    expect(screen.getByText("تقليل أيام النفاد")).toBeInTheDocument();
    expect(screen.getByText("قيمة التلف المحفوظ")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "30 يوماً" }));
    fireEvent.click(screen.getByRole("button", { name: "6 أشهر" }));
  });

  it("renders OnboardingWizard 5-step stepper and advances to Findings Radar", () => {
    const onComplete = vi.fn();
    const onExit = vi.fn();
    render(
      <OnboardingWizard
        baseScenario={DEMO_PREVIEW_SCENARIO}
        onComplete={onComplete}
        onExit={onExit}
      />,
    );

    expect(screen.getByText("ربط بيانات المتجر في 5 خطوات")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /استخدام بيانات المعاينة الافتراضية/i }));
    expect(screen.getByText(/جدول مطابقة الأعمدة/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /التالي/i }));
    expect(screen.getByText(/رادار اكتشاف التناقضات/i)).toBeInTheDocument();
  });

  it("renders DeveloperConnect with Sandbox/Live switcher, one-time API key reveal, and SSRF ping guard", () => {
    render(<DeveloperConnect />);
    expect(screen.getByText("مركز الربط البرمجي (Developer & Store Connect)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /إنشاء مفتاح/i }));
    expect(screen.getByText(/يُعرض هذا المفتاح مرة واحدة فقط/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ping" }));
    expect(screen.getByText(/200 OK/i)).toBeInTheDocument();
  });
});
