import { runTransaction } from "../base/transaction"

describe("runTransaction", () => {
  it("reports both errors and closes the connection when rollback fails", async () => {
    const writeError = new Error("Write failed")
    const rollbackError = new Error("Connection lost")
    const close = jest.fn().mockResolvedValue(undefined)

    const result = runTransaction({
      run: jest.fn().mockRejectedValue(writeError),
      commit: jest.fn(),
      rollback: jest.fn().mockRejectedValue(rollbackError),
      close,
    })

    await expect(result).rejects.toMatchObject({
      name: "AggregateError",
      message:
        "Datasource transaction failed: Write failed. Rollback failed: Connection lost",
      errors: [writeError, rollbackError],
    })
    expect(close).toHaveBeenCalledTimes(1)
  })
})
