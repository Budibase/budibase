import type { SendEmailResponse, SmtpEmailStepInputs } from "@budibase/types"
import TestConfiguration from "../../../tests/utilities/TestConfiguration"
import * as workerRequests from "../../../utilities/workerRequests"
import { createAutomationBuilder } from "../utilities/AutomationTestBuilder"

jest.mock("../../../utilities/workerRequests", () => ({
  sendSmtpEmail: jest.fn(),
}))

function generateResponse(to: string, from: string): SendEmailResponse {
  return {
    message: `Email sent to ${to}.`,
    accepted: [to],
    envelope: {
      from: from,
      to: [to],
    },
    envelopeTime: 0,
    messageTime: 0,
    messageSize: 0,
    messageId: "messageId",
    pending: [],
    rejected: [],
    response: "response",
  }
}

const smtpInputs = (
  overrides: Partial<SmtpEmailStepInputs> = {}
): SmtpEmailStepInputs =>
  ({
    to: "user1@example.com",
    from: "admin@example.com",
    subject: "hello",
    contents: "testing",
    ...overrides,
  }) as SmtpEmailStepInputs

describe("SMTP email automations", () => {
  const config = new TestConfiguration()

  beforeAll(async () => {
    await config.init()
    await config.api.automation.deleteAll()
  })

  afterAll(() => {
    config.end()
  })

  afterEach(() => {
    jest.clearAllMocks()
  })

  it("should be able to run the action", async () => {
    jest
      .spyOn(workerRequests, "sendSmtpEmail")
      .mockImplementationOnce(async () =>
        generateResponse("user1@example.com", "admin@example.com")
      )
    const invite = {
      startTime: new Date(),
      endTime: new Date(),
      summary: "summary",
      location: "location",
      url: "url",
    }
    const inputs = {
      to: "user1@example.com",
      from: "admin@example.com",
      subject: "hello",
      contents: "testing",
      cc: "cc",
      bcc: "bcc",
      addInvite: true,
      attachments: [
        { url: "attachment1", filename: "attachment1.txt" },
        { url: "attachment2", filename: "attachment2.txt" },
      ],
      ...invite,
    }
    let resp = generateResponse(inputs.to, inputs.from)

    const { steps } = await createAutomationBuilder(config)
      .onAppAction()
      .sendSmtpEmail(inputs)
      .test({ fields: {} })

    expect(steps[0].outputs.response).toEqual(resp)
    expect(steps[0].outputs.success).toEqual(true)
    expect(workerRequests.sendSmtpEmail).toHaveBeenCalledTimes(1)
    expect(workerRequests.sendSmtpEmail).toHaveBeenCalledWith({
      to: "user1@example.com",
      from: "admin@example.com",
      subject: "hello",
      contents: "testing",
      cc: "cc",
      bcc: "bcc",
      invite: {
        ...invite,
        startTime: invite.startTime.toISOString(),
        endTime: invite.endTime.toISOString(),
      },
      automation: true,
      attachments: [
        { url: "attachment1", filename: "attachment1.txt" },
        { url: "attachment2", filename: "attachment2.txt" },
      ],
    })
  })

  it("resolves the subject binding once before sending it to the worker", async () => {
    jest
      .mocked(workerRequests.sendSmtpEmail)
      .mockResolvedValueOnce(
        generateResponse("user1@example.com", "admin@example.com")
      )
    await createAutomationBuilder(config)
      .onAppAction()
      .sendSmtpEmail(
        smtpInputs({ subject: "Request from {{ trigger.fields.name }}" })
      )
      .test({ fields: { name: "{{ company }}" } })

    expect(workerRequests.sendSmtpEmail).toHaveBeenCalledWith(
      expect.objectContaining({ subject: "Request from {{ company }}" })
    )
  })

  it("should provide default contents when none are supplied", async () => {
    jest
      .spyOn(workerRequests, "sendSmtpEmail")
      .mockImplementationOnce(async () =>
        generateResponse("user1@example.com", "admin@example.com")
      )

    const { steps } = await createAutomationBuilder(config)
      .onAppAction()
      .sendSmtpEmail(
        smtpInputs({
          contents: "",
        })
      )
      .test({ fields: {} })

    expect(steps[0].outputs.success).toEqual(true)
    expect(workerRequests.sendSmtpEmail).toHaveBeenCalledWith({
      to: "user1@example.com",
      from: "admin@example.com",
      replyTo: undefined,
      subject: "hello",
      contents: "<h1>No content</h1>",
      cc: undefined,
      bcc: undefined,
      automation: true,
      attachments: undefined,
      invite: undefined,
    })
  })

  it("should allow the SMTP configuration to provide the from address", async () => {
    jest
      .spyOn(workerRequests, "sendSmtpEmail")
      .mockImplementationOnce(async () =>
        generateResponse("user1@example.com", "configured@example.com")
      )

    const { steps } = await createAutomationBuilder(config)
      .onAppAction()
      .sendSmtpEmail(smtpInputs({ from: undefined }))
      .test({ fields: {} })

    expect(steps[0].outputs.success).toEqual(true)
    expect(workerRequests.sendSmtpEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: undefined,
      })
    )
  })

  it("should support a single attachment without an invite", async () => {
    jest
      .spyOn(workerRequests, "sendSmtpEmail")
      .mockImplementationOnce(async () =>
        generateResponse("user1@example.com", "admin@example.com")
      )

    const attachment = { url: "attachment1", filename: "attachment1.txt" }
    const { steps } = await createAutomationBuilder(config)
      .onAppAction()
      .sendSmtpEmail(
        smtpInputs({
          attachments: attachment,
        } as unknown as Partial<SmtpEmailStepInputs>)
      )
      .test({ fields: {} })

    expect(steps[0].outputs.success).toEqual(true)
    expect(workerRequests.sendSmtpEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: attachment,
        invite: undefined,
      })
    )
  })

  it("should return an error when sending fails", async () => {
    jest
      .spyOn(workerRequests, "sendSmtpEmail")
      .mockRejectedValueOnce(new Error("SMTP failed"))

    const { steps } = await createAutomationBuilder(config)
      .onAppAction()
      .sendSmtpEmail(smtpInputs())
      .test({ fields: {} })

    expect(steps[0].outputs).toEqual({
      success: false,
      response: "Error: SMTP failed",
    })
  })
})
