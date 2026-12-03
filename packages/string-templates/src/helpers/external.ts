// @ts-ignore we don't have types for it
import helpers from "@budibase/handlebars-helpers"

import { date, difference, duration, durationFromNow } from "./date"
import {
  HelperFunctionBuiltin,
  EXTERNAL_FUNCTION_COLLECTIONS,
} from "./constants"
import Handlebars from "handlebars"
import {
  type PropertyPath,
  getSafeObject,
  getSafeProperty,
  pickSafeProperties,
} from "./safeProperty"
import { pluckCollection } from "./pluck"

const ADDED_HELPERS = {
  date,
  duration,
  difference,
  durationFromNow,
}

export const externalCollections = EXTERNAL_FUNCTION_COLLECTIONS
export const addedHelpers = ADDED_HELPERS

export function registerAll(handlebars: typeof Handlebars) {
  for (let [name, helper] of Object.entries(ADDED_HELPERS)) {
    handlebars.registerHelper(name, helper)
  }
  let externalNames = []
  for (let collection of EXTERNAL_FUNCTION_COLLECTIONS) {
    // collect information about helper
    let hbsHelperInfo = helpers[collection]()
    for (let entry of Object.entries(hbsHelperInfo)) {
      const name = entry[0]
      // skip built-in functions and ones seen already
      if (
        HelperFunctionBuiltin.indexOf(name) !== -1 ||
        externalNames.indexOf(name) !== -1
      ) {
        continue
      }
      externalNames.push(name)
    }
    // attach it to our handlebars instance
    helpers[collection]({
      handlebars,
    })
  }
  handlebars.registerHelper(
    "get",
    (
      path: PropertyPath,
      context: object,
      options: Handlebars.HelperOptions
    ) => {
      if (!options) {
        return undefined
      }
      const value = getSafeProperty({ context, path })
      if (options?.fn) {
        return value ? options.fn(value) : options.inverse(context)
      }
      return value
    }
  )
  handlebars.registerHelper(
    "getObject",
    (path: string, context: object, options: Handlebars.HelperOptions) =>
      options ? getSafeObject({ context, path }) : {}
  )
  handlebars.registerHelper("pluck", (values: object, path: PropertyPath) =>
    pluckCollection({ values, path })
  )
  handlebars.registerHelper(
    "pick",
    (
      properties: string | string[],
      context: object,
      options: Handlebars.HelperOptions
    ) => {
      if (!options) {
        return {}
      }
      const result = pickSafeProperties({ context, properties })
      if (options?.fn) {
        return Object.keys(result).length
          ? options.fn(result)
          : options.inverse(context)
      }
      return result
    }
  )
  // add date external functionality
  externalHelperNames = externalNames.concat(Object.keys(ADDED_HELPERS))
}

export function unregisterAll(handlebars: typeof Handlebars) {
  for (let name of Object.keys(ADDED_HELPERS)) {
    handlebars.unregisterHelper(name)
  }
  for (let name of externalHelperNames) {
    handlebars.unregisterHelper(name)
  }
  externalHelperNames = []
}

export let externalHelperNames: any[] = []
