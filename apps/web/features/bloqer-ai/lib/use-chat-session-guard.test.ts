import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { jobsiteLogoutChannel } from "../../../lib/jobsite-draft-session";

function tab(hasText: boolean, invoice = false) {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true });
  const navigator = { onLine: true };
  const state = { resets: 0, refreshes: 0, paused: false };
  const ref = { current: false };
  const cleanup: Array<() => void> = [];
  const dependencies: Record<string, unknown> = {
    "next/navigation": { useRouter: () => ({ refresh() { state.refreshes++; } }) },
    "@/lib/jobsite-draft-session": { jobsiteLogoutChannel },
    react: {
      useEffect(run: () => (() => void) | undefined) {
        const dispose = run();
        if (dispose) cleanup.push(dispose);
      },
      useRef: () => ref,
      useState: () => [state.paused, (paused: boolean) => { state.paused = paused; }],
      useTransition: () => [false, (work: () => void) => work()],
    },
  };
  const channels: BroadcastChannel[] = [];
  class BroadcastChannel {
    constructor(readonly name: string) { channels.push(this); }
    onmessage?: (event: { data: string }) => void;
    close() { this.onmessage = undefined; }
  }
  const source = readFileSync(new URL("./use-chat-session-guard.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {} as { useChatSessionGuard(hasText: boolean, invoice: boolean, onDeny: () => void): boolean };
  runInNewContext(compiled.outputText, {
    exports, window, document, navigator, BroadcastChannel,
    require(name: string) { assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name]; },
  });
  function render(withInvoice: boolean) {
    for (const run of cleanup.splice(0)) run();
    return exports.useChatSessionGuard(hasText, withInvoice, () => { state.resets++; });
  }
  render(invoice);
  return {
    state, window, document, navigator, render,
    notify(data: string) {
      const channel = channels.at(-1)!;
      assert.equal(channel.name, jobsiteLogoutChannel);
      channel.onmessage?.({ data });
    },
    dispose() { for (const run of cleanup) run(); },
  };
}

test("a returning text conversation waits for connectivity and revalidates only once", () => {
  const { window, document, navigator, state, dispose } = tab(true);
  window.dispatchEvent(new Event("focus"));
  assert.equal(state.refreshes, 0);
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(state.paused, true);
  navigator.onLine = false;
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  assert.equal(state.paused, true);
  assert.equal(state.refreshes, 0);
  navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("focus"));
  assert.equal(state.refreshes, 1);
  assert.equal(state.paused, false);
  dispose();
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  assert.equal(state.refreshes, 1);
});

test("a backgrounded invoice defers checking previous text until the user returns to chat", () => {
  const { window, state, render, dispose } = tab(true, true);
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  assert.equal(state.refreshes, 0);
  assert.equal(render(false), true);
  assert.equal(state.refreshes, 1);
  dispose();
});

test("logout and page restoration reset the whole sheet even outside a text conversation", () => {
  const { window, state, notify, dispose } = tab(false);
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new Event("focus"));
  notify("other");
  assert.equal(state.refreshes, 0);
  assert.equal(state.resets, 0);
  notify("logout");
  assert.equal(state.resets, 1);
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  assert.equal(state.resets, 2);
  dispose();
  notify("logout");
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  assert.equal(state.resets, 2);
});
