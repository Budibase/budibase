import { auth } from "@budibase/backend-core"
import Joi from "joi"
import * as controller from "../../controllers/global/users"
import {
  adminRoutes,
  builderOrAdminRoutes,
  cloudRestrictedRoutes,
  internalRoutes,
  loggedInRoutes,
} from "../endpointGroups"
import { users } from "../validation"

const OPTIONAL_STRING = Joi.string().optional().allow(null).allow("")

function buildAdminInitValidation() {
  return auth.joiValidator.body(
    Joi.object({
      email: Joi.string().required(),
      password: OPTIONAL_STRING,
      tenantId: Joi.string().required(),
      ssoId: Joi.string(),
      familyName: OPTIONAL_STRING,
      givenName: OPTIONAL_STRING,
    })
      .required()
      .unknown(false)
  )
}

function buildInviteValidation() {
  // prettier-ignore
  return auth.joiValidator.body(Joi.object({
    email: Joi.string().required(),
    userInfo: Joi.object().optional(),
  }).required())
}

function buildInviteMultipleValidation() {
  // prettier-ignore
  return auth.joiValidator.body(Joi.array().required().items(
    Joi.object({
      email: Joi.string(),
      userInfo: Joi.object().optional(),
    })
  ))
}

function buildInviteAcceptValidation() {
  // prettier-ignore
  return auth.joiValidator.body(Joi.object({
    inviteCode: Joi.string().required(),
    password: Joi.string().optional(),
    firstName: Joi.string().optional(),
    lastName: Joi.string().optional(),
    tenantId: Joi.string().optional(),
  }).required().unknown(true))
}

function buildChangeTenantOwnerEmailValidation() {
  return auth.joiValidator.body(
    Joi.object({
      newAccountEmail: Joi.string().required(),
      originalEmail: Joi.string().required(),
      tenantIds: Joi.array().items(Joi.string()).required(),
    }).required()
  )
}

function buildSearchValidation() {
  return auth.joiValidator.body(
    Joi.object({
      bookmark: Joi.string().optional(),
      query: Joi.object().unknown(true).optional(),
      appId: OPTIONAL_STRING,
      workspaceId: OPTIONAL_STRING,
      groupIds: Joi.array().items(Joi.string()).optional().allow(null),
      workspaceRoleId: OPTIONAL_STRING,
      limit: Joi.number().integer().min(1).strict().optional(),
      paginate: Joi.boolean().strict().optional(),
    })
      .required()
      .unknown(false)
  )
}

cloudRestrictedRoutes
  .post(
    "/api/global/users/sso",
    users.buildAddSsoSupport(),
    controller.addSsoSupport
  )
  .post(
    "/api/global/users/init",
    buildAdminInitValidation(),
    controller.adminUser
  )
  .put(
    "/api/global/users/tenant/owner",
    buildChangeTenantOwnerEmailValidation(),
    controller.changeTenantOwnerEmail
  )

adminRoutes
  .post(
    "/api/global/users/bulk",
    users.buildUserBulkUserValidation(),
    controller.bulkUpdate
  )
  .delete("/api/global/users/:id", controller.destroy)
  .get("/api/global/users/invites", controller.getUserInvites)
  .post("/api/global/users/invite", buildInviteValidation(), controller.invite)
  .post(
    "/api/global/users/multi/invite",
    buildInviteMultipleValidation(),
    controller.inviteMultiple
  )
  .post(
    "/api/global/users/multi/invite/delete",
    controller.removeMultipleInvites
  )
  .post("/api/global/users", users.buildUserSaveValidation(), controller.save)

builderOrAdminRoutes
  .post(
    "/api/global/users/:userId/workspace-invite",
    auth.joiValidator.body(
      Joi.object({
        role: Joi.string(),
        groupIds: Joi.array().items(Joi.string()).required(),
        promoteToAdmin: Joi.boolean().strict().required(),
        sendEmail: Joi.boolean().strict().required(),
      }).required()
    ),
    controller.inviteUserToWorkspace
  )
  .get("/api/global/users", controller.fetch)
  .get("/api/global/users/count/:workspaceId", controller.countByWorkspace)
  .get("/api/global/users/:id", controller.find)
  .post(
    "/api/global/users/invite/:code/:role",
    controller.addWorkspaceIdToInvite
  )
  .delete(
    "/api/global/users/invite/:code",
    controller.removeWorkspaceIdFromInvite
  )
  .post(
    "/api/global/users/:userId/permission/:role",
    controller.addUserToWorkspace
  )
  .delete(
    "/api/global/users/:userId/permission",
    controller.removeUserFromWorkspace
  )

loggedInRoutes
  // search can be used by any user now, to retrieve users for user column
  .post("/api/global/users/search", buildSearchValidation(), controller.search)
  // non-global endpoints
  .get("/api/global/users/invite/:code", controller.checkInvite)
  .post(
    "/api/global/users/invite/accept",
    buildInviteAcceptValidation(),
    controller.inviteAccept
  )
  .get("/api/global/users/accountholder", controller.accountHolderLookup)

internalRoutes.get("/api/global/users/tenant/:id", controller.tenantUserLookup)
