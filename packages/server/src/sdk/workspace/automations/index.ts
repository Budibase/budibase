import * as save from "./save"
import * as crud from "./crud"
import * as webhook from "./webhook"
import * as utils from "./utils"
import * as execution from "./execution"

export default {
  ...save,
  ...crud,
  webhook,
  utils,
  execution,
}
