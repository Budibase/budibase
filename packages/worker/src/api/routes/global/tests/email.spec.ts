import { objectStore, tenancy, withEnv } from "@budibase/backend-core"
import {
  ConfigType,
  EmailTemplatePurpose,
  Feature,
  SendEmailRequest,
  Template,
} from "@budibase/types"
import * as cheerio from "cheerio"
import { structures, TestConfiguration } from "../../../../tests"
import mocks from "../../../../tests/mocks"
import {
  captureEmail,
  deleteAllEmail,
  getUnusedPort,
  Mailserver,
  startMailserver,
  stopMailserver,
} from "../../../../tests/mocks/email"

describe("/api/global/email", () => {
  const config = new TestConfiguration()
  let mailserver: Mailserver
  let smtpPort: number
  let savedTemplate: Template | undefined

  beforeAll(async () => {
    await config.beforeAll()
    smtpPort = await getUnusedPort()
    mailserver = await startMailserver(config, { smtp: smtpPort })
  })

  afterAll(async () => {
    await stopMailserver(mailserver)
    await config.afterAll()
  })

  beforeEach(() => {
    deleteAllEmail(mailserver)
  })

  afterEach(async () => {
    mocks.licenses.useUnlimited()
    const templateToRemove = savedTemplate
    if (templateToRemove) {
      await config.doInTenant(async () => {
        await tenancy
          .getGlobalDB()
          .remove(templateToRemove._id!, templateToRemove._rev!)
      })
      savedTemplate = undefined
    }
  })

  interface TestCase {
    req: Partial<SendEmailRequest>
    expectedStatus?: number
    expectedContents?: string
  }

  const testCases: TestCase[] = [
    {
      req: {
        purpose: EmailTemplatePurpose.WELCOME,
      },
      expectedContents: `Thanks for getting started with Budibase's Budibase platform.`,
    },
    {
      req: {
        purpose: EmailTemplatePurpose.INVITATION,
      },
      expectedContents: `Use the button below to set up your account and get started:`,
    },
    {
      req: {
        purpose: EmailTemplatePurpose.PASSWORD_RECOVERY,
      },
      expectedContents: `You recently requested to reset your password for your Budibase account in your Budibase platform`,
    },
    {
      req: {
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
      },
      expectedContents: "Hello, world!",
    },
  ]

  it.each(testCases)(
    "can send $req.purpose emails",
    async ({ req, expectedContents, expectedStatus }) => {
      const email = await captureEmail(mailserver, async () => {
        const res = await config.api.emails.sendEmail(
          {
            email: "to@example.com",
            subject: "Test",
            userId: config.user!._id,
            purpose: EmailTemplatePurpose.WELCOME,
            ...req,
          },
          {
            status: expectedStatus || 200,
          }
        )
        expect(res.message).toBeDefined()
      })

      expect(email.html).toContain(expectedContents)
      expect(email.html).not.toContain("Invalid binding")
    }
  )

  it("rejects workspace invitations through the generic send endpoint", async () => {
    await config.request
      .post("/api/global/email/send")
      .set(config.defaultHeaders())
      .send({
        email: "member@example.com",
        subject: "Workspace invitation",
        purpose: EmailTemplatePurpose.WORKSPACE_INVITATION,
      })
      .expect(400)
    expect(mailserver.emailCount).toBe(0)
  })

  it("preserves automation subjects as literal text", async () => {
    const subject = "Request from {{ company }}"
    const email = await captureEmail(mailserver, async () => {
      await config.api.emails.sendEmail({
        email: "to@example.com",
        subject,
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
        automation: true,
      })
    })

    expect(email.subject).toBe(subject)
  })

  it("preserves API subjects as literal text when the automation flag is omitted", async () => {
    const subject = "Request from {{ company }}"
    const email = await captureEmail(mailserver, async () => {
      await config.api.emails.sendEmail({
        email: "to@example.com",
        subject,
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
      })
    })

    expect(email.subject).toBe(subject)
  })

  it("renders the configured company in the platform invitation subject", async () => {
    await config.api.configs.saveConfig(
      structures.configs.settings({ company: "Acme" })
    )
    try {
      const email = await captureEmail(mailserver, async () => {
        await config.request
          .post("/api/global/users/invite")
          .set(config.defaultHeaders())
          .send({ email: "invitee@example.com" })
          .expect(200)
      })
      expect(email.subject).toBe("Acme platform invitation")
    } finally {
      await config.deleteConfig(ConfigType.SETTINGS)
    }
  })

  it.each([
    {
      templatePurpose: EmailTemplatePurpose.WELCOME,
      emailPurpose: EmailTemplatePurpose.WELCOME,
      customContents: "<div>Licensed custom welcome template</div>",
      customMarker: "Licensed custom welcome template",
      defaultMarker:
        "Thanks for getting started with Budibase's Budibase platform.",
    },
    {
      templatePurpose: EmailTemplatePurpose.INVITATION,
      emailPurpose: EmailTemplatePurpose.INVITATION,
      customContents: "<div>Licensed custom invitation template</div>",
      customMarker: "Licensed custom invitation template",
      defaultMarker:
        "Use the button below to set up your account and get started:",
    },
    {
      templatePurpose: EmailTemplatePurpose.BASE,
      emailPurpose: EmailTemplatePurpose.WELCOME,
      customContents:
        "<html><body><div>Licensed custom base template</div>{{ body }}</body></html>",
      customMarker: "Licensed custom base template",
      defaultMarker:
        "Thanks for getting started with Budibase's Budibase platform.",
    },
  ] as const)(
    "uses the default $templatePurpose template for $emailPurpose emails when email customisation is not licensed",
    async ({
      templatePurpose,
      emailPurpose,
      customContents,
      customMarker,
      defaultMarker,
    }) => {
      mocks.licenses.useUnlimited({ features: [Feature.CUSTOMISE_EMAILS] })
      const templateResponse = await config.api.templates.saveTemplate({
        contents: customContents,
        purpose: templatePurpose,
        type: "email",
      })
      savedTemplate = templateResponse.body as Template

      const customisedEmail = await captureEmail(mailserver, async () => {
        await config.api.emails.sendEmail({
          email: "to@example.com",
          subject: "Test",
          userId: config.user!._id,
          purpose: emailPurpose,
        })
      })
      expect(customisedEmail.html).toContain(customMarker)

      mocks.licenses.useCloudFree()
      const defaultEmail = await captureEmail(mailserver, async () => {
        await config.api.emails.sendEmail({
          email: "to@example.com",
          subject: "Test",
          userId: config.user!._id,
          purpose: emailPurpose,
        })
      })
      expect(defaultEmail.html).toContain(defaultMarker)
      expect(defaultEmail.html).not.toContain(customMarker)
    }
  )

  it("should be able to send an email with an attachment", async () => {
    let bucket = "testbucket"
    let filename = "test.txt"
    await objectStore.upload({
      bucket,
      filename,
      body: Buffer.from("test data"),
    })
    let presignedUrl = await objectStore.getPresignedUrl(
      bucket,
      filename,
      60000
    )

    let attachmentObject = {
      url: presignedUrl,
      filename,
    }

    const email = await captureEmail(mailserver, async () => {
      const res = await config.api.emails.sendEmail({
        email: "to@example.com",
        subject: "Test",
        userId: config.user!._id,
        purpose: EmailTemplatePurpose.WELCOME,
        attachments: [attachmentObject],
      })
      expect(res.message).toBeDefined()
    })

    expect(email.html).toContain(
      "Thanks for getting started with Budibase's Budibase platform."
    )
    expect(email.html).not.toContain("Invalid binding")

    const attachments = email.attachments
      .filter(attachment => attachment.contentDisposition === "attachment")
      .map(attachment => attachment.content.toString())
    expect(attachments).toEqual(["test data"])
  })

  it("rejects an attachment with an unsigned object store path", async () => {
    await objectStore.upload({
      bucket: "testbucket",
      filename: "another-tenant/secret.txt",
      body: Buffer.from("secret"),
    })

    await config.api.emails.sendEmail(
      {
        email: "to@example.com",
        subject: "Test",
        purpose: EmailTemplatePurpose.WELCOME,
        attachments: [
          {
            url: "/files/signed/testbucket/another-tenant/secret.txt",
            filename: "secret.txt",
          },
        ],
      },
      { status: 500 }
    )
  })

  it("should be able to send email without a userId", async () => {
    const res = await config.api.emails.sendEmail({
      email: "to@example.com",
      subject: "Test",
      purpose: EmailTemplatePurpose.WELCOME,
    })
    expect(res.message).toBeDefined()
  })

  it("should fail to send a password reset email without a userId", async () => {
    const res = await config.api.emails.sendEmail(
      {
        email: "to@example.com",
        subject: "Test",
        purpose: EmailTemplatePurpose.PASSWORD_RECOVERY,
      },
      {
        status: 400,
      }
    )
    expect(res.message).toBeDefined()
  })

  it("can cc people", async () => {
    const email = await captureEmail(mailserver, async () => {
      await config.api.emails.sendEmail({
        email: "to@example.com",
        cc: "cc@example.com",
        subject: "Test",
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
      })
    })

    expect(email.cc).toEqual([{ address: "cc@example.com", name: "" }])
  })

  it("can bcc people", async () => {
    const email = await captureEmail(mailserver, async () => {
      await config.api.emails.sendEmail({
        email: "to@example.com",
        bcc: "bcc@example.com",
        subject: "Test",
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
      })
    })

    expect(email.calculatedBcc).toEqual([
      { address: "bcc@example.com", name: "" },
    ])
  })

  it("can change the from address", async () => {
    const email = await captureEmail(mailserver, async () => {
      const res = await config.api.emails.sendEmail({
        email: "to@example.com",
        from: "from@example.com",
        subject: "Test",
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
      })
      expect(res.message).toBeDefined()
    })

    expect(email.to).toEqual([{ address: "to@example.com", name: "" }])
    expect(email.from).toEqual([{ address: "from@example.com", name: "" }])
  })

  it("uses the configured sender and subject when the request supplies neither", async () => {
    await config.saveSmtpConfig({
      host: "127.0.0.1",
      port: smtpPort,
      secure: false,
      from: "newfrom@example.com",
      subject: "{{ company }} notification",
    })

    try {
      const email = await captureEmail(mailserver, async () => {
        await config.api.emails.sendEmail({
          email: "to@example.com",
          subject: "",
          purpose: EmailTemplatePurpose.CUSTOM,
          contents: "Hello, world!",
        })
      })

      expect(email.subject).toBe("Budibase notification")
      expect(email.from).toEqual([{ address: "newfrom@example.com", name: "" }])
    } finally {
      await config.saveSmtpConfig({
        host: "127.0.0.1",
        port: smtpPort,
        secure: false,
        from: "test@example.com",
      })
    }
  })

  describe("platform SMTP", () => {
    const withPlatformSmtp = <T>(f: () => Promise<T>) =>
      withEnv(
        {
          SMTP_FALLBACK_ENABLED: "1",
          SMTP_HOST: "127.0.0.1",
          SMTP_PORT: smtpPort,
          SMTP_FROM_ADDRESS: "platform@example.com",
        },
        f
      )

    beforeEach(async () => {
      await config.deleteConfig(ConfigType.SMTP)
    })

    afterEach(async () => {
      await config.saveSmtpConfig({
        host: "127.0.0.1",
        port: smtpPort,
        secure: false,
        from: "test@example.com",
      })
    })

    it.each([
      { purpose: EmailTemplatePurpose.CUSTOM, automation: undefined },
      { purpose: EmailTemplatePurpose.CUSTOM, automation: false },
      { purpose: EmailTemplatePurpose.WELCOME, automation: undefined },
      { purpose: EmailTemplatePurpose.INVITATION, automation: undefined },
    ] as const)(
      "rejects $purpose emails when automation is $automation",
      async ({ purpose, automation }) => {
        const res = await withPlatformSmtp(() =>
          config.api.emails.sendEmail(
            {
              email: "to@example.com",
              replyTo: "reply@example.com",
              subject: "Test",
              purpose,
              contents: "Hello, world!",
              automation,
            },
            { status: 400 }
          )
        )

        expect(res.message).toBe(
          "Sending email requires your own SMTP configuration"
        )
        expect(mailserver.emailCount).toBe(0)
      }
    )

    it("still sends password recovery emails", async () => {
      const email = await withPlatformSmtp(() =>
        captureEmail(mailserver, async () => {
          await config.request
            .post(`/api/global/auth/${config.getTenantId()}/reset`)
            .send({ email: config.user!.email })
            .expect(200)
        })
      )

      expect(email.subject).toBe("Budibase platform password reset")
      expect(email.to).toEqual([{ address: config.user!.email, name: "" }])
      expect(email.from).toEqual([
        { address: "platform@example.com", name: "" },
      ])
    })

    it("sends custom emails when self-hosted", async () => {
      config.selfHosted()
      try {
        const email = await withPlatformSmtp(() =>
          captureEmail(mailserver, async () => {
            await config.api.emails.sendEmail({
              email: "to@example.com",
              from: "from@example.com",
              subject: "Test",
              purpose: EmailTemplatePurpose.CUSTOM,
              contents: "Hello, world!",
            })
          })
        )

        expect(email.html).toContain("Hello, world!")
        expect(email.from).toEqual([{ address: "from@example.com", name: "" }])
      } finally {
        config.cloudHosted()
      }
    })
  })

  it("can send a calendar invite", async () => {
    const startTime = new Date()
    const endTime = new Date()

    const email = await captureEmail(mailserver, async () => {
      await config.api.emails.sendEmail({
        email: "to@example.com",
        subject: "Test",
        purpose: EmailTemplatePurpose.CUSTOM,
        contents: "Hello, world!",
        invite: {
          startTime,
          endTime,
          summary: "Summary",
          location: "Location",
          url: "http://example.com",
        },
      })
    })

    const calendarContent = email.attachments
      .find(attachment => attachment.contentType === "text/calendar")
      ?.content.toString()

    // Reference iCal invite:
    //   BEGIN:VCALENDAR
    //   VERSION:2.0
    //   PRODID:-//sebbo.net//ical-generator//EN
    //   NAME:Invite
    //   X-WR-CALNAME:Invite
    //   BEGIN:VEVENT
    //   UID:2b5947b7-ec5a-4341-8d70-8d8130183f2a
    //   SEQUENCE:0
    //   DTSTAMP:20200101T000000Z
    //   DTSTART:20200101T000000Z
    //   DTEND:20200101T000000Z
    //   SUMMARY:Summary
    //   LOCATION:Location
    //   URL;VALUE=URI:http://example.com
    //   END:VEVENT
    //   END:VCALENDAR
    expect(calendarContent).toContain("BEGIN:VCALENDAR")
    expect(calendarContent).toContain("BEGIN:VEVENT")
    expect(calendarContent).toContain("UID:")
    expect(calendarContent).toContain("SEQUENCE:0")
    expect(calendarContent).toContain("SUMMARY:Summary")
    expect(calendarContent).toContain("LOCATION:Location")
    expect(calendarContent).toContain("URL;VALUE=URI:http://example.com")
    expect(calendarContent).toContain("END:VEVENT")
    expect(calendarContent).toContain("END:VCALENDAR")

    const formatDate = (date: Date) =>
      date.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z"

    expect(calendarContent).toContain(`DTSTAMP:${formatDate(startTime)}`)
    expect(calendarContent).toContain(`DTSTART:${formatDate(startTime)}`)
    expect(calendarContent).toContain(`DTEND:${formatDate(endTime)}`)
  })

  it("Should parse valid markdown content from automation steps into valid HTML.", async () => {
    // Basic verification that the markdown is being processed.
    const email = await captureEmail(mailserver, async () => {
      const res = await config.api.emails.sendEmail({
        email: "to@example.com",
        subject: "Test",
        userId: config.user!._id,
        contents: `test@home.com [Call Me!](tel:1111111)`,
        purpose: EmailTemplatePurpose.CUSTOM,
      })
      expect(res.message).toBeDefined()
    })

    const $ = cheerio.load(email.html)

    // Verify the email body rendered
    const emailBody = $("td.email-body").first()
    expect(emailBody.length).toBe(1)

    // Verify a valid link was generated and is queryable
    const emailLink = $("a[href^='mailto:']").first()
    expect(emailLink.length).toBe(1)
    expect(emailLink.text()).toBe("test@home.com")

    // Verify the markdown link has been built correctly
    const phoneLink = $("a[href^='tel:']").first()
    expect(phoneLink.length).toBe(1)
    expect(phoneLink.text()).toBe("Call Me!")
    expect(phoneLink.attr("href")).toBe("tel:1111111")
  })

  it("Should ignore invalid markdown content and return nothing", async () => {
    // The only failure case for a parse with marked is 'undefined'
    // It should be caught and resolve to nothing.
    const email = await captureEmail(mailserver, async () => {
      const res = await config.api.emails.sendEmail({
        email: "to@example.com",
        subject: "Test",
        userId: config.user!._id,
        contents: undefined,
        purpose: EmailTemplatePurpose.CUSTOM,
      })
      expect(res.message).toBeDefined()
    })

    const $ = cheerio.load(email.html)
    const emailBody = $("td.email-body").first()
    expect(emailBody.length).toBe(1)

    const bodyText = emailBody.text().trim()
    expect(bodyText).toBe("")
  })

  it("Should render a mixture of content. Plain text, markdown and HTML", async () => {
    // A more involved check to ensure all content types are still respected
    const email = await captureEmail(mailserver, async () => {
      const res = await config.api.emails.sendEmail({
        email: "to@example.com",
        subject: "Test",
        userId: config.user!._id,
        contents: `<div class="html-content"><strong>Some content</strong></div>

# A heading
 - This should be list entry 1
 - This should be list entry 2

Some plain text`,
        purpose: EmailTemplatePurpose.CUSTOM,
      })
      expect(res.message).toBeDefined()
    })

    const $ = cheerio.load(email.html)
    const emailBody = $("td.email-body").first()
    expect(emailBody.length).toBe(1)

    const divEle = emailBody.find("div.html-content").first()
    expect(divEle.length).toBe(1)
    expect(divEle.text()).toBe("Some content")

    const heading = emailBody.find("h1").first()
    expect(heading.length).toBe(1)
    expect(heading.text()).toBe("A heading")

    // Both list items rendered
    const listEles = emailBody.find("ul li")
    expect(listEles.length).toBe(2)

    const plainText = emailBody.find("p")
    expect(plainText.length).toBe(1)
    expect(plainText.text()).toBe("Some plain text")
  })

  it("Should only parse markdown content for the CUSTOM email template used in automation steps", async () => {
    const email = await captureEmail(mailserver, async () => {
      const res = await config.api.emails.sendEmail({
        email: "to@example.com",
        subject: "Test",
        userId: config.user!._id,
        purpose: EmailTemplatePurpose.INVITATION,
      })
      expect(res.message).toBeDefined()
    })

    const $ = cheerio.load(email.html)
    const emailBody = $("td.email-body").first()
    expect(emailBody.length).toBe(1)

    const heading = emailBody.find("h1").first()
    expect(heading.length).toBe(1)
    // The email should not be parsed as markdown.
    expect(heading.text()).toBe("Hi, to@example.com!")
  })
})
