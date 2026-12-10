import { mocks } from "@budibase/backend-core/tests"
import * as pro from "@budibase/pro"
import { init as dbInit } from "../../db"

mocks.licenses.init(pro)
mocks.licenses.useUnlimited()
dbInit()
