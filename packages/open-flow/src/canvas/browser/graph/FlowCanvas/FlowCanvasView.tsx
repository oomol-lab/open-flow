import type { IsValidConnection, OnMove, OnMoveEnd, OnNodeDrag, OnSelectionChangeFunc, Edge as RFEdge, Node as RFNode } from '@xyflow/react'
import type { ReactElement } from 'react'
import type { RFHandleName, RFNodeId } from '../../base/rfHelpers.ts'
import type { NodeStore } from '../../stores/node/node.store.ts'
import type { FlowCanvasViewPosition, FlowCanvasViewProps, ViewCallbacks } from './model.ts'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { isSameViewport } from '../../base/compare.ts'
import { toManifestHandleName, toManifestNodeId } from '../../base/rfHelpers.ts'
import { CanvasStore } from '../../stores/canvas/canvas.store.ts'
import { CommentNodeStore } from '../../stores/node/commentNode.store.ts'
import { FlowCanvas } from './FlowCanvas.tsx'
import { toViewEdge } from './model.ts'

function callbacksFromProps(props: FlowCanvasViewProps): ViewCallbacks {
  return {
    onIgnoreNodes: props.onIgnoreNodes,
    onChangeDirection: props.onChangeDirection,
    onAddNode: props.onAddNode,
    onMoveNodes: props.onMoveNodes,
    onInitialLayout: props.onInitialLayout,
    onChangeNodeContentHidden: props.onChangeNodeContentHidden,
    onChangeNodeWidth: props.onChangeNodeWidth,
    onChangeComment: props.onChangeComment,
    onConnect: props.onConnect,
    onDeleteNodes: props.onDeleteNodes,
    onDisconnect: props.onDisconnect,
    onDuplicate: props.onDuplicate,
    onCopy: props.onCopy,
    onPaste: props.onPaste,
  }
}

export function FlowCanvasView(props: FlowCanvasViewProps): ReactElement {
  const store = useMemo(
    () =>
      new CanvasStore(props.model, props.editable, props.language ?? 'en', callbacksFromProps(props), {
        autoLayout: props.autoLayout,
        interactiveMode$: props.interactiveMode$,
        defaultInteractiveMode: props.defaultInteractiveMode,
        defaultDirection: props.defaultDirection,
        defaultMiniMapExpanded: props.defaultMiniMapExpanded,
      }),
    [props.identity],
  )
  const previousStore = useRef(store)
  const previousLayoutRequest = useRef({ store, requested: props.autoLayout })
  const propsRef = useRef(props)
  const selectedEdge = useRef<string>()
  propsRef.current = props

  const lastMove = useRef<{ viewport: Parameters<OnMove>[1]; remote: boolean }>()
  const onMove = useCallback<OnMove>(
    (_, viewport) => {
      lastMove.current = { viewport, remote: store.rfCommand.remoteViewportChange }
    },
    [store],
  )
  const onMoveEnd = useCallback<OnMoveEnd>(
    (_, viewport) => {
      // React Flow defers and coalesces end events. Use the movement's source,
      // not whether an asynchronous command happens to still be running.
      const move = lastMove.current
      if (move != null && (move.remote || !isSameViewport(move.viewport, viewport))) return
      propsRef.current.onMoveViewport(viewport)
    },
    [store],
  )
  useEffect(
    () =>
      props.subscribeCanvasCommands?.((command) => {
        void store.rfCommand.executeRemote(command).catch((error) => console.error('Failed to execute canvas command.', error))
      }),
    [store, props.subscribeCanvasCommands],
  )
  const onNodeDragStop = useCallback<OnNodeDrag<RFNode<any>>>(
    (_, node, nodes) => {
      const moved = nodes.length > 0 ? nodes : [node]
      propsRef.current.onMoveNodes(
        Object.fromEntries(
          moved.flatMap((item) => {
            const nodeStore = item.data?.store as NodeStore | CommentNodeStore | undefined
            return nodeStore == null ? [] : [[nodeStore.nodeId, item.position]]
          }),
        ),
      )
    },
    [store],
  )
  const onSelectionChange = useCallback<OnSelectionChangeFunc<RFNode<any>, RFEdge<any>>>(
    ({ edges, nodes }) => {
      // React Flow effects can report a snapshot from before the latest controlled selection.
      const selectedNodes = store.$.rfNodes.value.filter((node) => node.selected)
      if (nodes.length != selectedNodes.length || nodes.some((node) => !selectedNodes.some((selected) => selected.data?.store === node.data?.store))) return
      const nodeIds = nodes.flatMap((node) => {
        const nodeStore = node.data?.store as NodeStore | CommentNodeStore | undefined
        return nodeStore == null ? [] : [nodeStore.nodeId]
      })
      const connection = edges[0]?.data?.store?.connection
      const edge = connection == null ? undefined : toViewEdge(connection.source, connection.sourceHandle, connection.target, connection.targetHandle)
      const selected = new Set(propsRef.current.selectedNodeIds)
      const selectionChanged = nodeIds.length != selected.size || nodeIds.some((nodeId) => !selected.has(nodeId))
      const edgeChanged = selectedEdge.current != edge?.id
      selectedEdge.current = edge?.id
      if (selectionChanged || edgeChanged) propsRef.current.onSelectionChange(nodeIds, edge)
    },
    [store],
  )
  const isValidConnection = useCallback<IsValidConnection<RFEdge<any>>>((edge) => {
    if (edge.sourceHandle == null || edge.targetHandle == null) return true
    return (
      propsRef.current.isValidConnection?.({
        source: toManifestNodeId(edge.source as RFNodeId),
        sourceHandle: toManifestHandleName(edge.sourceHandle as RFHandleName),
        target: toManifestNodeId(edge.target as RFNodeId),
        targetHandle: toManifestHandleName(edge.targetHandle as RFHandleName),
      }) ?? true
    )
  }, [])
  const onDropAddItem = useCallback((itemId: string, position: FlowCanvasViewPosition) => store.addNode(itemId, position), [store])

  useEffect(() => {
    const previous = previousStore.current
    previousStore.current = store
    if (previous !== store) previous.dispose()
    propsRef.current.onCanvasStore?.(store)
    return () => {
      store.cancelPendingDeletions()
      propsRef.current.onCanvasStore?.(null)
    }
  }, [store])
  useLayoutEffect(() => store.setCallbacks(callbacksFromProps(props)))
  useLayoutEffect(() => {
    store.reconcile(props.model, props.editable, props.language ?? 'en', props.selectedNodeIds, props.ignoredNodeIds)
  }, [store, props.editable, props.language, props.model, props.selectedNodeIds, props.ignoredNodeIds])
  useLayoutEffect(() => {
    const previous = previousLayoutRequest.current
    previousLayoutRequest.current = { store, requested: props.autoLayout }
    if (previous.store === store && !previous.requested && props.autoLayout) store.requestLayout()
  }, [store, props.autoLayout])
  useEffect(() => {
    if (props.focusNodeRequest != null) {
      const reducedMotion =
        typeof window != 'undefined' && typeof window.matchMedia == 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      store.focusNode(props.focusNodeRequest.nodeId, reducedMotion ? 0 : 150)
    }
  }, [store, props.focusNodeRequest])

  const selectionIds = (): string[] => store.$.rfNodes.value.flatMap((node) => (node.selected && node.data?.store ? [node.data.store.nodeId] : []))

  return (
    <FlowCanvas
      annotationContext={props.annotationContext}
      cornerTools={props.cornerTools}
      cornerLeading={props.cornerLeading}
      topLeftTools={props.topLeftTools}
      bottomRightTools={props.bottomRightTools}
      toolbar={props.toolbar}
      addItemRequest={props.addItemRequest}
      onRequestAddNode={props.onRequestAddNode}
      addNodeRequest={props.addNodeRequest}
      className={props.className}
      dark={props.dark ?? false}
      dottedBackground={props.dottedBackground}
      showControls={props.showControls}
      fitView={props.fitView ?? false}
      nodesDraggable={props.nodesDraggable ?? props.editable}
      flowCanvasStore={store}
      isValidConnection={isValidConnection}
      key={props.identity}
      layoutMotion={props.layoutMotion}
      onMove={onMove}
      onMoveEnd={onMoveEnd}
      onNodeDragStop={onNodeDragStop}
      onDropAddItem={onDropAddItem}
      onSelectionChange={onSelectionChange}
      onActivateSelection={() => propsRef.current.onActivateSelection?.(selectionIds())}
      onSelectionStart={props.onSelectionStart}
      onSelectionEnd={() => propsRef.current.onSelectionEnd?.(selectionIds())}
      onInspectSelection={props.onInspectSelection}
      inspectorOpen={props.inspectorOpen}
    />
  )
}
