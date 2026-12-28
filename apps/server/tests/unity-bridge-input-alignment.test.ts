import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { UnityLiveInputEventSchema } from "@gamestudio/protocol";

const UPM_RUNTIME_DIR = path.resolve(
  import.meta.dirname,
  "../../../packages/unity-live-preview-upm/Runtime",
);

function readAllRuntimeCSharp(): string {
  const parts: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".cs")) parts.push(fs.readFileSync(full, "utf8"));
    }
  };
  walk(UPM_RUNTIME_DIR);
  return parts.join("\n");
}

const UNITY_LIVE_BRIDGE_RUNTIME_CS = readAllRuntimeCSharp();

describe("Unity Input Alignment Protocol & UPM-Ready Pluggable Input Adapters", () => {
  it("validates expanded UnityLiveInputEventSchema payloads and rejects malformed input", () => {
    const validEvents = [
      {
        type: "pointer_move",
        x: 0.25,
        y: 0.5,
        buttons: 3,
        pointerId: 1,
        pointerType: "mouse",
        modifiers: 5,
        pressure: 0.5,
      },
      {
        type: "pointer_down",
        x: 0.4,
        y: 0.6,
        button: 1,
        buttons: 2,
        pointerId: 7,
        pointerType: "touch",
        clickCount: 2,
        modifiers: 2,
        pressure: 1,
      },
      {
        type: "pointer_up",
        x: 0.4,
        y: 0.6,
        button: 2,
        buttons: 0,
        pointerId: 7,
        pointerType: "pen",
        modifiers: 0,
      },
      {
        type: "pointer_cancel",
        x: 0.1,
        y: 0.2,
        button: 0,
        pointerId: 9,
        pointerType: "touch",
        modifiers: 0,
      },
      {
        type: "pointer_enter",
        x: 0.0,
        y: 0.0,
        pointerId: 1,
        pointerType: "mouse",
        modifiers: 0,
      },
      {
        type: "pointer_leave",
        x: 1.0,
        y: 1.0,
        pointerId: 1,
        pointerType: "mouse",
        modifiers: 0,
      },
      {
        type: "wheel",
        x: 0.5,
        y: 0.5,
        deltaX: -12,
        deltaY: 120,
        deltaMode: 1,
        modifiers: 1,
      },
      {
        type: "key_down",
        code: "KeyW",
        key: "w",
        repeat: false,
        modifiers: 3,
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        metaKey: false,
      },
      {
        type: "key_up",
        code: "KeyW",
        key: "w",
        modifiers: 0,
      },
      {
        type: "text_input",
        text: "你好 Unity",
        modifiers: 0,
      },
      {
        type: "focus_change",
        focused: false,
      },
    ];

    for (const ev of validEvents) {
      expect(UnityLiveInputEventSchema.safeParse(ev).success, JSON.stringify(ev)).toBe(true);
    }

    expect(
      UnityLiveInputEventSchema.safeParse({ type: "wheel", x: 0.5, y: 0.5, deltaX: 0, deltaY: 1, deltaMode: 9 }).success,
    ).toBe(false);
    expect(
      UnityLiveInputEventSchema.safeParse({ type: "pointer_down", x: 1.5, y: 0.5, button: 0 }).success,
    ).toBe(false);
    expect(
      UnityLiveInputEventSchema.safeParse({ type: "focus_change", focused: "no" }).success,
    ).toBe(false);
    expect(
      UnityLiveInputEventSchema.safeParse({ type: "key_down", code: "", key: "a" }).success,
    ).toBe(false);
  });

  it("isolates Unity-side input stacks behind IPreviewInputAdapter with optional compile/reflection guards", () => {
    const cs = UNITY_LIVE_BRIDGE_RUNTIME_CS;

    // Extensible adapter contract & registry
    expect(cs).toContain("public interface IPreviewInputAdapter");
    expect(cs).toContain("public struct PreviewInputEvent");
    expect(cs).toContain("public sealed class PreviewInputContext");
    expect(cs).toContain("RegisterInputAdapter(IPreviewInputAdapter adapter)");
    expect(cs).toContain("UnregisterInputAdapter(string adapterId)");
    expect(cs).toContain("EnsureDefaultInputAdaptersRegistered");
    expect(cs).toContain("ResetAllInputState()");

    // Default adapters isolated cleanly
    expect(cs).toContain("class LegacySimulatedTouchInputAdapter");
    expect(cs).toContain("class NativeOsInputAdapter");
    expect(cs).toContain("class InputSystemInputAdapter");
    expect(cs).toContain("class UruiReflectionInputAdapter");
    expect(cs).toContain("class UguiEventSystemInputAdapter");
    expect(cs).toContain("#if GAMESTUDIO_HAS_UGUI");
    expect(cs).toContain("public interface IPreviewUiAdapter");
    expect(cs).toContain("public interface IPreviewRenderPipelineAdapter");
    expect(cs).toContain("RenderPipelineManager.endCameraRendering +=");
    expect(cs).toContain("_previousBackgroundBehavior");

    // Native keyboard injection guarded by EntryPointNotFoundException
    expect(cs).toContain("gs_bridge_inject_key");
    expect(cs).toContain("EntryPointNotFoundException");

    // Input System virtual devices + text + touch
    expect(cs).toContain("GameStudioVirtualMouse");
    expect(cs).toContain("GameStudioVirtualKeyboard");
    expect(cs).toContain("GameStudioVirtualTouchscreen");
    expect(cs).toContain("InputSystem.QueueTextEvent");
    expect(cs).toContain("KeyboardState");
    expect(cs).toContain("TouchState");
    expect(cs).toContain("MapDomCodeToInputSystemKey");

    // UGUI EventSystem right/middle buttons, hover, scroll, keyboard, and double-trigger guard
    expect(cs).toContain("PointerEventData.InputButton.Left");
    expect(cs).toContain("PointerEventData.InputButton.Right");
    expect(cs).toContain("PointerEventData.InputButton.Middle");
    expect(cs).toContain("scrollHandler");
    expect(cs).toContain("pointerEnterHandler");
    expect(cs).toContain("pointerExitHandler");
    expect(cs).toContain("submitHandler");
    expect(cs).toContain("cancelHandler");
    expect(cs).toContain("moveHandler");
    expect(cs).toContain("InputSystem");

    // URUI reflection adapter passes modifiers, cancel phase, pointerId, isTouch
    expect(cs).toContain("DispatchUruiPointerEvent");
    expect(cs).toContain("SendKey");
    expect(cs).toContain("SendText");
    expect(cs).toContain("pointer_cancel");
    expect(cs).toContain("focus_change");

    // Legacy multi-touch & frame transition isolation preserved
    expect(cs).toContain("ResolveLegacyTouchSimulation");
    expect(cs).toContain("TryDispatchLegacySimulatedTouch");
    expect(cs).toContain("UpdateSimulatedTouchStationary");
    expect(cs).toContain("CleanupLegacySimulatedTouch");
    expect(cs).toContain("_simMultiTouches");
  });

  it("qualifies static bridge calls, UnityEngine.TouchPhase, Unity 6 FindObjectsByType, and queues player loop on input", () => {
    const cs = UNITY_LIVE_BRIDGE_RUNTIME_CS;

    // 1. No instance reference (_owner.<StaticMethod>) calls to any static method declared on GameStudioLiveBridge
    expect(cs).not.toContain("_owner.TryGetEditorGameViewScreenRect(");
    expect(cs).toContain("GameStudioLiveBridge.TryGetEditorGameViewScreenRect(");
    const staticMethodMatches = Array.from(
      cs.matchAll(/^\s*(?:private|internal|public|protected)\s+static\s+(?:[\w<>\[\],.]+\s+)+(\w+)\s*\(/gm),
    );
    const staticNames = new Set(staticMethodMatches.map((m) => m[1]).filter(Boolean));
    expect(staticNames.has("TryGetEditorGameViewScreenRect")).toBe(true);
    for (const name of staticNames) {
      expect(cs).not.toContain(`_owner.${name}(`);
    }

    // 2. All TouchPhase references in LegacySimulatedTouchInputAdapter must be qualified to avoid CS0104 under Both input handling
    const bareTouchPhases = cs.match(/(?<!UnityEngine\.|InputSystem\.)\bTouchPhase\./g) ?? [];
    expect(bareTouchPhases).toHaveLength(0);

    // 3. Unity 6 FindObjectsByType guard in UruiReflectionInputAdapter to eliminate CS0618 warnings
    expect(cs).toContain("#if UNITY_2023_1_OR_NEWER");
    expect(cs).toContain("UnityEngine.Object.FindObjectsByType(_uruiSurfaceType, FindObjectsSortMode.None)");

    // 4. QueuePlayerLoopUpdate ticks immediately when input arrives even when _captureMode == "off"
    expect(cs).toMatch(/handledAnyInput\s*\|\|\s*_incomingInputs\.Count\s*>\s*0\s*\|\|\s*_pendingSnapshots\.Count\s*>\s*0/);
  });
});
