import type { ChangeOperation, FlowDocument, JsonValue, RevisionContent } from './change.ts'

import { dequal } from 'dequal/lite'
import { z } from 'zod'
import { connectorProxyExecutorSchema } from '../../connector/common/proxy.ts'
import { limitDecisionTask } from '../../decision/common/decision.ts'
import { assertHttpAuthBindings } from '../../http/common/authBindings.ts'
import { isHttpHost, maxHttpHosts } from '../../http/common/hosts.ts'
import { httpRequestExecutorSchema } from '../../http/common/httpRequest.ts'
import { skipDuplicatesExecutorSchema } from '../../state/common/state.ts'
import { webhookFormLimits } from '../../trigger/common/webhookForm.ts'
import { declaredFlowFeatures, flowFeaturesModelVersion, isKnownFlowFeature, UnsupportedFlowFeaturesError } from './features.ts'
import { checkJsonDepth } from './json.ts'
import { retryConfigurationSchema } from './retry.ts'
import { triggerScheduleSchema } from './triggerScheduleSchema.ts'
import { waitAutoContinueDraftSchema, waitAutoContinueSchema } from './wait.ts'
import { webhookMethods } from './webhookMethod.ts'
import { webhookResponseTimeout } from './webhookResponse.ts'

export const currentFlowModelVersion = 16
export const defaultAgentModel = 'deepseek-flash'

export function resolveAgentModel(model: string | undefined): string {
  const trimmed = model?.trim()
  return trimmed ? trimmed : defaultAgentModel
}
const text = z.string()
const actionConnection = text.describe(
  'Account selection: omit while unconfigured; use an account ID to select it; use "" to explicitly defer configuration. Deferred Actions fail if called; deferred Agent tools are excluded from the callable tool set. Not supported by Triggers.',
)
const json = z.json()
const strings = z.array(text)
const port = z.object({ description: text.optional(), jsonSchema: json, nullable: z.boolean(), handle: text })
const workflowInputDefs = z.array(port.strict())
const input = port.extend({ value: json.optional() })
const group = z.object({ collapsed: z.boolean().optional(), group: text })
const nodeSource = z.object({ kind: z.literal('node'), nodeId: text, output: text, system: z.literal(true).optional(), field: text.optional() })
const source = z.union([nodeSource, z.object({ kind: z.literal('binding'), bindingId: text })])
const fixedInput = z.union([z.object({ kind: z.literal('unset') }), z.object({ kind: z.literal('value'), value: json })])
const mapping = z.union([fixedInput, z.object({ kind: z.literal('sources'), sources: z.array(source) })])
const inputs = z.record(text, mapping)
const ports = { inputs: z.array(z.union([input, group])), outputs: z.array(z.union([port, group])) }
const legacyCapability = z.strictObject({
  kind: z.literal('connector'),
  action: text,
  connectionId: text.optional(),
  connections: z.array(z.strictObject({ connectionId: text, alias: text.optional() })),
})
export const connectorCapabilitySchema = z.union([
  legacyCapability,
  z.strictObject({ kind: z.literal('connector'), mode: z.literal('shared') }),
  z.strictObject({
    kind: z.literal('connector'),
    mode: z.literal('independent'),
    actions: z.array(z.strictObject({ action: text, connectionId: actionConnection.optional() })),
  }),
  z.strictObject({
    kind: z.literal('connector'),
    actionHints: z.array(text).optional(),
    connectionHints: z.array(z.strictObject({ action: text, connectionId: text, alias: text.optional() })).optional(),
  }),
])
export const workflowCapabilitySchema = z.strictObject({
  kind: z.literal('workflow'),
  name: text,
  flowId: text,
  revisionId: text,
  inputs: z.array(port),
  outputs: z.array(port).nullable(),
})
export const httpCapabilitySchema = z.strictObject({
  kind: z.literal('http'),
  hosts: z
    .array(text.refine(isHttpHost, 'Use a lowercase host name or IPv4 address, optionally prefixed by "*." for subdomains.'))
    .min(1)
    .max(maxHttpHosts)
    .describe('Hosts Code may call with context.fetch. "*.example.com" matches subdomains only.'),
})
const capability = z.union([connectorCapabilitySchema, workflowCapabilitySchema, httpCapabilitySchema])
const inline = z.object({ ...ports, name: text, moduleId: text, capabilities: z.array(capability).optional() })
const agentValue = z.union([z.object({ kind: z.literal('value'), value: json }), z.object({ kind: z.literal('input'), input: text })])
const agentInput = z.union([agentValue, z.object({ kind: z.literal('model') })])
export const agentToolFields = {
  id: text,
  name: text,
  description: text,
  approval: z.boolean(),
  inputs: z.array(input.extend({ source: agentInput })),
}
export const connectorAgentToolSchema = z.object({
  ...agentToolFields,
  kind: z.literal('connector').optional(),
  action: text,
  connectionId: actionConnection.optional(),
})
export const workflowAgentToolSchema = workflowCapabilitySchema.extend(agentToolFields)
const decisionQuestion = z.discriminatedUnion('type', [
  z.strictObject({
    name: text,
    instructions: text,
    type: z.literal('noul'),
    criteria: z.strictObject({ true: text.optional(), false: text.optional() }).optional(),
  }),
  z.strictObject({ name: text, instructions: text, type: z.literal('choice'), criteria: z.array(z.strictObject({ name: text, description: text })) }),
  z.strictObject({ name: text, instructions: text, type: z.literal('score'), criteria: strings }),
])
const managedFields = z.object({
  ...ports,
  name: text,
  executor: z.union([
    z.object({ kind: z.literal('connector'), action: text, connectionId: actionConnection.optional(), outputMode: z.literal('value').optional() }),
    z.object({
      kind: z.literal('openapi'),
      sourceUrl: text,
      method: text,
      path: text,
      serverUrl: text,
      document: json,
      auth: z.array(z.object({ id: text, type: z.enum(['bearer', 'basic', 'apiKey']), name: text.optional(), in: z.enum(['header', 'query']).optional() })),
    }),
    z.strictObject({ kind: z.literal('decision'), questions: z.array(decisionQuestion) }),
    z.object({ kind: z.literal('llm'), mode: z.enum(['chat', 'json']) }),
    z.object({
      kind: z.literal('agent'),
      code: z.boolean().optional(),
      model: text.default(defaultAgentModel),
      prompt: text,
      maxRounds: z.number(),
      tools: z.array(z.union([workflowAgentToolSchema, connectorAgentToolSchema])),
      notification: z
        .object({
          action: text,
          connectionId: actionConnection.optional(),
          inputDefinitions: z.array(input),
          messageHandle: text,
          inputs: z.record(text, agentValue),
        })
        .optional(),
    }),
    z.strictObject({ kind: z.literal('workflow'), flowId: text, revisionId: text }),
    httpRequestExecutorSchema,
    skipDuplicatesExecutorSchema,
    connectorProxyExecutorSchema,
  ]),
})

const managed = managedFields.transform(limitDecisionTask)
const operand = z.union([
  z.object({ kind: z.literal('value'), value: json.optional(), jsonSchema: json.optional() }),
  z.object({ kind: z.literal('source'), source }),
])
const condition = {
  matchMode: z.enum(['first', 'all']),
  cases: z.array(
    z.object({
      description: text.optional(),
      output: text,
      groups: z.array(
        z.object({
          expressions: z.array(
            z.object({
              left: operand,
              operator: z.enum([
                '!=',
                '<',
                '<=',
                '==',
                '>',
                '>=',
                'contains',
                'endsWith',
                'hasKey',
                'hasValue',
                'isEmpty',
                'isFalse',
                'isNotEmpty',
                'isNotNull',
                'isNull',
                'isTrue',
                'notContains',
                'notHasKey',
                'notHasValue',
                'startsWith',
              ]),
              right: operand.optional(),
            }),
          ),
        }),
      ),
    }),
  ),
}
const wait = {
  inputDefinitions: z.array(input),
  prompt: text,
}
const bindingSource = z.strictObject({ kind: z.literal('binding'), bindingId: text })
const webhookOptions = z.object({
  allowedMethods: z.never().optional(),
  allowedOrigins: strings.optional(),
  authentication: z
    .discriminatedUnion('type', [
      z.strictObject({ type: z.literal('bearer'), secret: bindingSource }),
      z.strictObject({ type: z.literal('header'), name: text, secret: bindingSource }),
    ])
    .optional(),
  bodyMode: z.enum(['any', 'fields']).optional(),
  form: z
    .strictObject({
      description: z.string().max(webhookFormLimits.description).optional(),
      submitLabel: z.string().max(webhookFormLimits.label).optional(),
      successMessage: z.string().max(webhookFormLimits.description).optional(),
      title: z.string().max(webhookFormLimits.label).optional(),
    })
    .optional(),
  noResponseBody: z.never().optional(),
  responseBody: z
    .discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('workflow-outputs'),
        bodyFormat: z.literal('artifact').optional(),
        output: text.optional(),
        timeoutMs: z.number().int().min(webhookResponseTimeout.minMs).max(webhookResponseTimeout.maxMs).optional(),
      }),
      z.strictObject({
        kind: z.literal('webhook-response'),
        nodeId: text.optional(),
        timeoutMs: z.number().int().min(webhookResponseTimeout.minMs).max(webhookResponseTimeout.maxMs).optional(),
      }),
    ])
    .optional(),
  responseData: text.optional(),
  responseHeaders: z.record(text, text).optional(),
  responseHeadersSource: z.strictObject({ kind: z.literal('workflow-outputs'), output: text.optional() }).optional(),
  responseHeaderOutputs: z.record(text, text).optional(),
  responseStatusCode: z.number().int().min(200).max(599).optional(),
  responseStatusCodeOutput: text.optional(),
})
const webhook = {
  bodyFields: z.array(input),
  method: z.enum(webhookMethods),
  options: webhookOptions.optional(),
}
const definition = {
  configInputs: ports.inputs,
  definitionVersion: z.literal(2),
  description: text,
  displayName: text,
  key: text,
  name: text,
  outputs: z
    .array(port)
    .refine((definitions) => new Set(definitions.map((output) => output.handle)).size === definitions.length, 'Duplicate Trigger output handle.'),
  provider: text,
}
const endpoint = z.object({
  body: z.object({ allowArray: z.boolean(), allowEmpty: z.boolean(), formats: z.array(z.enum(['form', 'json', 'multipart', 'text'])) }),
  methods: z.array(z.enum(['DELETE', 'GET', 'HEAD', 'PATCH', 'POST', 'PUT'])),
  successStatus: z.number(),
})
const sourceFlowIds = z.array(text.min(1)).refine((ids) => new Set(ids).size === ids.length, 'Duplicate source Flow ID.')
const trigger = { name: text, description: text.optional(), icon: text.optional() }
const base = {
  maxExecutions: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  inputs,
  name: text.optional(),
  description: text.optional(),
  icon: text.optional(),
  timeoutMs: z.number().optional(),
  retry: retryConfigurationSchema.optional(),
  onError: z.enum(['stop', 'error']).optional(),
}
const node = z.union([
  z
    .strictObject({
      ...base,
      kind: z.literal('delay'),
      retry: z.never().optional(),
      onError: z.never().optional(),
    })
    .omit({ timeoutMs: true }),
  z.strictObject({
    ...base,
    kind: z.literal('webhook-response'),
    bodyFormat: z.literal('artifact').optional(),
    retry: z.never().optional(),
    onError: z.never().optional(),
  }),
  z.strictObject({ ...base, kind: z.literal('outputs'), outputDefs: z.array(port.strict()), outputMappings: inputs }).omit({ inputs: true }),
  z.object({ ...base, inputs: z.record(text, z.never()), kind: z.literal('condition'), ...condition }),
  z.object({
    ...base,
    inputs: z
      .unknown()
      .transform(() => ({}))
      .default({}),
    kind: z.literal('value'),
    values: z.array(input),
  }),
  z.object({ ...base, kind: z.literal('task'), task: z.union([inline, managed]), additionalInputs: z.array(input).optional() }),
  z.strictObject({ ...base, kind: z.literal('approval'), ...wait }).omit({ timeoutMs: true }),
  z.strictObject({ ...base, kind: z.literal('wait'), ...wait, autoContinue: waitAutoContinueDraftSchema.optional() }).omit({ timeoutMs: true }),
  z.object({ ...trigger, kind: z.literal('manual') }),
  z.strictObject({ ...trigger, kind: z.literal('start'), inputDefs: workflowInputDefs }),
  z.strictObject({ ...trigger, kind: z.literal('error'), sourceFlowIds: sourceFlowIds.optional() }),
  z.object({ ...trigger, kind: z.literal('webhook'), ...webhook }),
  z.object({ ...trigger, kind: z.literal('cron'), cronTimes: triggerScheduleSchema }),
  z.object({
    ...trigger,
    kind: z.literal('poll'),
    connectionId: text.min(1).optional(),
    config: z.record(text, fixedInput),
    definition: z.object({ ...definition, type: z.literal('poll') }),
    pollTimes: triggerScheduleSchema,
  }),
  z.object({
    ...trigger,
    kind: z.literal('integration'),
    connectionId: text.min(1).optional(),
    config: z.record(text, fixedInput),
    definition: z.object({ ...definition, type: z.literal('integration'), endpoint }),
  }),
])
/** Configuration schemas shared by the node authoring boundary. */
export const authoringDefinitionSchemas = {
  input,
  port,
  ports,
  condition: z.strictObject(condition),
  wait: z.strictObject(wait),
  waitAutoContinue: waitAutoContinueSchema,
  webhook: z.strictObject(webhook),
  webhookOptions,
  schedule: triggerScheduleSchema,
  capabilities: z.array(capability),
  connector: managedFields.shape.executor.options[0].omit({ kind: true }).strict(),
  openapi: managedFields.shape.executor.options[1].omit({ kind: true }).strict(),
  decision: managedFields.shape.executor.options[2].omit({ kind: true }).strict(),
  llm: managedFields.shape.executor.options[3].omit({ kind: true }).strict(),
  agent: managedFields.shape.executor.options[4].omit({ kind: true, notification: true }).strict(),
}
const edge = z.object({ source: text, target: text, sourceHandle: text.optional() })
const at = { nodeId: text, target: z.never().optional() }
const graph = z.object({ nodes: z.record(text, node), edges: z.array(edge).default([]) })
const binding = z.object({ kind: z.literal('variable'), target: text })
const module = z.object({ name: text, imports: strings, source: text })
const document = z.preprocess(
  normalizeDocument,
  z.object({
    bindings: z.record(text, binding),
    graph,
  }),
)
const revision = z.object({
  modelVersion: z.union([
    z.literal(2),
    z.literal(4),
    z.literal(5),
    z.literal(6),
    z.literal(7),
    z.literal(8),
    z.literal(9),
    z.literal(10),
    z.literal(11),
    z.literal(12),
    z.literal(13),
    z.literal(14),
    z.literal(15),
    z.literal(currentFlowModelVersion),
  ]),
  document,
  modules: z.record(text, module),
  features: z.array(text).optional(),
})
const envelope = revision.extend({ kind: z.literal('open-flow-flow-revision'), version: z.literal(1) })

function normalizeDocument(value: unknown): unknown {
  const candidate = record(value)
  if (
    candidate.tasks !== undefined &&
    (candidate.tasks === null || typeof candidate.tasks !== 'object' || Array.isArray(candidate.tasks) || Object.keys(candidate.tasks).length > 0)
  )
    throw new TypeError('Independent Task definitions are no longer supported.')
  if (Object.values(record(record(candidate.graph).nodes)).some((candidateNode) => Object.hasOwn(record(candidateNode), 'taskId')))
    throw new TypeError('Task references are no longer supported.')
  const subflows = candidate.subflows
  if (subflows !== undefined && (subflows === null || typeof subflows !== 'object' || Array.isArray(subflows) || Object.keys(subflows).length > 0))
    throw new TypeError('Subflows are no longer supported.')
  if (Object.values(record(record(candidate.graph).nodes)).some((candidateNode) => record(candidateNode).kind === 'subflow'))
    throw new TypeError('Subflow nodes are no longer supported.')
  if (['inputDefs', 'outputDefs', 'outputMappings'].some((field) => Object.hasOwn(candidate, field)))
    throw new TypeError('Workflow interface configuration must belong to Start and Outputs nodes.')
  if (
    Object.values(record(record(candidate.graph).nodes)).some(
      (candidateNode) => record(candidateNode).kind == 'start' && Object.hasOwn(record(candidateNode), 'parameters'),
    )
  )
    throw new TypeError('Legacy Start.parameters is unsupported; configure node.inputDefs.')
  return value
}

/** Explicit storage upgrade only. Normal reads and authoring still reject retired fields. */
export function upgradeWorkflowInterfaceDocument(value: unknown): unknown {
  const candidate = record(value)
  const sourceGraph = record(candidate.graph)
  const sourceNodes = record(sourceGraph.nodes)
  const needsUpgrade =
    ['inputDefs', 'outputDefs', 'outputMappings'].some((field) => Object.hasOwn(candidate, field)) ||
    Object.values(sourceNodes).some((entry) => {
      const candidateNode = record(entry)
      return (
        (candidateNode.kind == 'start' && (!Object.hasOwn(candidateNode, 'inputDefs') || Object.hasOwn(candidateNode, 'parameters'))) ||
        (candidateNode.kind == 'outputs' && (!Object.hasOwn(candidateNode, 'outputDefs') || !Object.hasOwn(candidateNode, 'outputMappings')))
      )
    })
  if (!needsUpgrade) return value
  if (candidate.graph !== sourceGraph || sourceGraph.nodes !== sourceNodes) throw new TypeError('Cannot migrate an invalid workflow graph.')
  const starts = Object.values(sourceNodes).filter((entry) => record(entry).kind == 'start')
  const outputs = Object.values(sourceNodes).filter((entry) => record(entry).kind == 'outputs')
  if (starts.length > 1 || outputs.length > 1) throw new TypeError('Cannot migrate duplicate Start or Outputs nodes.')
  const { inputDefs, outputDefs, outputMappings, ...sourceDocument } = candidate
  if (starts.length == 0 && inputDefs !== undefined && workflowInputDefs.parse(inputDefs).length > 0)
    throw new TypeError('Cannot migrate inputDefs without a Start node.')
  if (
    outputs.length == 0 &&
    ((outputDefs !== undefined && workflowInputDefs.parse(outputDefs).length > 0) ||
      (outputMappings !== undefined && Object.keys(inputs.parse(outputMappings)).length > 0))
  )
    throw new TypeError('Cannot migrate output configuration without an Outputs node.')
  return {
    ...sourceDocument,
    graph: {
      ...sourceGraph,
      nodes: Object.fromEntries(
        Object.entries(sourceNodes).map(([id, nodeValue]) => {
          const candidateNode = record(nodeValue)
          if (candidateNode.kind == 'start') {
            const { parameters, ...rest } = candidateNode
            return [id, { ...rest, inputDefs: workflowInputDefs.parse(mergeInterfaceConfiguration([candidateNode.inputDefs, parameters, inputDefs], [])) }]
          }
          if (candidateNode.kind == 'outputs')
            return [
              id,
              {
                ...candidateNode,
                outputDefs: workflowInputDefs.parse(mergeInterfaceConfiguration([candidateNode.outputDefs, outputDefs], [])),
                outputMappings: inputs.parse(mergeInterfaceConfiguration([candidateNode.outputMappings, outputMappings], {})),
              },
            ]
          return [id, nodeValue]
        }),
      ),
    },
  }
}

function mergeInterfaceConfiguration(values: unknown[], fallback: unknown): unknown {
  const present = values.filter((value) => value !== undefined)
  if (present.some((value) => !dequal(value, present[0]))) throw new TypeError('Conflicting workflow interface configuration.')
  return present.length == 0 ? fallback : present[0]
}

function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value == 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function upgradeLegacySources(value: unknown, resolutionIds: ReadonlySet<string>): unknown {
  if (!Array.isArray(value)) return value
  return value.map((sourceCandidate) => {
    const candidate = record(sourceCandidate)
    return candidate.kind == 'node' && typeof candidate.nodeId == 'string' && resolutionIds.has(candidate.nodeId) && candidate.output == 'notification'
      ? { ...candidate, output: 'pending' }
      : sourceCandidate
  })
}

function upgradeLegacyInputs(value: unknown, resolutionIds: ReadonlySet<string>): unknown {
  return Object.fromEntries(
    Object.entries(record(value)).map(([handle, inputCandidate]) => {
      const inputMapping = record(inputCandidate)
      return [handle, inputMapping.kind == 'sources' ? { ...inputMapping, sources: upgradeLegacySources(inputMapping.sources, resolutionIds) } : inputCandidate]
    }),
  )
}

function upgradeLegacyGraph(value: unknown): { readonly graph: unknown; readonly resolutionIds: ReadonlySet<string> } {
  const candidate = record(value)
  const resolutionIds = new Set<string>()
  const nodes = Object.fromEntries(
    Object.entries(record(candidate.nodes)).map(([id, nodeCandidate]) => {
      const graphNode = record(nodeCandidate)
      if (graphNode.kind == 'approval') throw new TypeError('Legacy Flow models do not support Approval nodes.')
      if (graphNode.kind != 'wait') return [id, nodeCandidate]
      const actions = graphNode.actions
      let kind: 'approval' | 'wait'
      if (Array.isArray(actions) && actions.length == 1 && actions[0] == 'continue') kind = 'wait'
      else if (Array.isArray(actions) && actions.length == 2 && actions[0] == 'approve' && actions[1] == 'reject') kind = 'approval'
      else throw new TypeError('Legacy Wait actions are invalid.')
      resolutionIds.add(id)
      const { actions: _, input: legacyInput, ...upgraded } = graphNode
      return [id, { ...upgraded, inputDefinitions: [legacyInput], kind }]
    }),
  )
  for (const [id, nodeCandidate] of Object.entries(nodes)) {
    const graphNode = record(nodeCandidate)
    if (graphNode.inputs != null) nodes[id] = { ...graphNode, inputs: upgradeLegacyInputs(graphNode.inputs, resolutionIds) }
  }
  const edges = Array.isArray(candidate.edges)
    ? candidate.edges.map((edgeCandidate) => {
        const graphEdge = record(edgeCandidate)
        return typeof graphEdge.source == 'string' && resolutionIds.has(graphEdge.source) && graphEdge.sourceHandle == 'notification'
          ? { ...graphEdge, sourceHandle: 'pending' }
          : edgeCandidate
      })
    : candidate.edges
  return { graph: { ...candidate, nodes, edges }, resolutionIds }
}

function upgradeLegacyDocument(value: unknown): unknown {
  const candidate = record(value)
  const root = upgradeLegacyGraph(candidate.graph)
  return { ...candidate, graph: root.graph }
}

function repairedEntries<Value>(value: unknown, schema: z.ZodType<Value>, repair?: (value: unknown) => unknown): Record<string, Value> {
  return Object.fromEntries(
    Object.entries(record(value)).flatMap(([key, candidate]) => {
      const result = schema.safeParse(repair?.(candidate) ?? candidate)
      return result.success ? [[key, result.data] as const] : []
    }),
  )
}

function repairTriggerNode(value: unknown): unknown {
  const candidate = record(value)
  if (candidate.kind == 'webhook' && candidate.bodyFields == null && candidate.inputsDef != null)
    return { ...candidate, bodyFields: candidate.inputsDef, inputsDef: undefined }
  if ((candidate.kind == 'poll' || candidate.kind == 'integration') && candidate.definition != null) {
    const legacyDefinition = record(candidate.definition)
    if (legacyDefinition.outputs == null && legacyDefinition.payloadSchema != null) {
      return {
        ...candidate,
        definition: {
          ...legacyDefinition,
          definitionVersion: 2,
          outputs: [{ handle: 'payload', jsonSchema: legacyDefinition.payloadSchema, nullable: false }],
          payloadSchema: undefined,
        },
      }
    }
  }
  return candidate
}

function literalKinds(schema: z.ZodType): readonly string[] {
  if (schema instanceof z.ZodUnion) return schema.options.flatMap((option) => literalKinds(option as z.ZodType))
  if (schema instanceof z.ZodObject) {
    const kind = schema.shape.kind
    if (kind instanceof z.ZodOptional) return literalKinds(kind.unwrap() as z.ZodType)
    if (kind instanceof z.ZodLiteral) return [...kind.values].map(String)
  }
  if (schema instanceof z.ZodLiteral) return [...schema.values].map(String)
  throw new TypeError('Cannot list the kinds of this schema.')
}

const knownNodeKinds: ReadonlySet<string> = new Set(literalKinds(node))
const knownExecutorKinds: ReadonlySet<string> = new Set(literalKinds(managedFields.shape.executor))
const knownCapabilityKinds: ReadonlySet<string> = new Set(literalKinds(capability))
/**
 * Kinds removed without a migration, per category. Repair keeps discarding them as before; every other unknown kind
 * may belong to a newer package and is rejected instead. Add a kind to its own category when retiring it.
 */
const retiredKinds = {
  Capability: new Set<string>(),
  executor: new Set(['dedupe']),
  node: new Set<string>(),
} as const satisfies Record<string, ReadonlySet<string>>

function assertKnownKind(kind: unknown, known: ReadonlySet<string>, subject: keyof typeof retiredKinds): void {
  if (typeof kind == 'string' && !known.has(kind) && !retiredKinds[subject].has(kind))
    throw new TypeError(`Unknown ${subject} kind ${JSON.stringify(kind)} cannot be repaired.`)
}

/** Repair discards invalid entries, so it must refuse content that may only be unknown to this package. */
function assertRepairableNodes(nodes: unknown): void {
  for (const entry of Object.values(record(nodes))) {
    const candidate = record(entry)
    assertKnownKind(candidate.kind, knownNodeKinds, 'node')
    const task = record(candidate.task)
    assertKnownKind(record(task.executor).kind, knownExecutorKinds, 'executor')
    if (Array.isArray(task.capabilities)) for (const item of task.capabilities) assertKnownKind(record(item).kind, knownCapabilityKinds, 'Capability')
  }
}

function repairGraph(value: unknown, bindings: Record<string, unknown>): z.infer<typeof graph> {
  const candidate = record(value)
  assertRepairableNodes(candidate.nodes)
  const nodes = repairedEntries(candidate.nodes, node, (entry) => {
    const repaired = record(repairTriggerNode(entry))
    if ((repaired.kind == 'poll' || repaired.kind == 'integration') && repaired.connectionId == null && typeof repaired.bindingId == 'string') {
      const connection = record(bindings[repaired.bindingId])
      if (connection.kind == 'connection' && typeof connection.target == 'string' && connection.target.length > 0)
        return { ...repaired, connectionId: connection.target }
    }
    return repaired
  })
  const webhookIds = new Set(Object.entries(nodes).flatMap(([id, graphNode]) => (graphNode.kind == 'webhook' ? [id] : [])))
  for (const graphNode of Object.values(nodes)) {
    if (!('inputs' in graphNode)) continue
    for (const inputMapping of Object.values(graphNode.inputs)) {
      if (inputMapping.kind != 'sources') continue
      for (const inputSource of inputMapping.sources) {
        if (inputSource.kind == 'node' && inputSource.output == 'payload' && webhookIds.has(inputSource.nodeId)) inputSource.output = 'body'
      }
    }
  }
  return {
    nodes,
    edges: Array.isArray(candidate.edges) ? candidate.edges.flatMap((edgeCandidate) => edge.safeParse(edgeCandidate).data ?? []) : [],
  }
}

function upgradeTaskNodes(candidateDocument: Record<string, unknown>): Record<string, unknown> {
  const definitions = record(candidateDocument.tasks)
  const sourceGraph = record(candidateDocument.graph)
  const nodes = Object.fromEntries(
    Object.entries(record(sourceGraph.nodes)).map(([id, value]) => {
      const candidateNode = record(value)
      if (candidateNode.kind != 'task' || !Object.hasOwn(candidateNode, 'taskId')) return [id, value]
      if (typeof candidateNode.taskId != 'string' || candidateNode.task !== undefined) throw new TypeError('Invalid legacy Task reference.')
      const task = record(definitions[candidateNode.taskId])
      const executor = record(task.executor)
      let upgraded = task
      if (executor.kind == 'agent' && executor.notification != null) {
        const notice = record(executor.notification)
        const connector = record(definitions[String(notice.taskId)])
        const config = record(connector.executor)
        if (config.kind != 'connector') throw new TypeError('Invalid legacy Agent notification reference.')
        const { taskId: _, ...rest } = notice
        upgraded = {
          ...task,
          executor: {
            ...executor,
            notification: {
              ...rest,
              action: config.action,
              connectionId: config.connectionId,
              inputDefinitions: Array.isArray(connector.inputs)
                ? connector.inputs.filter((candidatePort) => Object.hasOwn(record(candidatePort), 'handle'))
                : connector.inputs,
            },
          },
        }
      }
      const { taskId: _, ...rest } = candidateNode
      return [id, { ...rest, task: managed.parse(upgraded) }]
    }),
  )
  const { tasks: _, ...rest } = candidateDocument
  return { ...rest, graph: { ...sourceGraph, nodes } }
}

/** Best-effort recovery for a parseable Revision envelope. Invalid collection entries are discarded. */
export function repairRevisionEnvelope(value: unknown): RevisionContent {
  checkJsonDepth(value)
  const envelopeSource = record(value)
  if (envelopeSource.kind != 'open-flow-flow-revision' || envelopeSource.version != 1) throw new TypeError('The value is not an Open Flow Revision envelope.')
  if (typeof envelopeSource.modelVersion == 'number' && envelopeSource.modelVersion > currentFlowModelVersion)
    throw new TypeError('The Flow model is newer than this package.')
  if (Array.isArray(envelopeSource.features)) {
    const unknown = envelopeSource.features.filter((name) => typeof name != 'string' || !isKnownFlowFeature(name))
    if (unknown.length > 0) throw new UnsupportedFlowFeaturesError(unknown.map(String))
  }
  let sourceDocument = record(
    envelopeSource.modelVersion == 1 || envelopeSource.modelVersion == 2 ? upgradeLegacyDocument(envelopeSource.document) : envelopeSource.document,
  )
  if (typeof envelopeSource.modelVersion == 'number' && envelopeSource.modelVersion < 6) sourceDocument = upgradeTaskNodes(sourceDocument)
  sourceDocument = record(normalizeDocument(sourceDocument))
  const bindings = record(sourceDocument.bindings)
  const sourceGraph = repairGraph(sourceDocument.graph, bindings)
  return verifiedContent(
    revision.parse({
      modelVersion: currentFlowModelVersion,
      document: {
        bindings: repairedEntries(sourceDocument.bindings, binding),
        graph: sourceGraph,
      },
      modules: repairedEntries(envelopeSource.modules, module),
    }) as RevisionContent,
    undefined,
  )
}

export function decodeFlowDocument(value: unknown): FlowDocument {
  checkJsonDepth(value)
  return document.parse(value) as FlowDocument
}

/**
 * Reads the serialized `features` list. Model v16 and later serialize it; earlier models must not. Unknown names
 * reject the document before any schema parsing, so this package never repairs or rewrites content it cannot read.
 * In-memory content omits the list, so a missing list is accepted; serialized exits are held to it by conformance.
 */
function declaredFeatures(serialized: Record<string, unknown>): readonly string[] | undefined {
  const { modelVersion, features } = serialized
  if (typeof modelVersion != 'number' || modelVersion > currentFlowModelVersion || features === undefined) return undefined
  if (modelVersion < flowFeaturesModelVersion) throw new TypeError(`Flow features require Flow model version ${flowFeaturesModelVersion}.`)
  if (!Array.isArray(features) || features.some((name) => typeof name != 'string')) throw new TypeError('Flow features must be a list of names.')
  const unknown = [...new Set(features.filter((name: string) => !isKnownFlowFeature(name)))]
  if (unknown.length > 0) throw new UnsupportedFlowFeaturesError(unknown)
  return features
}

function verifiedContent(parsed: RevisionContent & { readonly features?: readonly string[] }, declared: readonly string[] | undefined): RevisionContent {
  const content: RevisionContent = { modelVersion: parsed.modelVersion, document: parsed.document, modules: parsed.modules }
  checkModelVersion(content)
  if (declared != null) {
    const undeclared = declaredFlowFeatures(content).filter((name) => !declared.includes(name))
    if (undeclared.length > 0) throw new TypeError(`The Flow uses undeclared features: ${undeclared.join(', ')}.`)
  }
  assertDocumentHttpAuthBindings(content.document)
  return content
}

export function decodeRevisionContent(value: unknown): RevisionContent {
  checkJsonDepth(value)
  const declared = declaredFeatures(record(value))
  return verifiedContent(revision.parse(value) as RevisionContent, declared)
}

export function decodeRevisionEnvelope(value: unknown): RevisionContent {
  checkJsonDepth(value)
  const revisionSource = record(value)
  const declared = declaredFeatures(revisionSource)
  const candidate = revisionSource.modelVersion == 2 ? { ...revisionSource, document: upgradeLegacyDocument(revisionSource.document) } : value
  return verifiedContent(envelope.parse(candidate) as RevisionContent, declared)
}

const shapes = {
  'graph.trigger.sources.set': { nodeId: text, before: sourceFlowIds.optional(), value: sourceFlowIds.optional() },
  'binding.create': { bindingId: text, binding },
  'binding.delete': { bindingId: text },
  'binding.target.set': { bindingId: text, before: text, value: text },
  'graph.edge.connect': { edge, target: z.never().optional() },
  'graph.edge.disconnect': { edge, target: z.never().optional() },
  'graph.node.create': { ...at, node },
  'graph.node.replace': { ...at, before: node, node },
  'graph.node.delete': at,
  'graph.node.field.set': z.union([
    z.object({
      ...at,
      kind: z.literal('graph.node.field.set'),
      field: z.literal('retry'),
      before: retryConfigurationSchema.optional(),
      value: retryConfigurationSchema.optional(),
    }),
    z.object({
      ...at,
      kind: z.literal('graph.node.field.set'),
      field: z.literal('connectionId'),
      before: text.min(1).optional(),
      value: text.min(1).optional(),
    }),
    z.object({
      ...at,
      kind: z.literal('graph.node.field.set'),
      field: z.enum(['description', 'icon', 'name', 'onError']),
      before: text.optional(),
      value: text.optional(),
    }),
    z.object({
      ...at,
      kind: z.literal('graph.node.field.set'),
      field: z.literal('maxExecutions'),
      before: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
      value: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    }),
    z.object({
      ...at,
      kind: z.literal('graph.node.field.set'),
      field: z.literal('timeoutMs'),
      before: z.number().optional(),
      value: z.number().optional(),
    }),
  ]),
  'graph.node.input.set': { ...at, handle: text, before: mapping.optional(), value: mapping.optional() },
  'graph.node.additional-inputs.set': { ...at, before: z.array(input).optional(), value: z.array(input).optional() },
  'graph.node.condition.set': { ...at, before: z.object(condition), value: z.object(condition) },
  'graph.node.values.set': { ...at, before: z.array(input), value: z.array(input) },
  'graph.node.resolution.set': {
    ...at,
    before: z.strictObject({ ...wait, autoContinue: waitAutoContinueDraftSchema.optional() }),
    value: z.strictObject({ ...wait, autoContinue: waitAutoContinueDraftSchema.optional() }),
  },
  'graph.node.webhook.set': {
    ...at,

    before: z.object(webhook),
    value: z.object(webhook),
  },
  'graph.node.task.ports.set': { ...at, before: z.object(ports), value: z.object(ports) },
  'graph.node.task.name.set': { ...at, before: text, value: text },
  'graph.node.task.capabilities.set': { ...at, before: z.array(capability).optional(), value: z.array(capability).optional() },
  'graph.trigger.config.set': { nodeId: text, name: text, before: fixedInput.optional(), value: fixedInput.optional() },
  'graph.trigger.schedule.set': { nodeId: text, before: triggerScheduleSchema, value: triggerScheduleSchema },
  'module.create': { moduleId: text, module },
  'module.delete': { moduleId: text },
  'module.rename': { moduleId: text, before: text, name: text },
  'module.source.replace': { moduleId: text, beforeImports: strings, beforeSource: text, imports: strings, source: text },
  'graph.node.task.set': { ...at, before: z.union([inline, managed]), value: z.union([inline, managed]) },
} satisfies Record<ChangeOperation['kind'], z.ZodRawShape | z.ZodType>
const variants = new Map(
  Object.entries(shapes).map(([kind, shape]) => [kind, shape instanceof z.ZodType ? shape : z.object({ kind: z.literal(kind), ...shape })]),
)
const operations = z.array(z.union([...variants.values()])).min(1)

export function parseOperation<Value>(candidate: unknown, index: number, parse: (value: unknown) => Value): Value {
  try {
    return parse(candidate)
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error
    throw new TypeError(`operations[${index}]: ${error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`, { cause: error })
  }
}

export function decodeChangeOperation(candidate: unknown, index: number): ChangeOperation {
  const { kind } = parseOperation(candidate, index, z.object({ kind: text }).parse)
  const schema = variants.get(kind)
  if (schema == null) throw new TypeError(`operations[${index}]: Unknown operation ${JSON.stringify(kind)}.`)
  return parseOperation<unknown>(candidate, index, schema.parse) as ChangeOperation
}

export function decodeChangeOperations(value: unknown): readonly ChangeOperation[] {
  checkJsonDepth(value)
  return z.array(z.unknown()).min(1).parse(value).map(decodeChangeOperation)
}

export function changeOperationsSchema(kind?: string): JsonValue {
  const schema = kind == null ? operations : variants.get(kind)
  if (schema == null) throw new TypeError(`Unknown operation ${JSON.stringify(kind)}.`)
  return z.toJSONSchema(schema, { io: 'input' }) as JsonValue
}

function checkModelVersion(content: RevisionContent): void {
  if (content.modelVersion < 15 && Object.values(content.document.graph.nodes).some((candidateNode) => candidateNode.kind === 'delay'))
    throw new TypeError('Delay requires Flow model v15.')
  if (
    content.modelVersion < 14 &&
    Object.values(content.document.graph.nodes).some(
      (candidateNode) => candidateNode.kind === 'task' && 'executor' in candidateNode.task && candidateNode.task.executor.kind === 'connector-proxy',
    )
  )
    throw new TypeError('Custom API Request requires Flow model v14.')
  if (
    content.modelVersion < 13 &&
    Object.values(content.document.graph.nodes).some(
      (candidateNode) => candidateNode.kind === 'task' && 'executor' in candidateNode.task && candidateNode.task.executor.kind === 'skip-duplicates',
    )
  )
    throw new Error('Skip Duplicates requires Flow model v13.')
  if (
    content.modelVersion < 12 &&
    Object.values(content.document.graph.nodes).some(
      (candidateNode) =>
        candidateNode.kind == 'task' && 'moduleId' in candidateNode.task && candidateNode.task.capabilities?.some((item) => item.kind == 'http'),
    )
  )
    throw new TypeError('Code HTTP access requires Flow model version 12.')
  if (
    content.modelVersion < 11 &&
    Object.values(content.document.graph.nodes).some(
      (candidateNode) => candidateNode.kind == 'task' && 'executor' in candidateNode.task && candidateNode.task.executor.kind == 'http-request',
    )
  )
    throw new TypeError('HTTP Request requires Flow model version 11.')
  if (
    content.modelVersion < 11 &&
    Object.values(content.document.graph.nodes).some(
      (candidateNode) =>
        candidateNode.kind == 'task' &&
        ('moduleId' in candidateNode.task
          ? candidateNode.task.capabilities?.some((item) => item.kind == 'workflow')
          : candidateNode.task.executor.kind == 'agent' && candidateNode.task.executor.tools.some((item) => item.kind == 'workflow')),
    )
  )
    throw new TypeError('Workflow tools require Flow model version 11.')

  if (
    content.modelVersion < 10 &&
    Object.values(content.document.graph.nodes).some(
      (candidateNode) =>
        candidateNode.kind == 'webhook' &&
        (candidateNode.options?.responseBody != null ||
          candidateNode.options?.responseStatusCodeOutput != null ||
          candidateNode.options?.responseHeadersSource != null ||
          candidateNode.options?.responseHeaderOutputs != null),
    )
  )
    throw new TypeError('Dynamic Webhook responses require Flow model version 10.')
  if (content.modelVersion < 9 && Object.values(content.document.graph.nodes).some((candidateNode) => 'retry' in candidateNode && candidateNode.retry != null))
    throw new TypeError('Node retries require Flow model version 9.')
  if (
    content.modelVersion < 9 &&
    Object.values(content.document.graph.nodes).some((candidateNode) => {
      if (candidateNode.onError != null) return true
      const mappings = [
        ...Object.values('inputs' in candidateNode ? candidateNode.inputs : {}),
        ...Object.values(candidateNode.kind == 'outputs' ? candidateNode.outputMappings : {}),
      ]
      if (
        mappings.some(
          (candidateMapping) =>
            candidateMapping.kind == 'sources' && candidateMapping.sources.some((candidateSource) => candidateSource.kind == 'node' && candidateSource.system),
        )
      )
        return true
      return (
        candidateNode.kind == 'condition' &&
        candidateNode.cases.some((item) =>
          item.groups.some((candidateGroup) =>
            candidateGroup.expressions.some((expression) =>
              [expression.left, expression.right].some(
                (candidateOperand) => candidateOperand?.kind == 'source' && candidateOperand.source.kind == 'node' && candidateOperand.source.system,
              ),
            ),
          ),
        )
      )
    })
  )
    throw new TypeError('Node error handling requires Flow model version 9.')
  if (content.modelVersion < 10 && Object.values(content.document.graph.nodes).some((candidate) => candidate.kind === 'webhook-response'))
    throw new TypeError('Webhook response nodes require Flow model version 10.')
  if (content.modelVersion < 8 && Object.values(content.document.graph.nodes).some((candidateNode) => candidateNode.kind == 'outputs'))
    throw new TypeError('Workflow outputs require Flow model version 8.')
  if (content.modelVersion < 7 && Object.values(content.document.graph.nodes).some((candidateNode) => candidateNode.kind == 'start'))
    throw new TypeError('Start Triggers require Flow model version 7.')
  if (
    content.modelVersion < 6 &&
    Object.values(content.document.graph.nodes).some((candidateNode) => candidateNode.kind == 'task' && 'executor' in candidateNode.task)
  )
    throw new TypeError('Node-owned managed Tasks require Flow model version 6.')
  if (content.modelVersion < 5 && Object.values(content.document.graph.nodes).some((itemNode) => itemNode.kind == 'error'))
    throw new TypeError('Error workflows require Flow model version 5.')
}

export function assertDocumentHttpAuthBindings(content: FlowDocument): void {
  for (const graphNode of Object.values(content.graph.nodes)) {
    if (graphNode.kind == 'task' && 'executor' in graphNode.task && ['openapi', 'http-request'].includes(graphNode.task.executor.kind))
      assertHttpAuthBindings(graphNode.inputs)
  }
}
