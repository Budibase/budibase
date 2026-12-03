export async function runTransaction<T>({
  begin,
  run,
  commit,
  rollback,
  close,
}: {
  begin?: () => Promise<unknown>
  run: () => Promise<T>
  commit: () => Promise<unknown>
  rollback: () => Promise<unknown>
  close: () => Promise<unknown>
}): Promise<T> {
  try {
    await begin?.()
    try {
      const result = await run()
      await commit()
      return result
    } catch (error) {
      try {
        await rollback()
      } catch (rollbackError) {
        const originalMessage =
          error instanceof Error ? error.message : String(error)
        const rollbackMessage =
          rollbackError instanceof Error
            ? rollbackError.message
            : String(rollbackError)
        throw new AggregateError(
          [error, rollbackError],
          `Datasource transaction failed: ${originalMessage}. Rollback failed: ${rollbackMessage}`
        )
      }
      throw error
    }
  } finally {
    await close().catch(error => {
      console.error("Failed to close datasource transaction connection", error)
    })
  }
}
