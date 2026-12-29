import * as reconcile from "./reconcile"
import * as save from "./save"
import { populateExternalTableSchemas } from "./validation"
import * as getters from "./getters"
import * as create from "./create"
import * as updates from "./update"
import * as utils from "./utils"
import { migrate } from "./migration"
import * as sqs from "./internal/sqs"
import { duplicate } from "./duplicate"

export default {
  ...reconcile,
  ...save,
  populateExternalTableSchemas,
  ...create,
  ...updates,
  ...getters,
  ...utils,
  migrate,
  sqs,
  duplicate,
}
