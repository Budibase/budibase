import { context, objectStore } from "@budibase/backend-core"
import {
  ActiveContentExtensions,
  InvalidFileExtensions,
} from "@budibase/shared-core"
import {
  decodeJSBinding,
  encodeJSBinding,
  isJSBinding,
} from "@budibase/string-templates"
import {
  Automation,
  AutomationActionStepId,
  AutomationAttachment,
  AutomationStatus,
  AutomationStep,
  AutomationStepResult,
  AutomationStepResultOutputs,
  AutomationStepStatus,
  BaseIOStructure,
  BranchStep,
  FieldSchema,
  FieldType,
  LoopStorage,
  LoopV2Step,
  PlatformActionSessionStatus,
  Row,
} from "@budibase/types"
import { cloneDeep, isPlainObject } from "lodash"
import path from "path"
import * as uuid from "uuid"
import env from "../environment"
import sdk from "../sdk"

/**
 * When values are input to the system generally they will be of type string as this is required for template strings.
 * This can generate some odd scenarios as the Schema of the automation requires a number but the builder might supply
 * a string with template syntax to get the number from the rest of the context. To support this the server has to
 * make sure that the post template statement can be cast into the correct type, this function does this for numbers
 * and booleans.
 *
 * @param inputs An object of inputs, please note this will not recurse down into any objects within, it simply
 * cleanses the top level inputs, however it can be used by recursively calling it deeper into the object structures if
 * the schema is known.
 * @param schema The defined schema of the inputs, in the form of JSON schema. The schema definition of an
 * automation is the likely use case of this, however validate.js syntax can be converted closely enough to use this by
 * wrapping the schema properties in a top level "properties" object.
 * @returns The inputs object which has had all the various types supported by this function converted to their
 * primitive types.
 */
export function cleanInputValues<T extends Record<string, any>>(
  inputs: T,
  schema?: Partial<Record<keyof T, FieldSchema | BaseIOStructure>>
): T {
  const keys = Object.keys(inputs) as (keyof T)[]
  for (let inputKey of keys) {
    let input = inputs[inputKey]
    if (typeof input !== "string") {
      continue
    }
    let propSchema = schema?.[inputKey]
    if (!propSchema) {
      continue
    }
    if (propSchema.type === "boolean") {
      let lcInput = input.toLowerCase()
      if (lcInput === "true") {
        // @ts-expect-error - indexing a generic on purpose
        inputs[inputKey] = true
      }
      if (lcInput === "false") {
        // @ts-expect-error - indexing a generic on purpose
        inputs[inputKey] = false
      }
    }
    if (propSchema.type === "number") {
      let floatInput = parseFloat(input)
      if (!isNaN(floatInput)) {
        // @ts-expect-error - indexing a generic on purpose
        inputs[inputKey] = floatInput
      }
    }
  }
  //Check if input field for Update Row should be a relationship and cast to array
  if (inputs?.row) {
    for (let key in inputs.row) {
      if (
        inputs.schema?.[key]?.type === "link" &&
        inputs.row[key] &&
        typeof inputs.row[key] === "string"
      ) {
        try {
          inputs.row[key] = JSON.parse(inputs.row[key])
        } catch (e) {
          //Link is not an array or object, so continue
        }
      }
    }
  }
  return inputs
}

/**
 * Given a row input like a save or update row we need to clean the inputs against a schema that is not part of
 * the automation but is instead part of the Table/Table. This function will get the table schema and use it to instead
 * perform the cleanInputValues function on the input row.
 *
 * @param tableId The ID of the Table/Table which the schema is to be retrieved for.
 * @param row The input row structure which requires clean-up after having been through template statements.
 * @returns The cleaned up rows object, will should now have all the required primitive types.
 */
export async function cleanUpRow(tableId: string, row: Row) {
  let table = await sdk.tables.getTable(tableId)
  return cleanInputValues(row, table.schema)
}

export function getError(err: any) {
  if (err == null) {
    return "No error provided."
  }
  if (
    typeof err === "object" &&
    (err.toString == null || err.toString() === "[object Object]")
  ) {
    return JSON.stringify(err)
  }
  return typeof err !== "string" ? err.toString() : err
}

export function inferAutomationRunActionStatus(
  status: AutomationStatus
): PlatformActionSessionStatus {
  switch (status) {
    case AutomationStatus.SUCCESS:
    case AutomationStatus.STOPPED:
    case AutomationStatus.SUSPENDED:
      return "completed"
    case AutomationStatus.ERROR:
    case AutomationStatus.STOPPED_ERROR:
    case AutomationStatus.TIMED_OUT:
      return "failed"
    default:
      throw new Error(`Unexpected automation run status: ${status}`)
  }
}

export function guardAttachment(
  attachmentObject?: object
): attachmentObject is AutomationAttachment {
  if (!attachmentObject) {
    return false
  }
  return true
}

function deriveFilenameFromUrl(url: string) {
  try {
    const pathname = url.startsWith("http") ? new URL(url).pathname : url
    const parts = pathname.split("/")
    return parts[parts.length - 1] || ""
  } catch {
    return ""
  }
}

function normalizeSingleAttachment(
  input: string | AutomationAttachment
): AutomationAttachment | null {
  if (typeof input === "string") {
    try {
      const parsed = JSON.parse(input)
      return normalizeSingleAttachment(parsed)
    } catch {
      return { url: input, filename: deriveFilenameFromUrl(input) }
    }
  }

  const url: string | undefined = input.url
  if (!url) {
    const providedKeys = Object.keys(input).join(", ")
    throw new Error(
      `Attachments must have both "url" and "filename" keys. You have provided: ${providedKeys}`
    )
  }
  const filename: string =
    input.filename ?? input.name ?? deriveFilenameFromUrl(url)

  return { url, filename }
}

function normalizeAttachmentValue(
  value: string | AutomationAttachment | AutomationAttachment[]
): AutomationAttachment | AutomationAttachment[] | null {
  if (value == null) return null

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value)
      return normalizeAttachmentValue(parsed)
    } catch {
      return normalizeSingleAttachment(value)
    }
  }

  if (Array.isArray(value)) {
    const normalized = value
      .map(item => normalizeSingleAttachment(item))
      .filter(Boolean) as AutomationAttachment[]
    return normalized
  }

  return normalizeSingleAttachment(value)
}

export async function sendAutomationAttachmentsToStorage(
  tableId: string,
  row: Row
): Promise<Row> {
  const table = await sdk.tables.getTable(tableId)
  const attachmentRows: Record<
    string,
    AutomationAttachment[] | AutomationAttachment | null
  > = {}

  for (const [prop, value] of Object.entries(row)) {
    const schema = table.schema[prop]
    if (
      schema?.type === FieldType.ATTACHMENTS ||
      schema?.type === FieldType.ATTACHMENT_SINGLE ||
      schema?.type === FieldType.SIGNATURE_SINGLE
    ) {
      const normalized = normalizeAttachmentValue(value)

      if (Array.isArray(normalized)) {
        normalized.forEach(item => guardAttachment(item))
      } else if (normalized) {
        guardAttachment(normalized)
      }

      attachmentRows[prop] = normalized
    }
  }

  for (const [prop, attachments] of Object.entries(attachmentRows)) {
    if (!attachments) {
      continue
    } else if (Array.isArray(attachments)) {
      if (attachments.length) {
        row[prop] = await Promise.all(
          attachments.map(attachment => generateAttachmentRow(attachment))
        )
      }
    } else if (Object.keys(row[prop]).length > 0) {
      row[prop] = await generateAttachmentRow(attachments)
    }
  }

  return row
}

async function generateAttachmentRow(attachment: AutomationAttachment) {
  const prodAppId = context.getProdWorkspaceId()

  async function getSize(s3Key: string) {
    return (
      await objectStore.getObjectMetadata(
        objectStore.ObjectStoreBuckets.APPS,
        s3Key
      )
    ).ContentLength
  }

  try {
    const { filename } = attachment
    const extension = path.extname(filename).slice(1)
    const attachmentResult =
      await objectStore.processAutomationAttachment(attachment)

    let s3Key = ""
    if (
      "path" in attachmentResult &&
      attachmentResult.path.startsWith(`${prodAppId}/attachments/`)
    ) {
      s3Key = attachmentResult.path
    } else {
      const extensionLower = extension.toLowerCase()
      const isPdf = extensionLower === "pdf"
      const unsafeExtension =
        ActiveContentExtensions.includes(extensionLower) ||
        InvalidFileExtensions.includes(extensionLower)
      const suffix = extension && !unsafeExtension ? `.${extension}` : extension
      s3Key = `${prodAppId}/attachments/${uuid.v4()}${suffix}`

      await objectStore.streamUpload({
        bucket: objectStore.ObjectStoreBuckets.APPS,
        filename: s3Key,
        stream: attachmentResult.content,
        type: isPdf ? "application/pdf" : "application/octet-stream",
        extra: { ContentDisposition: isPdf ? "inline" : "attachment" },
      })
    }

    const size = await getSize(s3Key)

    return {
      size,
      extension,
      name: filename,
      key: s3Key,
    }
  } catch (error) {
    console.error("Failed to process attachment:", error)
    throw error
  }
}
export function substituteLoopStep(hbsString: string, substitute: string) {
  let checkForJS = isJSBinding(hbsString)
  let substitutedHbsString = ""
  let open = checkForJS ? `$("` : "{{"
  let closed = checkForJS ? `")` : "}}"
  if (checkForJS) {
    hbsString = decodeJSBinding(hbsString) as string
  }
  let pointer = 0,
    openPointer = 0,
    closedPointer = 0
  while (pointer < hbsString?.length) {
    openPointer = hbsString.indexOf(open, pointer)
    closedPointer = hbsString.indexOf(closed, pointer) + 2
    if (openPointer < 0 || closedPointer < 0) {
      substitutedHbsString += hbsString.substring(pointer)
      break
    }
    let before = hbsString.substring(pointer, openPointer)
    let block = hbsString
      .substring(openPointer, closedPointer)
      .replace(/loop/, substitute)
    substitutedHbsString += before + block
    pointer = closedPointer
  }
  if (checkForJS) {
    substitutedHbsString = encodeJSBinding(substitutedHbsString)
  }
  return substitutedHbsString
}

export function stringSplit(value: string | string[]) {
  if (value == null) {
    return []
  }
  if (Array.isArray(value)) {
    return value
  }
  if (typeof value !== "string") {
    throw new Error(`Unable to split value of type ${typeof value}: ${value}`)
  }
  const splitOnNewLine = value.split("\n")
  if (splitOnNewLine.length > 1) {
    return splitOnNewLine
  }
  return value.split(",")
}

export function matchesLoopFailureCondition(
  step: LoopV2Step,
  currentItem: any
) {
  const { failure } = step.inputs
  if (!failure) {
    return false
  }

  if (isPlainObject(currentItem)) {
    return Object.values(currentItem).some(e => e === failure)
  }

  return currentItem === failure
}

// Returns an array of the things to loop over for a given LoopStep.  This
// function handles the various ways that a LoopStep can be configured, parsing
// the input and returning an array of items to loop over.
export function getLoopIterable(step: LoopV2Step): any[] {
  let input = step.inputs.binding

  if (Array.isArray(input)) {
    return input
  } else if (typeof input === "string") {
    if (input === "") {
      input = []
    } else {
      try {
        input = JSON.parse(input)
      } catch (e) {
        input = stringSplit(input)
      }
    }
  }

  return Array.isArray(input) ? input : [input]
}

export function getLoopMaxIterations(loopStep: LoopV2Step): number {
  const loopMaxIterations =
    typeof loopStep.inputs.iterations === "string"
      ? parseInt(loopStep.inputs.iterations)
      : loopStep.inputs.iterations
  return Math.min(
    loopMaxIterations || env.AUTOMATION_MAX_ITERATIONS,
    env.AUTOMATION_MAX_ITERATIONS
  )
}

export function getMaxStoredResults(step: LoopV2Step): number {
  const DEFAULT_MAX_STORED_RESULTS = env.AUTOMATION_MAX_STORED_LOOP_RESULTS

  const options = step.inputs.resultOptions

  // If summarizeOnly is true, don't store any results
  if (options?.summarizeOnly) {
    return 0
  }

  const userMax = options?.maxStoredIterations
  if (userMax !== undefined && userMax > 0) {
    return Math.min(userMax, DEFAULT_MAX_STORED_RESULTS)
  }
  return DEFAULT_MAX_STORED_RESULTS
}

export function convertLegacyLoopOutputs(items: Record<string, any>) {
  const itemKey = Object.keys(items)[0]
  items = items[itemKey].map(({ outputs }: AutomationStepResult) => {
    return outputs
  })

  return items
}

export function initializeLoopStorage(
  children: AutomationStep[],
  maxStoredResults: number
): LoopStorage {
  const storage: LoopStorage = {
    results: {},
    summary: {
      totalProcessed: 0,
      successCount: 0,
      failureCount: 0,
    },
    nestedSummaries: {},
    maxStoredResults,
  }

  // Initialize result arrays for each child step
  for (const { id } of children) {
    storage.results[id] = []
    storage.nestedSummaries[id] = []
  }

  return storage
}

export function processStandardResult(
  storage: LoopStorage,
  result: AutomationStepResult,
  iteration: number,
  updateSummary = true
): void {
  let toStore: AutomationStepResult = result
  if (result.stepId === AutomationActionStepId.BRANCH) {
    const outputs = result.outputs || ({} as any)
    const sanitizedOutputs: AutomationStepResultOutputs = {
      success: outputs.success === false ? false : true,
    }
    if (outputs.status !== undefined) {
      sanitizedOutputs.status = outputs.status
    }
    if (outputs.branchName !== undefined) {
      sanitizedOutputs.branchName = outputs.branchName
    }
    if (outputs.branchId !== undefined) {
      sanitizedOutputs.branchId = outputs.branchId
    }

    toStore = {
      id: result.id,
      stepId: result.stepId,
      inputs: {},
      outputs: sanitizedOutputs,
    }
  }

  if (updateSummary) {
    storage.summary.totalProcessed++
    if (toStore.outputs.success) {
      storage.summary.successCount++
    } else {
      storage.summary.failureCount++
      if (!storage.summary.firstFailure) {
        storage.summary.firstFailure = {
          iteration,
          error:
            toStore.outputs.response ||
            toStore.outputs.error ||
            toStore.outputs.response?.message ||
            "Unknown error",
        }
      }
    }
  }

  if (toStore.outputs.summary) {
    if (!storage.nestedSummaries[toStore.id]) {
      storage.nestedSummaries[toStore.id] = []
    }
    storage.nestedSummaries[toStore.id].push(toStore.outputs.summary)
  }

  if (!storage.results[toStore.id]) {
    storage.results[toStore.id] = []
  }

  storage.results[toStore.id].push(toStore)
  // If we exceed max, remove the oldest
  if (storage.results[toStore.id].length > storage.maxStoredResults) {
    storage.results[toStore.id].shift()
  }
}

export function buildLoopOutput(
  storage: LoopStorage,
  status?: AutomationStepStatus,
  iterations?: number,
  forceFailure = false
): Record<string, any> {
  let { summary } = storage
  let success = summary.failureCount === 0
  if (
    forceFailure ||
    status === AutomationStepStatus.MAX_ITERATIONS ||
    status === AutomationStepStatus.FAILURE_CONDITION
  ) {
    success = false
  }

  const output: Record<string, any> = {
    success,
    iterations: iterations || summary.totalProcessed,
    summary,
  }

  if (status) {
    output.status = status
  }

  // Only include items if we have stored results (not when summarizeOnly)
  if (Object.keys(storage.results).length > 0 && storage.maxStoredResults > 0) {
    output.items = storage.results
  }

  if (Object.values(storage.nestedSummaries).some(arr => arr.length > 0)) {
    output.nestedSummaries = storage.nestedSummaries
  }

  return output
}

/**
 * Pre-processes an automation definition to transform legacy LOOP steps
 * into the new LOOP_V2 format. This allows the execution engine to only
 * handle LOOP_V2 steps, simplifying the runtime logic.
 *
 * @param automation The automation to preprocess
 * @returns A new automation with legacy loops transformed
 */
export function preprocessAutomation(automation: Automation): Automation {
  const processed = cloneDeep(automation)
  processed.definition.steps = preprocessSteps(processed.definition.steps)
  return processed
}

/**
 * Recursively processes an array of automation steps to transform legacy LOOP steps
 * into LOOP_V2 format. This handles both main step arrays and nested children in
 * branch steps and existing loop steps.
 *
 * @param steps Array of automation steps to process
 * @returns Transformed array of steps
 */
function preprocessSteps(steps: AutomationStep[]): AutomationStep[] {
  const transformedSteps: AutomationStep[] = []

  let i = 0
  while (i < steps.length) {
    const step = steps[i]

    if (step.stepId === AutomationActionStepId.LOOP) {
      const nextStep = steps[i + 1]

      const processedChildStep = preprocessSteps([nextStep])[0]

      const loopV2Step: LoopV2Step = {
        ...step,
        stepId: AutomationActionStepId.LOOP_V2,
        inputs: {
          ...step.inputs,
          children: [processedChildStep],
        },
        isLegacyLoop: true,
      }
      transformedSteps.push(loopV2Step)

      // Skip the next step since it's now a child of the loop
      i += 2
    } else if (step.stepId === AutomationActionStepId.BRANCH) {
      const branchStep = step as BranchStep
      const processedBranchStep = { ...branchStep }

      if (branchStep.inputs?.children) {
        const processedChildren: Record<string, AutomationStep[]> = {}
        for (const [branchId, branchSteps] of Object.entries(
          branchStep.inputs.children
        )) {
          processedChildren[branchId] = preprocessSteps(
            branchSteps as AutomationStep[]
          )
        }
        processedBranchStep.inputs = {
          ...branchStep.inputs,
          children: processedChildren,
        }
      }

      transformedSteps.push(processedBranchStep)
      i++
    } else {
      transformedSteps.push(step)
      i++
    }
  }

  return transformedSteps
}
