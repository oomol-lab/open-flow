import type { ReactNode } from 'react'
import type { CanvasDirection } from '../../../common/direction.ts'
import type { InteractiveMode } from '../../../common/interactiveMode.ts'
export type { CanvasDirection } from '../../../common/direction.ts'
import type { Val } from 'value-enhancer'
import type { GroupDividerDef } from '../../../../schema/index.ts'
import type { CanvasCommandSubscriber } from '../../../common/commands.ts'
import type { CanvasAnnotationContext } from '../annotations.tsx'

export interface FlowCanvasViewSource {
  readonly nodeId: string
  readonly output: string
}

export interface FlowCanvasViewInput {
  readonly defaultValue?: unknown
  readonly description?: string
  readonly handle: string
  readonly jsonSchema?: unknown
  readonly nullable?: boolean
  readonly sources?: readonly FlowCanvasViewSource[]
  readonly value?: unknown
}

export interface FlowCanvasViewOutput {
  readonly description?: string
  readonly handle: string
  readonly jsonSchema?: unknown
  readonly nullable?: boolean
}

export interface FlowCanvasViewValue extends FlowCanvasViewOutput {
  readonly value?: unknown
}

export type FlowCanvasViewConditionOperator =
  | '!='
  | '<'
  | '<='
  | '=='
  | '>'
  | '>='
  | 'contains'
  | 'ends with'
  | 'has key'
  | 'has value'
  | 'is empty'
  | 'is false'
  | 'is not empty'
  | 'is not null'
  | 'is null'
  | 'is true'
  | 'not contains'
  | 'not has key'
  | 'not has value'
  | 'starts with'

export type FlowCanvasViewConditionOperand =
  | string
  | { readonly kind: 'environment'; readonly label: string }
  | { readonly icon?: string; readonly kind: 'node'; readonly label: string }

export interface FlowCanvasViewConditionCase {
  readonly description?: string
  readonly groups: readonly {
    readonly expressions: readonly {
      readonly left: FlowCanvasViewConditionOperand
      readonly operator: FlowCanvasViewConditionOperator
      readonly right?: FlowCanvasViewConditionOperand
    }[]
  }[]
  readonly output: string
}

export interface FlowCanvasViewNodeRun {
  readonly runId?: string
  readonly startedAt?: string
  readonly finishedAt?: string
  readonly outputs?: unknown
  readonly releasedHandles?: readonly string[]
  readonly error?: unknown
  readonly logs?: readonly { readonly message: string; readonly level: string; readonly time: string }[]
  readonly artifacts?: readonly unknown[]
  readonly progress?: number
  readonly status: 'handled' | 'error' | 'idle' | 'running' | 'success' | 'waiting'
  readonly successCount?: number
}

export interface FlowCanvasViewPosition {
  readonly x: number
  readonly y: number
}

export interface FlowCanvasViewViewport extends FlowCanvasViewPosition {
  readonly zoom: number
}

interface FlowCanvasViewNodeBase {
  readonly contentHidden?: boolean
  readonly description?: string
  readonly diagnostics?: number
  /** Node-type artwork used when the primary icon cannot be loaded or embedded. */
  readonly fallbackIcon?: string
  readonly icon?: string
  readonly id: string
  readonly inputs: readonly (FlowCanvasViewInput | GroupDividerDef)[]
  readonly outputs: readonly (FlowCanvasViewOutput | GroupDividerDef)[]
  readonly position: FlowCanvasViewPosition
  readonly run?: FlowCanvasViewNodeRun
  readonly title: string
}

export interface FlowCanvasViewTaskNode extends FlowCanvasViewNodeBase {
  readonly actionSummary?: {
    readonly count: number
    readonly providers: readonly { readonly id: string; readonly icon: string; readonly label: string }[]
  }
  readonly additionalInputs?: readonly FlowCanvasViewInput[]
  readonly connectionDeferred?: boolean
  readonly connectionRequired?: boolean
  readonly executorName?: string
  readonly kind: 'task'
  readonly reference: string
}

export interface FlowCanvasViewConditionNode extends FlowCanvasViewNodeBase {
  /** Preferred card width in vertical layouts; horizontal layouts ignore it. */
  readonly verticalWidth?: number
  readonly matchMode: 'first' | 'all'
  readonly cases: readonly FlowCanvasViewConditionCase[]
  readonly defaultOutput: 'otherwise'
  readonly kind: 'condition'
}

export interface FlowCanvasViewValueNode extends FlowCanvasViewNodeBase {
  readonly kind: 'value'
  readonly values: readonly FlowCanvasViewValue[]
}

export type FlowCanvasViewTriggerSchedule =
  | {
      readonly expression: string
      readonly timezone: string
      readonly type: 'cron'
    }
  | {
      readonly type: 'every'
      readonly unit: 'day' | 'hour' | 'minute' | 'month' | 'week'
      readonly value: number
    }

export interface FlowCanvasViewTriggerPresentation {
  readonly kind: 'error' | 'cron' | 'integration' | 'manual' | 'start' | 'poll' | 'webhook'
  readonly schedules: readonly FlowCanvasViewTriggerSchedule[]
  readonly source?: string
}

export interface FlowCanvasViewTriggerNode extends FlowCanvasViewNodeBase {
  readonly connectionRequired?: boolean
  readonly kind: 'trigger'
  readonly presentation?: FlowCanvasViewTriggerPresentation
}

export interface FlowCanvasViewCommentNode {
  readonly contentHidden?: boolean
  readonly content: string
  readonly id: string
  readonly kind: 'comment'
  readonly position: FlowCanvasViewPosition
  readonly title: string
}

export type FlowCanvasViewNode =
  | (FlowCanvasViewNodeBase & { readonly kind: 'delay'; readonly duration: string })
  | (FlowCanvasViewNodeBase & { readonly kind: 'outputs' | 'webhook-response' })
  | FlowCanvasViewCommentNode
  | FlowCanvasViewConditionNode
  | FlowCanvasViewTaskNode
  | FlowCanvasViewTriggerNode
  | FlowCanvasViewValueNode
  | (FlowCanvasViewNodeBase & {
      readonly kind: 'approval' | 'wait'
      readonly notice?: { readonly icon?: string; readonly text: string }
    })

export type FlowCanvasViewSemanticNode = Exclude<FlowCanvasViewNode, FlowCanvasViewCommentNode>

export interface FlowCanvasViewModel {
  readonly direction?: CanvasDirection
  readonly edges: readonly FlowCanvasViewEdge[]
  readonly nodes: readonly FlowCanvasViewNode[]
  readonly runStatus?: 'idle' | 'running'
  readonly viewport: FlowCanvasViewViewport
}

export interface FlowCanvasViewLayout {
  readonly direction: CanvasDirection
  readonly positions: Readonly<Record<string, FlowCanvasViewPosition>>
}

export interface FlowCanvasViewEdge {
  readonly id: string
  readonly source: string
  readonly sourceHandle: string
  readonly target: string
  readonly targetHandle: string
}

export interface FlowCanvasViewProps {
  readonly annotationContext?: CanvasAnnotationContext
  readonly onRequestAddNode?: (request: {
    readonly position: FlowCanvasViewPosition
    readonly screenPosition: FlowCanvasViewPosition
    readonly connectionDirection?: 'upstream' | 'downstream'
    readonly connection?: (nodeId: string) => Omit<FlowCanvasViewEdge, 'id'>
  }) => void
  readonly ignoredNodeIds: readonly string[]
  readonly onIgnoreNodes?: (nodeIds: readonly string[], ignored: boolean) => void
  readonly cornerTools?: ReactNode
  readonly cornerLeading?: ReactNode
  readonly topLeftTools?: ReactNode
  readonly bottomRightTools?: ReactNode
  readonly toolbar?: ReactNode
  readonly addNodeRequest?: {
    readonly onComplete?: () => void
    readonly position: FlowCanvasViewPosition
    readonly screenPosition?: FlowCanvasViewPosition
  }
  readonly addItemRequest?: {
    readonly itemId: string
    readonly onComplete?: (nodeId: string | undefined) => void
    readonly position: FlowCanvasViewPosition
    readonly screenPosition?: FlowCanvasViewPosition
  }
  readonly autoLayout?: boolean
  readonly className?: string
  readonly dark?: boolean
  /** Initial direction change, including measured layout. Requires onChangeDirection. */
  readonly defaultDirection?: CanvasDirection
  /** Initial local interaction mode. Ignored when interactiveMode$ is supplied. Defaults to touchpad. */
  readonly defaultInteractiveMode?: InteractiveMode
  /** Initial mini map expansion. Defaults to collapsed. */
  readonly defaultMiniMapExpanded?: boolean
  /** Defaults to editable; read-only consumers can opt into the canvas grid. */
  readonly dottedBackground?: boolean
  readonly editable: boolean
  /** Allows session-local movement independently of content editing. Defaults to editable. */
  readonly nodesDraggable?: boolean
  readonly fitView?: boolean
  readonly subscribeCanvasCommands?: CanvasCommandSubscriber
  readonly focusNodeRequest?: {
    readonly nodeId: string
    readonly requestId: number
  }
  readonly identity: string
  /** A host-owned setting shared by canvases; standalone canvases use their local default. */
  readonly interactiveMode$?: Val<InteractiveMode>
  readonly isValidConnection?: (edge: Omit<FlowCanvasViewEdge, 'id'>) => boolean
  readonly language?: string
  readonly layoutMotion?: boolean
  readonly model: FlowCanvasViewModel
  readonly onAddNode?: (
    itemId: string,
    position: FlowCanvasViewPosition,
    connection?: (nodeId: string) => Omit<FlowCanvasViewEdge, 'id'>,
  ) => Promise<string | undefined> | string | undefined
  readonly onConnect?: (edge: Omit<FlowCanvasViewEdge, 'id'>) => void
  readonly onChangeNodeContentHidden?: (nodeId: string, hidden: boolean) => void
  readonly onChangeNodeWidth?: (nodeId: string, width: number | undefined, position?: FlowCanvasViewPosition) => Promise<boolean> | boolean
  readonly onChangeComment?: (nodeId: string, value: { readonly content: string; readonly title: string }) => void
  readonly onDeleteNodes?: (nodeIds: readonly string[]) => void
  readonly onDisconnect?: (edge: FlowCanvasViewEdge) => void
  readonly onDuplicate?: (nodeIds: readonly string[], offset?: FlowCanvasViewPosition, positions?: Readonly<Record<string, FlowCanvasViewPosition>>) => void
  /** Apply direction and its measured layout together. Also enables session-local layout in read-only views. */
  readonly onChangeDirection?: (direction: CanvasDirection, positions: Readonly<Record<string, FlowCanvasViewPosition>>) => Promise<boolean> | boolean
  readonly onMoveNodes: (positions: Readonly<Record<string, FlowCanvasViewPosition>>) => void
  /** Resolves an automatic layout request. Undefined means node measurement exhausted its retries. */
  readonly onInitialLayout?: (layout: FlowCanvasViewLayout | undefined) => void
  readonly onMoveViewport: (viewport: FlowCanvasViewViewport) => void
  readonly onCopy?: (nodeIds: readonly string[]) => void
  readonly onPaste?: (position?: FlowCanvasViewPosition) => void
  readonly onSelectionChange: (nodeIds: readonly string[], edge: FlowCanvasViewEdge | undefined) => void
  /** Explicit activation also fires when clicking an already selected node. */
  readonly onActivateSelection?: (nodeIds: readonly string[]) => void
  readonly onSelectionStart?: () => void
  /** Includes the final canvas selection, even before selection effects have run. */
  readonly onSelectionEnd?: (nodeIds: readonly string[]) => void
  /** Omit to hide the node and multi-selection toolbar entry. */
  readonly onInspectSelection?: () => void
  /** Whether the selection property panel is open. */
  readonly inspectorOpen?: boolean
  readonly showControls?: boolean
  readonly onCanvasStore?: (store: import('../../stores/canvas/canvas.store.ts').CanvasStore | null) => void
  readonly selectedNodeIds: readonly string[]
}

export interface ViewCallbacks {
  readonly onIgnoreNodes?: FlowCanvasViewProps['onIgnoreNodes']
  readonly onChangeDirection?: FlowCanvasViewProps['onChangeDirection']
  readonly onMoveNodes: FlowCanvasViewProps['onMoveNodes']
  readonly onInitialLayout?: FlowCanvasViewProps['onInitialLayout']
  readonly onAddNode?: FlowCanvasViewProps['onAddNode']
  readonly onConnect?: FlowCanvasViewProps['onConnect']
  readonly onChangeNodeContentHidden?: FlowCanvasViewProps['onChangeNodeContentHidden']
  readonly onChangeNodeWidth?: FlowCanvasViewProps['onChangeNodeWidth']
  readonly onChangeComment: FlowCanvasViewProps['onChangeComment']
  readonly onDeleteNodes?: FlowCanvasViewProps['onDeleteNodes']
  readonly onDisconnect?: FlowCanvasViewProps['onDisconnect']
  readonly onDuplicate?: FlowCanvasViewProps['onDuplicate']
  readonly onCopy?: FlowCanvasViewProps['onCopy']
  readonly onPaste?: FlowCanvasViewProps['onPaste']
}

export function toViewEdge(source: string, sourceHandle: string, target: string, targetHandle: string): FlowCanvasViewEdge {
  return {
    id: JSON.stringify([source, sourceHandle, target, targetHandle]),
    source,
    sourceHandle,
    target,
    targetHandle,
  }
}
