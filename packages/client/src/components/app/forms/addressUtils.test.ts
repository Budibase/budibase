import { describe, expect, it } from "vitest"
import {
  COUNTRIES,
  EMPTY_ADDRESS,
  getCountryOptions,
  isAddressValueEmpty,
  normaliseAddressValue,
  parseAddressDefaultValue,
  updateAddressField,
} from "./addressUtils"

describe("addressUtils", () => {
  describe("normaliseAddressValue", () => {
    it("returns an empty address object for null or undefined", () => {
      expect(normaliseAddressValue(null)).toEqual(EMPTY_ADDRESS)
      expect(normaliseAddressValue(undefined)).toEqual(EMPTY_ADDRESS)
    })

    it("fills missing fields with empty strings for partial objects", () => {
      expect(
        normaliseAddressValue({
          address: "10 Downing Street",
          city: "London",
        })
      ).toEqual({
        address: "10 Downing Street",
        addressLine2: "",
        city: "London",
        state: "",
        postalCode: "",
        country: "",
      })
    })

    it("parses valid JSON strings and handles invalid JSON strings", () => {
      expect(
        normaliseAddressValue('{"city":"Austin","postalCode":"78701"}')
      ).toEqual({
        address: "",
        addressLine2: "",
        city: "Austin",
        state: "",
        postalCode: "78701",
        country: "",
      })
      expect(normaliseAddressValue("not-json")).toEqual(EMPTY_ADDRESS)
    })
  })

  describe("parseAddressDefaultValue", () => {
    it("returns EMPTY_ADDRESS when defaultValue is empty or invalid", () => {
      expect(parseAddressDefaultValue(undefined)).toBe(EMPTY_ADDRESS)
      expect(parseAddressDefaultValue("")).toBe(EMPTY_ADDRESS)
      expect(parseAddressDefaultValue("{}")).toBe(EMPTY_ADDRESS)
    })

    it("returns a normalised object when defaultValue contains values", () => {
      expect(parseAddressDefaultValue('{"country":"United Kingdom"}')).toEqual({
        ...EMPTY_ADDRESS,
        country: "United Kingdom",
      })
    })
  })

  describe("isAddressValueEmpty", () => {
    it.each([
      null,
      undefined,
      {},
      EMPTY_ADDRESS,
      {
        address: "  ",
        addressLine2: "",
        city: "",
        state: "",
        postalCode: "",
        country: "",
      },
    ])("returns true for empty value %j", value => {
      expect(isAddressValueEmpty(value)).toBe(true)
    })

    it("returns false when any field is populated", () => {
      expect(
        isAddressValueEmpty({
          ...EMPTY_ADDRESS,
          address: "221B Baker Street",
        })
      ).toBe(false)
    })
  })

  describe("updateAddressField", () => {
    it("updates the targeted field without overwriting other fields or mutating input", () => {
      const initial = {
        address: "123 Main St",
        addressLine2: "Suite 4B",
        city: "Austin",
        state: "TX",
        postalCode: "78701",
        country: "United States",
      }
      const updated = updateAddressField(initial, "city", "Dallas")

      expect(updated).toEqual({
        address: "123 Main St",
        addressLine2: "Suite 4B",
        city: "Dallas",
        state: "TX",
        postalCode: "78701",
        country: "United States",
      })
      expect(initial.city).toBe("Austin")
    })

    it("converts null or undefined updates to empty string", () => {
      const initial = {
        ...EMPTY_ADDRESS,
        addressLine2: "Apt 2",
      }
      expect(updateAddressField(initial, "addressLine2", null)).toEqual(
        EMPTY_ADDRESS
      )
    })
  })

  describe("getCountryOptions", () => {
    it("includes standard countries and preserves custom current values", () => {
      expect(COUNTRIES).toContain("United Kingdom")
      expect(COUNTRIES).toContain("United States")
      expect(getCountryOptions("United Kingdom")).toStrictEqual([...COUNTRIES])
      expect(getCountryOptions("Custom Territory")[0]).toBe("Custom Territory")
    })
  })
})
