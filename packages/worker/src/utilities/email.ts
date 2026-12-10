import env from "../environment"
import { TemplateType } from "../constants"
import { getTemplateByPurpose, EmailTemplates } from "../constants/templates"
import { getSettingsTemplateContext } from "./templates"
import { processString } from "@budibase/string-templates"
import {
  type SendEmailOpts,
  SMTPInnerConfig,
  EmailTemplatePurpose,
  User,
} from "@budibase/types"
import { configs, cache, objectStore, HTTPError } from "@budibase/backend-core"
import ical from "ical-generator"
import _ from "lodash"
import { marked } from "marked"

import nodemailer from "nodemailer"
import SMTPTransport from "nodemailer/lib/smtp-transport"

const TEST_MODE = env.ENABLE_EMAIL_TEST_MODE && env.isDev()
const TYPE = TemplateType.EMAIL

const FULL_EMAIL_PURPOSES = [
  EmailTemplatePurpose.INVITATION,
  EmailTemplatePurpose.WORKSPACE_INVITATION,
  EmailTemplatePurpose.PASSWORD_RECOVERY,
  EmailTemplatePurpose.WELCOME,
  EmailTemplatePurpose.CUSTOM,
]

function createSMTPTransport(config?: SMTPInnerConfig) {
  let options: SMTPTransport.Options
  let secure = config?.secure
  // default it if not specified
  if (secure == null) {
    secure = config?.port === 465
  }
  if (!TEST_MODE) {
    options = {
      port: config?.port,
      host: config?.host,
      secure: secure,
      auth: config?.auth,
    }
    options.tls = {
      rejectUnauthorized: env.SMTP_REJECT_UNAUTHORIZED !== "true",
    }
    if (config?.connectionTimeout) {
      options.connectionTimeout = config.connectionTimeout
    }
  } else {
    options = {
      port: 587,
      host: "smtp.ethereal.email",
      secure: false,
      auth: {
        user: "irma.stehr61@ethereal.email",
        pass: "qrpvnHWBqPEKPfFytS",
      },
    }
  }
  return nodemailer.createTransport(options)
}

/**
 * Builds an email using handlebars and the templates found in the system (default or otherwise).
 * @param purpose the purpose of the email being built, e.g. invitation, password reset.
 * @param email the address which it is being sent to for contextual purposes.
 * @param context the context which is being used for building the email (hbs context).
 * @param user if being sent to an existing user then the object can be provided for context.
 * @param contents if using a custom template can supply contents for context.
 * @return returns the built email HTML if all provided parameters were valid.
 */
async function buildEmail(
  purpose: EmailTemplatePurpose,
  email: string,
  context: Record<string, any>,
  { user, contents }: { user?: User; contents?: string } = {}
) {
  // this isn't a full email
  if (FULL_EMAIL_PURPOSES.indexOf(purpose) === -1) {
    throw `Unable to build an email of type ${purpose}`
  }
  let [base, body] = await Promise.all([
    getTemplateByPurpose(TYPE, EmailTemplatePurpose.BASE),
    getTemplateByPurpose(TYPE, purpose),
  ])

  // Change from branding to core
  let core = EmailTemplates[EmailTemplatePurpose.CORE]

  if (!base || !body || !core) {
    throw "Unable to build email, missing base components"
  }

  let name: string | undefined
  if (user && user.firstName) {
    name = user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName
  }
  context = {
    ...context,
    contents:
      purpose === EmailTemplatePurpose.CUSTOM
        ? marked.parse(contents || "")
        : contents,
    email,
    name,
    user: user || {},
  }

  // this should now be the core email HTML
  return processString(base.contents, {
    ...context,
    body: await processString(core + body?.contents, context),
  })
}

/**
 * Checks if a SMTP config exists based on passed in parameters.
 * @return returns true if there is a configuration that can be used.
 */
export async function isEmailConfigured() {
  // when "testing" or smtp fallback is enabled simply return true
  if (TEST_MODE || env.SMTP_FALLBACK_ENABLED) {
    return true
  }
  const config = await configs.getSMTPConfig()
  return config != null
}

/**
 * Given an email address and an email purpose this will retrieve the SMTP configuration and
 * send an email using it.
 * @param email The email address to send to.
 * @param purpose The purpose of the email being sent (e.g. reset password).
 * @param opts The options for sending the email.
 * @return returns details about the attempt to send email, e.g. if it is successful; based on
 * nodemailer response.
 */
export async function sendEmail(
  email: string,
  purpose: EmailTemplatePurpose,
  opts: SendEmailOpts
) {
  const config = await configs.getSMTPConfig(opts?.automation)
  if (!config && !TEST_MODE) {
    throw "Unable to find SMTP configuration."
  }
  if (opts.requireTenantSmtp && !env.SELF_HOSTED && config?.fallback) {
    throw new HTTPError(
      "Sending email requires your own SMTP configuration",
      400
    )
  }
  const transport = createSMTPTransport(config)
  // if there is a link code needed this will retrieve it
  let code: string | null = null
  switch (purpose) {
    case EmailTemplatePurpose.PASSWORD_RECOVERY:
      if (!opts.user || !opts.user._id) {
        throw new HTTPError("User must be provided for password recovery.", 400)
      }
      code = await cache.passwordReset.createCode(opts.user._id, opts.info)
      break
    case EmailTemplatePurpose.INVITATION:
      code = await cache.invite.createCode(email, opts.info)
      break
  }
  const context = await getSettingsTemplateContext(purpose, code)
  if (opts.workspaceInvite) {
    // The template engine unwraps &amp; when inserting the body into the base template.
    Object.assign(
      context,
      _.mapValues(opts.workspaceInvite, value =>
        _.escape(value).replace(/&amp;/g, "&#38;")
      )
    )
  }

  const subjectTemplate = opts.subjectTemplate || config?.subject
  let message: Parameters<typeof transport.sendMail>[0] = {
    from: opts?.from || config?.from,
    subject:
      opts.subject ||
      (subjectTemplate && (await processString(subjectTemplate, context))),
    html: await buildEmail(purpose, email, context, {
      user: opts?.user,
      contents: opts?.contents,
    }),
  }
  if (opts?.attachments) {
    let attachments = await Promise.all(
      opts.attachments?.map(objectStore.processAutomationAttachment)
    )
    attachments = attachments.map(attachment => {
      return _.omit(attachment, "path")
    })
    message = { ...message, attachments }
  }

  message = {
    ...message,
    to: email,
    cc: opts?.cc,
    bcc: opts?.bcc,
    replyTo: opts?.replyTo,
  }

  if (opts?.invite) {
    const calendar = ical({
      name: "Invite",
    })
    calendar.createEvent({
      start: opts.invite.startTime,
      end: opts.invite.endTime,
      summary: opts.invite.summary,
      location: opts.invite.location,
      url: opts.invite.url,
    })
    message = {
      ...message,
      icalEvent: {
        method: "request",
        content: calendar.toString(),
      },
    }
  }

  const response = await transport.sendMail(message)
  if (TEST_MODE) {
    console.log("Test email URL: " + nodemailer.getTestMessageUrl(response))
  }
  return response
}

/**
 * Given an SMTP configuration this runs it through nodemailer to see if it is in fact functional.
 * @param config an SMTP configuration - this is based on the nodemailer API.
 * @return returns true if the configuration is valid.
 */
export async function verifyConfig(config: SMTPInnerConfig) {
  const transport = createSMTPTransport(config)
  await transport.verify()
}
