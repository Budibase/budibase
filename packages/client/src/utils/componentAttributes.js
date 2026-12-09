const getClassNames = classes => {
  return typeof classes === "string"
    ? [...new Set(classes.split(/[\s,]+/).filter(Boolean))]
    : []
}

export const getCustomId = value => {
  const id = typeof value === "string" ? value.trim() : ""
  return id && !/\s/.test(id) ? id : undefined
}

const restoreFragmentTarget = target => {
  const document = target.ownerDocument
  const window = document.defaultView
  const hash = window?.location.hash
  if (!hash || target.matches(":target")) {
    return
  }

  const fragment = hash.slice(1)
  let decodedFragment = fragment
  try {
    decodedFragment = decodeURIComponent(fragment)
  } catch {
    // A literal percent sign can be part of an HTML ID.
  }
  if (
    (fragment === target.id || decodedFragment === target.id) &&
    document.getElementById(target.id) === target
  ) {
    // The browser may have resolved the fragment before the app rendered.
    window.location.replace(hash)
  }
}

/**
 * Applies creator-configured selectors to the component's rendered root.
 * The component host uses `display: contents`, so putting attributes on it
 * would not provide a useful anchor target or layout element.
 */
export const componentAttributes = (host, attributes = {}) => {
  let targets = []
  let addedClasses = new Map()
  let idTarget
  let previousId = null
  let hadIdAttribute = false
  let observer
  let classNames = []
  let id

  const clear = () => {
    addedClasses.forEach((classNames, target) => {
      target.classList.remove(...classNames)
    })
    addedClasses = new Map()
    if (previousId !== null && idTarget) {
      if (hadIdAttribute) {
        idTarget.id = previousId
      } else {
        idTarget.removeAttribute("id")
      }
      previousId = null
    }
    hadIdAttribute = false
    idTarget = null
  }

  const apply = () => {
    clear()
    targets = [...host.children]
    if (!targets.length) {
      observeRoot()
      return
    }

    targets.forEach(target => {
      const classesToAdd = classNames.filter(
        className => !target.classList.contains(className)
      )
      target.classList.add(...classesToAdd)
      addedClasses.set(target, classesToAdd)
    })

    if (id) {
      idTarget = targets[0]
      previousId = idTarget.id
      hadIdAttribute = idTarget.hasAttribute("id")
      idTarget.id = id
      restoreFragmentTarget(idTarget)
    }
    observeRoot()
  }

  const observeRoot = () => {
    observer?.disconnect()
    observer = null
    const hasAttributes = classNames.length > 0 || id
    if (!hasAttributes || !window.MutationObserver) {
      return
    }
    observer = new MutationObserver(() => {
      if (
        host.children.length !== targets.length ||
        [...host.children].some((target, index) => target !== targets[index])
      ) {
        apply()
      } else if (!selectorsAreApplied()) {
        apply()
      }
    })
    observer.observe(host, { childList: true })
    targets.forEach(target => {
      observer.observe(target, {
        attributes: true,
        attributeFilter: ["class", "id"],
      })
    })
  }

  const selectorsAreApplied = () => {
    return (
      targets.every(target =>
        classNames.every(className => target.classList.contains(className))
      ) &&
      (!id || targets[0]?.id === id)
    )
  }

  const update = (attributes = {}) => {
    classNames = getClassNames(attributes.classes)
    id = getCustomId(attributes.id)
    apply()
  }

  update(attributes)

  return {
    update,
    destroy: () => {
      observer?.disconnect()
      clear()
    },
  }
}

export { getClassNames }
