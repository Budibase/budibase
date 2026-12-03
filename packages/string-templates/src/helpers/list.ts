import { date, difference, duration, durationFromNow } from "./date"
import {
  type PropertyPath,
  getSafeObject,
  getSafeProperty,
  pickSafeProperties,
} from "./safeProperty"
import { pluckCollection } from "./pluck"

/* 
@budibase/handlebars-helpers is not treeshakeable, so we can't use the barrel files. 
Otherwise, we have issues when generating the isolated-vm bundle because of the treeshaking
*/
/* eslint-disable local-rules/no-budibase-imports */
// @ts-expect-error
import math from "@budibase/handlebars-helpers/lib/math"
// @ts-expect-error
import array from "@budibase/handlebars-helpers/lib/array"
// @ts-expect-error
import number from "@budibase/handlebars-helpers/lib/number"
// @ts-expect-error
import url from "@budibase/handlebars-helpers/lib/url"
// @ts-expect-error
import string from "@budibase/handlebars-helpers/lib/string"
// @ts-expect-error
import comparison from "@budibase/handlebars-helpers/lib/comparison"
// @ts-expect-error
import object from "@budibase/handlebars-helpers/lib/object"
// @ts-expect-error
import regex from "@budibase/handlebars-helpers/lib/regex"
// @ts-expect-error
import uuid from "@budibase/handlebars-helpers/lib/uuid"
/* eslint-enable local-rules/no-budibase-imports */

// https://github.com/evanw/esbuild/issues/56
const externalCollections = {
  math,
  array,
  number,
  url,
  string,
  comparison,
  object,
  regex,
  uuid,
}

export const helpersToRemoveForJs = ["sortBy", "map"]

const addedHelpers = {
  date: date,
  difference: difference,
  duration: duration,
  durationFromNow: durationFromNow,
}

let helpers: Record<string, any>

export function getJsHelperList() {
  if (helpers) {
    return helpers
  }

  helpers = {}
  for (let collection of Object.values(externalCollections)) {
    for (let [key, func] of Object.entries<any>(collection)) {
      // Handlebars injects the hbs options to the helpers by default. We are adding an empty {} as a last parameter to simulate it
      helpers[key] = (...props: any) => func(...props, {})
    }
  }
  helpers = {
    ...helpers,
    ...addedHelpers,
    get: (path: PropertyPath, context: object) =>
      getSafeProperty({ context, path }),
    getObject: (path: string, context: object) =>
      getSafeObject({ context, path }),
    pluck: (values: object, path: PropertyPath) =>
      pluckCollection({ values, path }),
    pick: (properties: string | string[], context: object) =>
      pickSafeProperties({ context, properties }),
  }

  for (const toRemove of helpersToRemoveForJs) {
    delete helpers[toRemove]
  }
  Object.freeze(helpers)
  return helpers
}

// The server VM has historically exposed map to JavaScript bindings.
export const getIsolatedVmHelpers = () => ({
  ...getJsHelperList(),
  map: array.map,
})
