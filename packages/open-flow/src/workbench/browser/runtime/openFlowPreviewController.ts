import type { OpenFlowPreviewController, OpenFlowPreviewLayoutSnapshot, OpenFlowPreviewRunState, OpenFlowPreviewViewport } from './openFlowPreview.tsx'

export interface OpenFlowPreviewControllerTarget {
  setViewport(viewport: OpenFlowPreviewViewport): void
  fitView(padding?: number): void
  getLayout(): OpenFlowPreviewLayoutSnapshot | null
  setRunState(state: OpenFlowPreviewRunState | null): void
}

interface ControllerBridge {
  target: OpenFlowPreviewControllerTarget | null
  pendingRunState: OpenFlowPreviewRunState | null | undefined
}

const bridges = new WeakMap<OpenFlowPreviewController, ControllerBridge>()

/** Create a controller backed by a WeakMap bridge so OpenFlowPreview owns its public types. */
export function createOpenFlowPreviewController(): OpenFlowPreviewController {
  const bridge: ControllerBridge = { target: null, pendingRunState: undefined }
  const controller: OpenFlowPreviewController = {
    setViewport: (viewport) => bridge.target?.setViewport(viewport),
    fitView: (padding) => bridge.target?.fitView(padding),
    getLayout: () => bridge.target?.getLayout() ?? null,
    setRunState: (state) => {
      if (bridge.target) {
        bridge.target.setRunState(state)
      } else {
        bridge.pendingRunState = state
      }
    },
  }
  bridges.set(controller, bridge)
  return controller
}

/** Attach a RevisionCanvas target to a preview controller and return a detach callback. */
export function attachOpenFlowPreviewController(controller: OpenFlowPreviewController | undefined, target: OpenFlowPreviewControllerTarget): () => void {
  if (!controller) return () => {}
  const bridge = bridges.get(controller)
  if (!bridge) return () => {}
  bridge.target = target
  if (bridge.pendingRunState !== undefined) {
    const pending = bridge.pendingRunState
    bridge.pendingRunState = undefined
    target.setRunState(pending)
  }
  return () => {
    if (bridge.target === target) {
      bridge.target = null
    }
  }
}
