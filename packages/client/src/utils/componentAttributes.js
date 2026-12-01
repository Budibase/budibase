const getClassNames = classes => {
  if (typeof classes !== "string") {
    return []
  }
  return [
    ...new Set(
      classes
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean)
    ),
  ]
}

/**
 * Applies creator-configured selectors to the component's rendered root.
 * The component host uses `display: contents`, so putting attributes on it
 * would not provide a useful anchor target or layout element.
 */
export const componentAttributes = (host, attributes = {}) => {
  let target
  let addedClasses = []
  let previousId = null
  let observer
  let currentAttributes = attributes

  const clear = () => {
    if (!target) {
      return
    }
    addedClasses.forEach(className => target.classList.remove(className))
    addedClasses = []
    if (previousId !== null) {
      target.id = previousId
      previousId = null
    }
  }

  const apply = (nextAttributes = {}) => {
    currentAttributes = nextAttributes
    clear()
    target = host.firstElementChild
    if (!target) {
      observeRoot()
      return
    }

    getClassNames(nextAttributes.classes).forEach(className => {
      if (!target.classList.contains(className)) {
        target.classList.add(className)
        addedClasses.push(className)
      }
    })

    const id = nextAttributes.id?.trim()
    if (id && !/\s/.test(id)) {
      previousId = target.id
      target.id = id
    }
    observeRoot()
  }

  const observeRoot = () => {
    observer?.disconnect()
    observer = null
    const id = currentAttributes.id?.trim()
    const hasAttributes =
      getClassNames(currentAttributes.classes).length > 0 ||
      (id && !/\s/.test(id))
    if (!hasAttributes || !window.MutationObserver) {
      return
    }
    observer = new MutationObserver(() => {
      if (host.firstElementChild !== target) {
        apply(currentAttributes)
      }
    })
    observer.observe(host, { childList: true })
  }

  apply(attributes)

  return {
    update: apply,
    destroy: () => {
      observer?.disconnect()
      clear()
    },
  }
}

export { getClassNames }
