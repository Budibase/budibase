import sdk from "../sdk"
import { getNativeTable } from "./tools/tables"

export const createComponentValidator = () =>
  sdk.screens.createComponentValidator({ getTable: getNativeTable })
