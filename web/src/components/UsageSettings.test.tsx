import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setDraft } from "../lib/drafts.ts";
import { keys } from "../useTableEvents.ts";
import { NotifySettingsSection } from "./NotifySettings.tsx";
import { UsageSettingsSection } from "./UsageSettings.tsx";

function page(section: React.ReactNode, key: readonly string[], data: unknown): string {
  const qc = new QueryClient();
  qc.setQueryData(key, data);
  return renderToStaticMarkup(<QueryClientProvider client={qc}>{section}</QueryClientProvider>);
}

describe("settings you are typing while another one is saved", () => {
  it("keeps the usage box you typed in and shows the new value in the others", () => {
    setDraft("usage-settings", { levels: { claude: "60, 80" } });
    const html = page(<UsageSettingsSection />, keys.usageSettings, { stopAt: 95, alertLevels: { claude: [75], agy: [50], codex: [75, 90] } });
    expect(html).toMatch(/id="levels-claude"[^>]*value="60, 80"/);
    expect(html).toMatch(/id="levels-agy"[^>]*value="50"/);
    expect(html).toMatch(/id="stop-at"[^>]*value="95"/);
    setDraft("usage-settings", undefined);
  });

  it("keeps the ntfy server you typed", () => {
    setDraft("ntfy-server", { url: "https://push.example.com" });
    const events = { pr_ready: false, needs_you: true, task_failed: true, plan_done: true, usage_alert: true, seat_out: true };
    const html = page(<NotifySettingsSection />, keys.notify, { on: true, server: "https://ntfy.sh", topic: "rt-x", subscribeUrl: "https://ntfy.sh/rt-x", events, lastError: null });
    expect(html).toMatch(/id="ntfy-server"[^>]*value="https:\/\/push\.example\.com"/);
    expect(html).toContain("Not saved yet.");
    setDraft("ntfy-server", undefined);
  });
});
