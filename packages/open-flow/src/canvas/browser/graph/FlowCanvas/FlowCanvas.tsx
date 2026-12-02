import type { IsValidConnection, OnMove, OnMoveEnd, OnNodeDrag, OnSelectionChangeFunc, Edge as RFEdge, Node as RFNode } from '@xyflow/react'
import type { CanvasStore } from '../../stores/canvas/canvas.store.ts'
import type { ReactFlowContainerProps } from '../ReactFlowContainer/ReactFlowContainer.tsx'
import type { FlowCanvasViewProps } from './model.ts'

import { useEffect } from 'react'
import { useVal } from 'use-value-enhancer'
import { NodeMiniMapProvider } from '../../components/minimap.tsx'
import { CanvasAnnotationContext } from '../annotations.tsx'
import { CanvasStoreProvider } from '../CanvasStoreContext.tsx'
import { EDGE_TYPES, NODE_TYPES } from '../constants.tsx'
import { fitViewOptions } from '../FlowCanvas/constants.ts'
import { InspectSelectionContext } from '../inspectSelection.tsx'
import { ReactFlowContainer } from '../ReactFlowContainer/ReactFlowContainer.tsx'

export interface FlowCanvasProps {
  annotationContext?: FlowCanvasViewProps['annotationContext']
  onActivateSelection?: () => void
  onSelectionStart?: () => void
  onSelectionEnd?: () => void
  onInspectSelection?: () => void
  inspectorOpen?: boolean
  onRequestAddNode?: FlowCanvasViewProps['onRequestAddNode']
  cornerTools?: React.ReactNode
  cornerLeading?: React.ReactNode
  topLeftTools?: React.ReactNode
  bottomRightTools?: React.ReactNode
  toolbar?: React.ReactNode
  flowCanvasStore: CanvasStore
  dark: boolean
  dottedBackground?: boolean
  showControls?: boolean
  nodesDraggable?: boolean
  fitView?: boolean
  layoutMotion?: boolean
  className?: string
  addNodeRequest?: ReactFlowContainerProps['addNodeRequest']
  addItemRequest?: ReactFlowContainerProps['addItemRequest']
  onInit?: ReactFlowContainerProps['onInit']
  onMove?: OnMove
  onMoveEnd?: OnMoveEnd
  onNodeDragStop?: OnNodeDrag<RFNode<any>>
  onSelectionChange?: OnSelectionChangeFunc<RFNode<any>, RFEdge<any>>
  isValidConnection?: IsValidConnection<RFEdge<any>>
  onDropAddItem?: ReactFlowContainerProps['onDropAddItem']
}

export const FlowCanvas: React.FC<FlowCanvasProps> = ({
  flowCanvasStore,
  annotationContext,
  onActivateSelection,
  onSelectionStart,
  onSelectionEnd,
  onInspectSelection,
  inspectorOpen = false,
  onRequestAddNode,
  cornerTools,
  cornerLeading,
  topLeftTools,
  bottomRightTools,
  toolbar,
  dark,
  dottedBackground,
  showControls,
  fitView,
  nodesDraggable,
  layoutMotion,
  className,
  addNodeRequest,
  addItemRequest,
  onInit,
  onMove,
  onMoveEnd,
  onNodeDragStop,
  onSelectionChange,
  isValidConnection,
  onDropAddItem,
}) => {
  const editable = useVal(flowCanvasStore.$.editable)
  const direction = useVal(flowCanvasStore.$.direction)
  const layoutRequest = useVal(flowCanvasStore.layoutRequest)
  const changingDirection = useVal(flowCanvasStore.$.changingDirection)
  const nodeMiniMapPhase = useVal(flowCanvasStore.$.nodeMiniMapPhase)

  useEffect(flowCanvasStore.setupForceDelete, [])

  return (
    <CanvasAnnotationContext.Provider value={annotationContext}>
      <InspectSelectionContext.Provider value={{ onInspect: onInspectSelection, expanded: inspectorOpen }}>
        <CanvasStoreProvider value={flowCanvasStore} dark={dark}>
          <NodeMiniMapProvider value={nodeMiniMapPhase}>
            <ReactFlowContainer
              cornerTools={cornerTools}
              cornerLeading={cornerLeading}
              topLeftTools={topLeftTools}
              bottomRightTools={bottomRightTools}
              toolbar={toolbar}
              editable={editable}
              direction={direction}
              changingDirection={changingDirection}
              onChangeDirection={flowCanvasStore.canChangeDirection ? flowCanvasStore.changeDirection : undefined}
              nodesDraggable={nodesDraggable ?? editable}
              className={className}
              i18n={flowCanvasStore.i18n}
              dark={dark}
              dottedBackground={dottedBackground ?? editable}
              showControls={showControls}
              fitView={fitView ?? !editable}
              fitViewOptions={fitViewOptions}
              layoutMotion={layoutMotion}
              layoutRequest={layoutRequest}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              miniMapExpanded$={flowCanvasStore.$$.miniMapExpanded}
              interactiveMode$={flowCanvasStore.$$.interactiveMode}
              nodes$={flowCanvasStore.$.rfNodes}
              edges$={flowCanvasStore.$.rfEdges}
              connectionRoutes$={flowCanvasStore.exportRoutes}
              viewport$={flowCanvasStore.$$.viewport}
              onRequestAddNode={onRequestAddNode}
              onNodeHoverChange={(id) => flowCanvasStore.$$.hoveredNodeId.set(id)}
              onEdgeHoverChange={(id) => flowCanvasStore.$$.hoveredEdgeId.set(id)}
              addNodeRequest={addNodeRequest}
              addItemRequest={addItemRequest}
              onAddNode={flowCanvasStore.onAddNode}
              onBeforeDelete={flowCanvasStore.onBeforeDelete}
              onNodesChange={flowCanvasStore.handleNodesChange}
              onEdgesChange={flowCanvasStore.handleEdgesChange}
              onConnect={flowCanvasStore.onRFConnect}
              onMove={onMove}
              onMoveEnd={onMoveEnd}
              onNodeDragStop={onNodeDragStop}
              onSelectionChange={onSelectionChange}
              onActivateSelection={onActivateSelection}
              onInspectSelection={onInspectSelection}
              onSelectionStart={onSelectionStart}
              onSelectionEnd={onSelectionEnd}
              isValidConnection={isValidConnection}
              onDropAddItem={onDropAddItem}
              onRelayout={editable ? flowCanvasStore.onRelayout : undefined}
              onLayoutMeasured={flowCanvasStore.completeLayout}
              onInstance={flowCanvasStore.rfCommand.onRFInstance}
              onInit={(instance) => {
                flowCanvasStore.onInit()
                onInit?.(instance)
              }}
              onCopy={flowCanvasStore.onCopy}
              onPaste={flowCanvasStore.onPaste}
              waitNode={flowCanvasStore.waitNode}
              duplicateNodes={flowCanvasStore.duplicateNodes}
            ></ReactFlowContainer>
          </NodeMiniMapProvider>
        </CanvasStoreProvider>
      </InspectSelectionContext.Provider>
    </CanvasAnnotationContext.Provider>
  )
}
