import { context, queue, utils } from "@budibase/backend-core"
import { knowledgeBase } from ".."
import {
  invalidateActiveWorkspaceGeminiStore,
  syncWorkspaceGeminiStore,
} from "../knowledgeBase/workspaceStore"
import { GeminiRateLimitError } from "./geminiRateLimit"

const DEFAULT_CONCURRENCY = 2
const DEFAULT_ATTEMPTS = 5
const STACK_TRACE_LIMIT = 10
const DEFAULT_BACKOFF_MS = utils.Duration.fromSeconds(10).toMs()
const DEFAULT_TIMEOUT_MS = utils.Duration.fromMinutes(10).toMs()

export interface RagIngestionJob {
  workspaceId: string
  knowledgeBaseId: string
}

let ragQueue: queue.BudibaseQueue<RagIngestionJob> | undefined
let ragQueueInitialised = false

export function getQueue() {
  if (!ragQueue) {
    ragQueue = new queue.BudibaseQueue<RagIngestionJob>(
      queue.JobQueue.RAG_INGESTION,
      {
        maxStalledCount: 3,
        jobOptions: {
          attempts: DEFAULT_ATTEMPTS,
          stackTraceLimit: STACK_TRACE_LIMIT,
          backoff: {
            type: "exponential",
            delay: DEFAULT_BACKOFF_MS,
          },
          timeout: DEFAULT_TIMEOUT_MS,
          removeOnComplete: true,
          removeOnFail: 1000,
        },
        jobTags: data => ({
          workspaceId: data.workspaceId,
          knowledgeBaseId: data.knowledgeBaseId,
        }),
      }
    )
  }

  return ragQueue
}

export function init(concurrency = DEFAULT_CONCURRENCY) {
  if (ragQueueInitialised) {
    return Promise.resolve()
  }
  try {
    ragQueueInitialised = true

    return getQueue().process(concurrency, async job => {
      const { workspaceId, knowledgeBaseId } = job.data
      return context.doInWorkspaceContext(workspaceId, async () => {
        const config = await knowledgeBase.find(knowledgeBaseId)
        if (!config) {
          await invalidateActiveWorkspaceGeminiStore(knowledgeBaseId)
          return
        }
        let delay: number | undefined
        try {
          delay = await syncWorkspaceGeminiStore({ knowledgeBase: config })
        } catch (error) {
          if (!(error instanceof GeminiRateLimitError)) {
            throw error
          }
          delay = Math.max(1000, error.retryAt - Date.now())
        }
        if (delay !== undefined) {
          await enqueueWorkspaceGeminiSync({ knowledgeBaseId, delay })
        }
      })
    })
  } catch (e: any) {
    console.error("Error initialising the RAG ingestion queue")
    ragQueueInitialised = false
  }
}

export const enqueueWorkspaceGeminiSync = async ({
  knowledgeBaseId,
  initialize = false,
  delay = 0,
}: {
  knowledgeBaseId: string
  initialize?: boolean
  delay?: number
}) => {
  init()
  const workspaceId = context.getOrThrowWorkspaceId()
  await getQueue().add(
    { workspaceId, knowledgeBaseId },
    initialize
      ? {
          jobId: `initialize-${workspaceId}-${knowledgeBaseId}`,
          removeOnFail: true,
        }
      : delay
        ? { delay }
        : undefined
  )
}
