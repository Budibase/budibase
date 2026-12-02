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
      await rollback().catch(rollbackError => {
        console.error(
          "Failed to roll back datasource transaction",
          rollbackError
        )
      })
      throw error
    }
  } finally {
    await close().catch(error => {
      console.error("Failed to close datasource transaction connection", error)
    })
  }
}
