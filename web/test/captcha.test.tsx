import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { create, act, type ReactTestRenderer } from "react-test-renderer";
import { BasketballCaptcha } from "../src/components/BasketballCaptcha.js";
import { SoccerCaptcha } from "../src/components/SoccerCaptcha.js";
import { CaptchaWidget } from "../src/components/CaptchaWidget.js";

function mountGame(t: TestContext, game: "basketball" | "soccer", fetchResponse: typeof fetch, widget = false) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(globalThis, "fetch", fetchResponse);
  const originals = new Map<string, PropertyDescriptor | undefined>();
  function global(name: string, value: unknown) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const windowEvents = new Map<string, Function>();
  const canvasEvents = new Map<string, Function>();
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  const drawn: string[] = [];
  const images: Array<{ onload?: () => void }> = [];
  const context = new Proxy({ fillText: (text: string) => drawn.push(text) }, {
    get: (target, key) => key in target ? target[key as keyof typeof target] : () => {},
    set: () => true,
  });
  const canvas = {
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: (name: string, callback: Function) => canvasEvents.set(name, callback),
    removeEventListener: (name: string) => canvasEvents.delete(name),
  };
  global("window", {
    addEventListener: (name: string, callback: Function) => windowEvents.set(name, callback),
    removeEventListener: (name: string) => windowEvents.delete(name),
  });
  global("Image", class { onload?: () => void; constructor() { images.push(this); } });
  global("ResizeObserver", class { observe() {} disconnect() {} });
  global("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; });
  global("cancelAnimationFrame", (id: number) => frames.delete(id));
  const tokens: string[] = [];
  let retries = 0;
  const common = { onSolved: (token: string) => tokens.push(token), onMissed: () => retries++ };
  const challenge = game === "basketball"
    ? { challengeId: "a".repeat(32), ballX: 100, ballY: 250, hoopX: 260, hoopY: 90 }
    : { challengeId: "b".repeat(32), ballX: 80, ballY: 100, goalX: 430, goalY: 100 };
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(widget ? <CaptchaWidget onSolved={common.onSolved} /> : game === "basketball"
      ? <BasketballCaptcha {...common} challenge={challenge as any} />
      : <SoccerCaptcha {...common} challenge={challenge as any} />,
    { createNodeMock: element => element.type === "canvas" ? canvas : {} });
  });
  act(() => images.forEach(img => img.onload?.()));
  t.after(() => {
    act(() => renderer.unmount());
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  function tick(ms: number) {
    elapsed += ms;
    t.mock.timers.tick(ms);
  }
  function shoot(duration = 250, releaseOffset = 0) {
    const vx = game === "soccer" ? 10 : (260 + 99.5 - 100) / 60;
    const vy = game === "soccer" ? 50 * 10 / 350 : (90 + 70 - 250 - 0.1 * 60 * 61) / 60;
    const release = { clientX: challenge.ballX - vx / 0.13, clientY: challenge.ballY - vy / 0.13 };
    act(() => {
      canvasEvents.get("mousedown")!({ clientX: challenge.ballX, clientY: challenge.ballY });
      windowEvents.get("mousemove")!(release);
      for (let i = 0; i < duration; i += 50) tick(Math.min(50, duration - i));
      windowEvents.get("mouseup")!({ ...release, clientX: release.clientX + releaseOffset });
      for (let step = 0; step < 400 && frames.size; step++) {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach(callback => callback(elapsed));
      }
    });
  }
  return { renderer: renderer!, tokens, drawn, shoot, tick, get retries() { return retries; } };
}

for (const game of ["basketball", "soccer"] as const) {
  test(`${game}: a rejected shot shows a retry and never displays success`, async t => {
    const view = mountGame(t, game, async () => new Response('{"error":"Verification failed"}', { status: 400 }));
    view.shoot();
    await act(async () => {});
    assert.deepEqual(view.tokens, []);
    assert.equal(view.drawn.includes(game === "basketball" ? "SCORE!" : "GOAL!"), false);
    assert.match(JSON.stringify(view.renderer.toJSON()), /Verification failed/);
    act(() => view.renderer.root.findByType("button").props.onClick());
    assert.equal(view.retries, 1);
  });

  test(`${game}: success requires a token and submits a complete trace without velocities`, async t => {
    let body: any;
    const token = "c".repeat(48);
    const view = mountGame(t, game, async (_url, init) => {
      body = JSON.parse(init!.body as string);
      return new Response(JSON.stringify({ captchaToken: token }));
    });
    view.shoot();
    await act(async () => {});
    assert.deepEqual(view.tokens, [token]);
    assert.equal("velocityX" in body, false);
    assert.equal("velocityY" in body, false);
    assert.equal(body.movements[0].t, 0);
    assert.equal(body.movements.at(-1).t, 250);
    assert.ok(body.movements.length >= 5);
    assert.ok(view.drawn.includes(game === "basketball" ? "SCORE!" : "GOAL!"));
  });
}

test("a fast flick stays playable and asks for a longer gesture", async t => {
  let requests = 0;
  const view = mountGame(t, "soccer", async () => { requests++; return new Response("{}"); });
  view.shoot(100);
  await act(async () => {});
  assert.equal(requests, 0);
  assert.match(JSON.stringify(view.renderer.toJSON()), /at least 0.2 seconds/);
});

test("release coordinates are retained when release shares a timer sample's timestamp", async t => {
  let body: any;
  const view = mountGame(t, "soccer", async (_url, init) => {
    body = JSON.parse(init!.body as string);
    return new Response(JSON.stringify({ captchaToken: "c".repeat(48) }));
  });
  view.shoot(250, 4);
  await act(async () => {});
  assert.ok(Math.abs(body.movements.at(-1).x - (80 - 10 / 0.13 + 4)) < 1e-9);
  assert.equal(body.movements.at(-1).t, 250);
  for (let i = 1; i < body.movements.length; i++) assert.ok(body.movements[i].t > body.movements[i - 1].t);
});

test("pending verification displays progress and a timeout offers retry", async t => {
  const view = mountGame(t, "soccer", async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
  }));
  view.shoot();
  assert.match(JSON.stringify(view.renderer.toJSON()), /Verifying/);
  assert.equal(view.drawn.includes("GOAL!"), false);
  await act(async () => view.tick(10_000));
  assert.match(JSON.stringify(view.renderer.toJSON()), /timed out/);
  assert.equal(view.renderer.root.findAllByType("button").length, 1);
});

test("network errors and malformed success responses offer recovery", async t => {
  for (const response of [
    async () => { throw new Error("Offline"); },
    async () => new Response("{}"),
  ]) {
    await t.test("recoverable verification error", async sub => {
      const view = mountGame(sub, "soccer", response);
      view.shoot();
      await act(async () => {});
      assert.deepEqual(view.tokens, []);
      assert.equal(view.renderer.root.findAllByType("button").length, 1);
    });
  }
});

test("the widget waits for minimum solve time and offers retry when a challenge expires", async t => {
  const view = mountGame(t, "soccer", async () => new Response(JSON.stringify({
    type: "soccer", challengeId: "b".repeat(32), ballX: 80, ballY: 100, goalX: 430, goalY: 100,
    minSolveMs: 2000, expiresInMs: 30_000,
  })), true);
  await act(async () => {});
  assert.equal(view.renderer.root.findAllByType(SoccerCaptcha).length, 0);
  await act(async () => view.tick(2000));
  assert.equal(view.renderer.root.findAllByType(SoccerCaptcha).length, 1);
  await act(async () => view.tick(28_000));
  assert.equal(view.renderer.root.findAllByType(SoccerCaptcha).length, 0);
  assert.match(JSON.stringify(view.renderer.toJSON()), /Challenge expired/);
  assert.equal(view.renderer.root.findAllByType("button").length, 1);
});

test("a hanging challenge request times out with a retry", async t => {
  const view = mountGame(t, "soccer", async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
  }), true);
  await act(async () => view.tick(10_000));
  assert.match(JSON.stringify(view.renderer.toJSON()), /Failed to load/);
  assert.equal(view.renderer.root.findAllByType("button").length, 1);
});

test("unmounting aborts pending verification and ignores a late response", async t => {
  let complete: (value: Response) => void = () => {};
  let signal: AbortSignal | undefined;
  const view = mountGame(t, "soccer", async (_url, init) => {
    signal = init!.signal as AbortSignal;
    return new Promise(resolve => { complete = resolve; });
  });
  view.shoot();
  act(() => view.renderer.unmount());
  assert.equal(signal!.aborted, true);
  await act(async () => complete(new Response(JSON.stringify({ captchaToken: "c".repeat(48) }))));
  assert.deepEqual(view.tokens, []);
});
