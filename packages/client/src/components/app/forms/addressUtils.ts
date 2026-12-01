export type AddressValue = {
  address: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
}

export type AddressFieldKey = keyof AddressValue

export const ADDRESS_FIELD_KEYS: readonly AddressFieldKey[] = [
  "address",
  "addressLine2",
  "city",
  "state",
  "postalCode",
  "country",
]

export const EMPTY_ADDRESS: Readonly<AddressValue> = Object.freeze({
  address: "",
  addressLine2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "",
})

export const COUNTRIES: readonly string[] = [
  "Afghanistan",
  "Albania",
  "Algeria",
  "Andorra",
  "Angola",
  "Antigua and Barbuda",
  "Argentina",
  "Armenia",
  "Australia",
  "Austria",
  "Azerbaijan",
  "Bahamas",
  "Bahrain",
  "Bangladesh",
  "Barbados",
  "Belarus",
  "Belgium",
  "Belize",
  "Benin",
  "Bhutan",
  "Bolivia",
  "Bosnia and Herzegovina",
  "Botswana",
  "Brazil",
  "Brunei",
  "Bulgaria",
  "Burkina Faso",
  "Burundi",
  "Cabo Verde",
  "Cambodia",
  "Cameroon",
  "Canada",
  "Central African Republic",
  "Chad",
  "Chile",
  "China",
  "Colombia",
  "Comoros",
  "Congo",
  "Costa Rica",
  "Croatia",
  "Cuba",
  "Cyprus",
  "Czechia",
  "Democratic Republic of the Congo",
  "Denmark",
  "Djibouti",
  "Dominica",
  "Dominican Republic",
  "Ecuador",
  "Egypt",
  "El Salvador",
  "Equatorial Guinea",
  "Eritrea",
  "Estonia",
  "Eswatini",
  "Ethiopia",
  "Fiji",
  "Finland",
  "France",
  "Gabon",
  "Gambia",
  "Georgia",
  "Germany",
  "Ghana",
  "Greece",
  "Grenada",
  "Guatemala",
  "Guinea",
  "Guinea-Bissau",
  "Guyana",
  "Haiti",
  "Honduras",
  "Hungary",
  "Iceland",
  "India",
  "Indonesia",
  "Iran",
  "Iraq",
  "Ireland",
  "Israel",
  "Italy",
  "Jamaica",
  "Japan",
  "Jordan",
  "Kazakhstan",
  "Kenya",
  "Kiribati",
  "Kuwait",
  "Kyrgyzstan",
  "Laos",
  "Latvia",
  "Lebanon",
  "Lesotho",
  "Liberia",
  "Libya",
  "Liechtenstein",
  "Lithuania",
  "Luxembourg",
  "Madagascar",
  "Malawi",
  "Malaysia",
  "Maldives",
  "Mali",
  "Malta",
  "Marshall Islands",
  "Mauritania",
  "Mauritius",
  "Mexico",
  "Micronesia",
  "Moldova",
  "Monaco",
  "Mongolia",
  "Montenegro",
  "Morocco",
  "Mozambique",
  "Myanmar",
  "Namibia",
  "Nauru",
  "Nepal",
  "Netherlands",
  "New Zealand",
  "Nicaragua",
  "Niger",
  "Nigeria",
  "North Korea",
  "North Macedonia",
  "Norway",
  "Oman",
  "Pakistan",
  "Palau",
  "Palestine",
  "Panama",
  "Papua New Guinea",
  "Paraguay",
  "Peru",
  "Philippines",
  "Poland",
  "Portugal",
  "Qatar",
  "Romania",
  "Russia",
  "Rwanda",
  "Saint Kitts and Nevis",
  "Saint Lucia",
  "Saint Vincent and the Grenadines",
  "Samoa",
  "San Marino",
  "Sao Tome and Principe",
  "Saudi Arabia",
  "Senegal",
  "Serbia",
  "Seychelles",
  "Sierra Leone",
  "Singapore",
  "Slovakia",
  "Slovenia",
  "Solomon Islands",
  "Somalia",
  "South Africa",
  "South Korea",
  "South Sudan",
  "Spain",
  "Sri Lanka",
  "Sudan",
  "Suriname",
  "Sweden",
  "Switzerland",
  "Syria",
  "Taiwan",
  "Tajikistan",
  "Tanzania",
  "Thailand",
  "Timor-Leste",
  "Togo",
  "Tonga",
  "Trinidad and Tobago",
  "Tunisia",
  "Turkey",
  "Turkmenistan",
  "Tuvalu",
  "Uganda",
  "Ukraine",
  "United Arab Emirates",
  "United Kingdom",
  "United States",
  "Uruguay",
  "Uzbekistan",
  "Vanuatu",
  "Vatican City",
  "Venezuela",
  "Vietnam",
  "Yemen",
  "Zambia",
  "Zimbabwe",
]

const toRecord = (value: unknown): Record<string, unknown> | null => {
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) {
      return null
    }
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      return null
    }
    return null
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

const toFieldString = (value: unknown): string => {
  if (value == null) {
    return ""
  }
  return typeof value === "string" ? value : String(value)
}

export const normaliseAddressValue = (value: unknown): AddressValue => {
  const record = toRecord(value)
  if (!record) {
    return { ...EMPTY_ADDRESS }
  }
  return {
    address: toFieldString(record.address),
    addressLine2: toFieldString(record.addressLine2),
    city: toFieldString(record.city),
    state: toFieldString(record.state),
    postalCode: toFieldString(record.postalCode),
    country: toFieldString(record.country),
  }
}

export const parseAddressDefaultValue = (
  defaultValue: unknown
): AddressValue => {
  const record = toRecord(defaultValue)
  if (!record) {
    return EMPTY_ADDRESS
  }
  const normalised = normaliseAddressValue(record)
  return isAddressValueEmpty(normalised) ? EMPTY_ADDRESS : normalised
}

export const isAddressValueEmpty = (value: unknown): boolean => {
  const record = toRecord(value)
  if (!record) {
    return true
  }
  return Object.values(record).every(
    entry => entry == null || String(entry).trim() === ""
  )
}

export const updateAddressField = (
  current: unknown,
  key: AddressFieldKey,
  nextValue: string | null | undefined
): AddressValue => {
  const base = normaliseAddressValue(current)
  return {
    ...base,
    [key]: nextValue ?? "",
  }
}

export const getCountryOptions = (currentCountry?: string | null): string[] => {
  if (currentCountry && !COUNTRIES.includes(currentCountry)) {
    return [currentCountry, ...COUNTRIES]
  }
  return [...COUNTRIES]
}
