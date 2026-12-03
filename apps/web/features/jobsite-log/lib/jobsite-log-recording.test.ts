import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { jobsiteLogNotesFit } from "./jobsite-log-proposal";

type Element = { type: unknown; props: Record<string, unknown> };
function elements(tree: unknown, type: string): Element[] {
  if (Array.isArray(tree)) return tree.flatMap(node => elements(node, type));
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const node = tree as Element;
  return [...(node.type === type ? [node] : []), ...elements(node.props.children, type)];
}
function text(tree: unknown): string {
  if (typeof tree === "string" || typeof tree === "number") return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" && "props" in tree ? text((tree as Element).props.children) : "";
}

/** Execute the maintained preparation and shared recorder with controlled media events.
 * Delayed stop/permission callbacks reproduce races that a synchronous recorder mock misses. */
function fixture(options: {
  permission?: "deferred" | "denied"; mime?: "mp4" | "none" | "missing-check"; constructorFails?: boolean; startFails?: boolean;
  respond?: (call: number) => Response;
} = {}) {
  const slots: unknown[] = [];
  const effects: Array<() => void> = [];
  const cleanups = new Map<number, () => void>();
  let cursor = 0, timerId = 0;
  const timers = new Map<number, { run: () => void; ms: number }>();
  const state = {
    streams: [] as Array<{ stops: number }>, recorders: [] as FakeRecorder[],
    permissions: [] as Array<() => void>, calls: [] as FormData[], pending: [] as boolean[],
    manual: [] as Array<{ photo: File | null; narrative: string }>, urls: new Set<string>(),
  };
  const react = {
    useId: () => "preparation",
    useState(initial: unknown) {
      const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (value: unknown) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useRef(initial: unknown) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useCallback(fn: unknown, deps: unknown[]) {
      const index = cursor++, previous = slots[index] as { fn: unknown; deps: unknown[] } | undefined;
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) slots[index] = { fn, deps };
      return (slots[index] as { fn: unknown }).fn;
    },
    useEffect(run: () => (() => void) | void, deps: unknown[]) {
      const index = cursor++, previous = slots[index] as unknown[] | undefined;
      if (previous && deps.every((value, i) => value === previous[i])) return;
      slots[index] = deps;
      effects.push(() => { cleanups.get(index)?.(); const cleanup = run(); if (cleanup) cleanups.set(index, cleanup); else cleanups.delete(index); });
    },
  };
  class FakeRecorder {
    state = "inactive";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    onerror?: () => void;
    slice = 0;
    constructor(_media: unknown, readonly options: { mimeType: string }) {
      if (optionsFromFixture.constructorFails) throw new Error("Synthetic constructor failure");
      state.recorders.push(this);
    }
    static isTypeSupported = options.mime === "missing-check" ? undefined : (mime: string) =>
      options.mime === "none" ? false : options.mime === "mp4" ? mime === "audio/mp4" : mime.startsWith("audio/webm");
    start(slice: number) {
      if (optionsFromFixture.startFails) throw new Error("Synthetic encoder failure");
      this.slice = slice; this.state = "recording";
    }
    stop() { this.state = "inactive"; }
    emit(size = 12) { this.ondataavailable?.({ data: new Blob([new Uint8Array(size)]) }); }
  }
  const optionsFromFixture = options;
  const globals = {
    AbortController, FormData, File, Blob, MediaRecorder: FakeRecorder,
    URL: {
      createObjectURL: () => { const url = `blob:synthetic-${timerId++}`; state.urls.add(url); return url; },
      revokeObjectURL: (url: string) => { state.urls.delete(url); },
    },
    setTimeout: (run: () => void, ms: number) => { const id = ++timerId; timers.set(id, { run, ms }); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
    navigator: { mediaDevices: { getUserMedia: async () => {
      if (options.permission === "denied") throw new Error("NotAllowedError");
      const track = { stops: 0 }; state.streams.push(track);
      const media = { getTracks: () => [{ stop: () => { track.stops++; } }] };
      if (options.permission === "deferred") await new Promise<void>(resolve => { state.permissions.push(resolve); });
      return media;
    } } },
    fetch: async (_url: string, input: { body: FormData }) => {
      state.calls.push(input.body);
      return options.respond?.(state.calls.length) ?? Response.json({ transcript: "Relato grabado para revisar." });
    },
  };
  function load(file: string) {
    const exports = {};
    const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    runInNewContext(code, { exports, ...globals, require(name: string) {
      if (name === "@/lib/use-ai-quota-cooldown") return { useAiQuotaCooldown: () => ({ blocked: false, isBlocked: () => false, onResponse: (_response: unknown, message: string) => message }) };
      if (name === "react") return react;
      if (name === "react/jsx-runtime") return { jsx: (type: unknown, props: Record<string, unknown>) => ({ type, props }), jsxs: (type: unknown, props: Record<string, unknown>) => ({ type, props }) };
      if (name === "@/lib/use-local-audio-recorder") return load("../../../lib/use-local-audio-recorder.ts");
      if (name === "../lib/jobsite-log-proposal") return { jobsiteLogNotesFit };
      const components: Record<string, string> = { "@/components/ui/button": "Button", "@/components/ui/input": "Input", "@/components/ui/label": "Label", "@/components/ui/auto-grow-textarea": "AutoGrowTextarea" };
      assert.ok(components[name], `Unexpected boundary ${name}`); return { [components[name]!]: components[name] };
    } });
    return exports;
  }
  const { JobsiteLogPreparation } = load("../components/jobsite-log-preparation.tsx") as { JobsiteLogPreparation: (props: unknown) => Element };
  const props = { projectId: "project", onApply: () => assert.fail("Recording must never apply a proposal"),
    onManual: (photo: File | null, narrative: string) => state.manual.push({ photo, narrative }), onPendingChange: (value: boolean) => state.pending.push(value) };
  function render(): Element {
    cursor = 0; const tree = JobsiteLogPreparation(props);
    if (effects.length) { while (effects.length) effects.shift()!(); return render(); }
    return tree;
  }
  function button(name: string) { const node = elements(render(), "Button").find(value => text(value.props.children) === name); assert.ok(node, `Button ${name}`); return node; }
  const click = (name: string) => { const node = button(name); assert.notEqual(node.props.disabled, true, `${name} disabled`); (node.props.onClick as () => void)(); };
  const changeText = (value: string) => { (elements(render(), "AutoGrowTextarea")[0]!.props.onChange as (event: unknown) => void)({ target: { value } }); };
  const chooseFile = (file: File) => {
    (elements(render(), "Input")[0]!.props.onChange as (event: unknown) => void)({ target: { files: [file], value: "file" } });
  };
  const unmount = () => { for (const cleanup of cleanups.values()) cleanup(); cleanups.clear(); };
  return { state, timers, render, button, click, changeText, chooseFile, unmount, settle: () => setImmediate() };
}

test("recorded relato stays local until explicit transcription, with canonical WebM/MP4 and preserved manual correction", async () => {
  for (const mime of [undefined, "mp4"] as const) {
    const f = fixture({ mime }); f.click("Grabar relato"); await f.settle();
    const recorder = f.state.recorders[0]!; assert.equal(recorder.slice, 1000);
    recorder.emit(); f.click("Detener grabación"); recorder.onstop!();
    assert.equal(f.state.calls.length, 0); assert.ok(f.state.streams[0]!.stops > 0); assert.equal(f.timers.size, 0);
    assert.doesNotMatch(text(f.render()), /interrumpió/);
    const localAudio = elements(f.render(), "audio")[0]!; assert.ok(localAudio.props.src);
    f.click("Transcribir audio"); await f.settle();
    assert.equal(f.state.calls.length, 1);
    const data = f.state.calls[0]!; const file = data.get("file") as File;
    assert.equal(file.name, `relato.${mime ?? "webm"}`); assert.equal(file.type, `audio/${mime ?? "webm"}`);
    assert.equal(data.get("kind"), "audio"); assert.equal(data.get("projectId"), "project");
    assert.equal(elements(f.render(), "AutoGrowTextarea")[0]!.props.value, "Relato grabado para revisar.");
    f.changeText("Relato corregido por la persona."); f.click("Continuar manualmente");
    assert.deepEqual(f.state.manual, [{ photo: null, narrative: "Relato corregido por la persona." }]);
    f.unmount(); assert.equal(f.state.urls.size, 0);
  }
});

test("denied access, unavailable codecs and encoder failures give the applicable fallback and release any tracks", async () => {
  const cases = [
    [{ permission: "denied" }, /No se pudo acceder al micrófono/],
    [{ mime: "none" }, /No hay un formato de grabación compatible/],
    [{ mime: "missing-check" }, /Este navegador no permite grabar/],
    [{ constructorFails: true }, /No se pudo iniciar la grabación/],
    [{ startFails: true }, /No se pudo iniciar la grabación/],
  ] as const;
  for (const [options, message] of cases) {
    const f = fixture(options); f.changeText("Relato manual conservado."); f.click("Grabar relato"); await f.settle();
    assert.match(text(f.render()), message);
    assert.equal(f.state.calls.length, 0); assert.equal(f.timers.size, 0);
    assert.equal(f.button("Grabar relato").props.disabled, false);
    assert.ok(f.state.streams.every(stream => stream.stops > 0));
    f.click("Continuar manualmente"); assert.equal(f.state.manual[0]!.narrative, "Relato manual conservado.");
    f.unmount();
  }
});

test("duplicate clicks and a late microphone permission after manual fallback cannot start recording", async () => {
  const f = fixture({ permission: "deferred" });
  const start = f.button("Grabar relato").props.onClick as () => void;
  start(); start(); assert.equal(f.state.streams.length, 1);
  f.click("Continuar manualmente"); f.state.permissions[0]!(); await f.settle();
  assert.equal(f.state.recorders.length, 0); assert.equal(f.state.streams[0]!.stops, 1); assert.equal(f.state.calls.length, 0);
  assert.equal(f.state.pending.at(-1), false); f.unmount();
});

test("unmount invalidates a pending permission and stops an active recording without retaining its late file", async () => {
  const pending = fixture({ permission: "deferred" }); pending.click("Grabar relato"); pending.unmount();
  pending.state.permissions[0]!(); await pending.settle();
  assert.equal(pending.state.recorders.length, 0); assert.equal(pending.state.streams[0]!.stops, 1);
  const active = fixture(); active.click("Grabar relato"); await active.settle(); active.unmount();
  const recorder = active.state.recorders[0]!; recorder.emit(); recorder.onstop!();
  assert.ok(active.state.streams[0]!.stops > 0); assert.equal(active.timers.size, 0); assert.equal(active.state.calls.length, 0);
  assert.equal(active.state.pending.at(-1), false);
});

test("a cancelled permission resolving after a new recording cannot take its microphone or busy state", async () => {
  const f = fixture({ permission: "deferred" }); f.click("Grabar relato");
  f.click("Cancelar preparación"); f.click("Grabar relato");
  f.state.permissions[1]!(); await f.settle();
  assert.equal(f.state.recorders.length, 1); assert.equal(f.state.recorders[0]!.state, "recording");
  f.state.permissions[0]!(); await f.settle();
  assert.equal(f.state.streams[0]!.stops, 1); assert.equal(f.state.streams[1]!.stops, 0);
  assert.equal(f.state.recorders.length, 1); assert.equal(f.state.pending.at(-1), true);
  f.click("Cancelar preparación"); f.unmount();
});

test("late data/stop/error from a cancelled recorder cannot interrupt its replacement or retain cancelled audio", async () => {
  const f = fixture(); f.click("Grabar relato"); await f.settle();
  const stale = f.state.recorders[0]!; f.click("Cancelar preparación"); f.click("Grabar relato"); await f.settle();
  const current = f.state.recorders[1]!;
  stale.emit(3 * 1024 * 1024 + 1); stale.onstop!(); stale.onerror!();
  assert.equal(current.state, "recording"); assert.equal(f.state.streams[1]!.stops, 0);
  assert.equal(f.state.pending.at(-1), true); assert.equal(elements(f.render(), "audio").length, 0);
  current.emit(); f.click("Detener grabación"); current.onstop!();
  assert.equal(elements(f.render(), "audio").length, 1); assert.equal(f.state.calls.length, 0); f.unmount();
});

test("3 MiB is accepted exactly; empty or oversized recordings are rejected without provider requests", async () => {
  for (const size of [0, 3 * 1024 * 1024, 3 * 1024 * 1024 + 1]) {
    const f = fixture(); f.click("Grabar relato"); await f.settle();
    const recorder = f.state.recorders[0]!; recorder.emit(size);
    if (recorder.state === "recording") f.click("Detener grabación");
    recorder.onstop!();
    assert.equal(elements(f.render(), "audio").length, size === 3 * 1024 * 1024 ? 1 : 0);
    if (size !== 3 * 1024 * 1024) assert.match(text(f.render()), /grabación está vacía o supera 3 MiB/);
    assert.equal(f.state.calls.length, 0); assert.ok(f.state.streams[0]!.stops > 0); f.unmount();
  }
});

test("60-second stop and recorder error release microphone/timer and leave explicit transcription or manual recovery", async () => {
  const f = fixture(); f.click("Grabar relato"); await f.settle();
  const recorder = f.state.recorders[0]!; recorder.emit();
  const timer = [...f.timers.values()][0]!; assert.equal(timer.ms, 60_000); timer.run(); recorder.onstop!();
  assert.equal(f.timers.size, 0); assert.ok(f.state.streams[0]!.stops > 0); assert.equal(f.state.calls.length, 0);
  assert.doesNotMatch(text(f.render()), /interrumpió/);
  const previousAudio = elements(f.render(), "audio")[0]!.props.src;
  f.click("Grabar relato"); await f.settle(); const failing = f.state.recorders[1]!; failing.onerror!(); failing.onstop!();
  assert.equal(f.timers.size, 0); assert.ok(f.state.streams[1]!.stops > 0);
  assert.match(text(f.render()), /No se pudo grabar/); assert.equal(elements(f.render(), "audio")[0]!.props.src, previousAudio); f.unmount();
});

test("losing the microphone preserves earlier files or makes the first partial recording available for review", async () => {
  for (const [bytes, hasPrevious] of [[0, true], [27, true], [27, false]] as const) {
    const f = fixture();
    if (hasPrevious) f.chooseFile(new File(["audio anterior"], "anterior.wav", { type: "audio/wav" }));
    const previousUrl = elements(f.render(), "audio")[0]?.props.src;
    f.changeText("Tareas que ya revisó el capataz.");
    f.click("Grabar relato"); await f.settle();
    const recorder = f.state.recorders[0]!;
    // When the last input track ends, MediaRecorder fires final data and stop without an error event.
    recorder.state = "inactive"; recorder.emit(bytes); recorder.onstop!();
    assert.match(text(f.render()), /Se interrumpió el micrófono/);
    assert.equal(f.timers.size, 0); assert.ok(f.state.streams[0]!.stops > 0);
    assert.equal(f.state.pending.at(-1), false); assert.equal(f.state.calls.length, 0);
    assert.equal(elements(f.render(), "AutoGrowTextarea")[0]!.props.value, "Tareas que ya revisó el capataz.");
    if (!hasPrevious) {
      assert.match(text(f.render()), /audio parcial/);
      assert.notEqual(elements(f.render(), "audio")[0]!.props.src, previousUrl);
      f.click("Transcribir audio"); await f.settle();
      assert.equal((f.state.calls[0]!.get("file") as File).size, bytes);
    } else {
      assert.equal(elements(f.render(), "audio")[0]!.props.src, previousUrl);
    }
    f.unmount();
  }
});

test("changing the audio or retrying transcription keeps a corrected narrative until an explicit choice", async () => {
  const f = fixture();
  f.chooseFile(new File(["first"], "primero.wav", { type: "audio/x-wav" }));
  f.click("Transcribir audio"); await f.settle();
  assert.equal((f.state.calls[0]!.get("file") as File).type, "audio/x-wav");
  const corrected = "Tareas del frente que revisó el capataz.";
  f.changeText(corrected);
  f.chooseFile(new File(["second"], "segundo.m4a", { type: "audio/x-m4a" }));
  assert.equal(f.button("Preparar propuesta").props.disabled, true);
  f.click("Conservar mi relato");
  assert.equal(f.button("Preparar propuesta").props.disabled, false);
  f.click("Transcribir audio"); await f.settle();
  assert.equal((f.state.calls[1]!.get("file") as File).type, "audio/x-m4a");
  assert.equal(elements(f.render(), "AutoGrowTextarea")[0]!.props.value, corrected);
  assert.equal(f.button("Preparar propuesta").props.disabled, true);
  f.click("Reemplazar mi relato");
  assert.equal(elements(f.render(), "AutoGrowTextarea")[0]!.props.value, "Relato grabado para revisar.");
  assert.equal(f.button("Preparar propuesta").props.disabled, false);
  f.unmount();
});

test("a failed request or rejected attachment keeps the audio, narrative, proposal and human review available", async () => {
  const f = fixture({ respond: call => {
    if (call === 1) return Response.json({ proposal: { title: "Tareas del sector", logDate: "2026-11-27", generalNotes: "Hormigonado." } });
    throw new TypeError("Failed to fetch");
  } });
  f.changeText("Hormigonado.");
  f.click("Preparar propuesta"); await f.settle();
  const checkbox = elements(f.render(), "input")[0]!;
  (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: true } });
  f.click("Preparar propuesta"); await f.settle();
  assert.match(text(f.render()), /No se pudo conectar/);
  assert.match(text(f.render()), /2026-11-27/);
  assert.equal(f.button("Usar propuesta").props.disabled, false);
  f.chooseFile(new File(["ok"], "relato.wav", { type: "audio/wav" }));
  const audioUrl = elements(f.render(), "audio")[0]!.props.src;
  assert.equal(f.button("Usar propuesta").props.disabled, true);
  f.chooseFile(new File(["bad"], "incorrecto.txt", { type: "text/plain" }));
  assert.equal(elements(f.render(), "audio")[0]!.props.src, audioUrl);
  f.click("Transcribir audio"); await f.settle();
  assert.match(text(f.render()), /No se pudo conectar/);
  f.click("Conservar mi relato");
  assert.equal(f.button("Usar propuesta").props.disabled, false);
  f.click("Continuar manualmente");
  assert.equal(f.state.manual[0]!.narrative, "Hormigonado.");
  f.unmount();
});

test("manual continuation keeps the entire narrative until its rich notes fit", () => {
  const f = fixture();
  const narrative = "x".repeat(7995);
  f.changeText(narrative);
  f.click("Continuar manualmente");
  assert.equal(f.state.manual.length, 0);
  assert.match(text(f.render()), /Acortá el relato/);
  assert.equal(elements(f.render(), "AutoGrowTextarea")[0]!.props.value, narrative);
  f.changeText(narrative.slice(0, 7993));
  f.click("Continuar manualmente");
  assert.equal(f.state.manual[0]!.narrative.length, 7993);
  f.unmount();
});

test("overlong proposed notes can be shortened while keeping the original photo for review", async () => {
  const notes = "&".repeat(2500);
  const f = fixture({ respond: () => Response.json({ proposal: { title: "Anotaciones", generalNotes: notes } }) });
  f.chooseFile(new File(["original"], "cuaderno.png", { type: "image/png" }));
  f.click("Leer foto"); await f.settle();
  assert.equal(f.button("Usar propuesta").props.disabled, true);
  const editor = elements(f.render(), "AutoGrowTextarea")[1]!;
  assert.equal(editor.props.value, notes);
  (editor.props.onChange as (event: unknown) => void)({ target: { value: "Texto revisado." } });
  const checkbox = elements(f.render(), "input")[0]!;
  assert.equal(checkbox.props.checked, false);
  (checkbox.props.onChange as (event: unknown) => void)({ target: { checked: true } });
  assert.equal(f.button("Usar propuesta").props.disabled, false);
  assert.equal(elements(f.render(), "img").length, 1);
  f.unmount();
});
