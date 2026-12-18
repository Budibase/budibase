// Strategies are defined as [Popover]To[Anchor].
// They can apply for both horizontal and vertical alignment.
import { PopoverAlignment, type PopoverWidthMode } from "../constants"

type Strategy =
  | "StartToStart"
  | "EndToEnd"
  | "StartToEnd"
  | "EndToStart"
  | "MidPoint"
  | "ScreenEdge"

export interface Styles {
  maxHeight?: number
  minWidth?: number
  maxWidth?: number
  widthMode: PopoverWidthMode
  offset?: number
  left: number
  top: number
}

export type UpdateHandler = (
  anchorBounds: DOMRect,
  elementBounds: DOMRect,
  styles: Styles
) => Styles

interface Opts {
  anchor?: HTMLElement
  align: PopoverAlignment | `${PopoverAlignment}`
  maxHeight?: number
  maxWidth?: number
  minWidth?: number
  widthMode: PopoverWidthMode
  offset: number
  customUpdate?: UpdateHandler
  resizable: boolean
  wrap: boolean
  onScroll?: () => void
}

export default function positionDropdown(element: HTMLElement, opts: Opts) {
  let resizeObserver: ResizeObserver
  let latestOpts = opts

  // We need a static reference to this function so that we can properly
  // clean up the scroll listener.
  const scrollUpdate = (event: Event) => {
    if (event.target instanceof Node && element.contains(event.target)) {
      return
    }
    if (latestOpts.onScroll) {
      latestOpts.onScroll()
      return
    }
    updatePosition(latestOpts)
  }

  // Updates the position of the dropdown
  const updatePosition = (opts: Opts) => {
    const {
      anchor,
      align,
      maxHeight,
      maxWidth,
      minWidth,
      widthMode,
      offset = 5,
      customUpdate,
      resizable,
      wrap,
    } = opts
    if (!anchor) {
      return
    }

    // Compute bounds
    const anchorBounds = anchor.getBoundingClientRect()
    const elementBounds = element.getBoundingClientRect()
    const winWidth = window.innerWidth
    const winHeight = window.innerHeight
    const screenOffset = 8
    const fixedToAnchor = widthMode === "fixed-to-anchor"
    const minAnchor = widthMode === "min-to-anchor"
    let styles: Styles = {
      maxHeight,
      minWidth: fixedToAnchor || minAnchor ? anchorBounds.width : minWidth,
      maxWidth: fixedToAnchor ? anchorBounds.width : maxWidth,
      widthMode,
      left: 0,
      top: 0,
    }

    // Ignore all our logic for custom logic
    if (typeof customUpdate === "function") {
      styles = customUpdate(anchorBounds, elementBounds, {
        ...styles,
        offset: opts.offset,
      })
    }

    // Otherwise position ourselves as normal
    else {
      const shouldFitViewport =
        align === PopoverAlignment.Left &&
        widthMode === "no-anchor" &&
        resizable
      const endAlignedLeft = anchorBounds.right - elementBounds.width
      const leftOfAnchor = anchorBounds.left - elementBounds.width - offset
      const canFlipTo = (left: number) =>
        !shouldFitViewport || left >= screenOffset

      const applyHorizontalBounds = () => {
        const availableWidth = winWidth - 2 * screenOffset
        if (minWidth != null) {
          styles.minWidth = Math.min(minWidth, availableWidth)
        }
        styles.maxWidth = Math.min(maxWidth ?? availableWidth, availableWidth)

        const maxLeft = winWidth - elementBounds.width - screenOffset
        styles.left = Math.max(screenOffset, Math.min(styles.left, maxLeft))
      }

      // Checks if we overflow off the screen. We only report that we overflow
      // when the alternative dimension is larger than the one we are checking.
      const doesXOverflow = () => {
        const overflows = styles.left + elementBounds.width > winWidth
        return overflows && anchorBounds.left > winWidth - anchorBounds.right
      }
      const doesYOverflowBottom = () => {
        const overflows = styles.top + elementBounds.height > winHeight
        return overflows && anchorBounds.top > winHeight - anchorBounds.bottom
      }
      const doesYOverflowTop = () => {
        const overflows = styles.top < screenOffset
        return overflows && anchorBounds.bottom < winHeight - anchorBounds.top
      }

      // Applies a dynamic max height constraint if appropriate
      const applyMaxHeight = (height: number) => {
        if (!styles.maxHeight && resizable) {
          styles.maxHeight = height
        }
      }

      // Applies the X strategy to our styles
      const applyXStrategy = (strategy: Strategy) => {
        switch (strategy) {
          case "StartToStart":
          default:
            styles.left = anchorBounds.left
            break
          case "EndToEnd":
            styles.left = endAlignedLeft
            break
          case "StartToEnd":
            styles.left = anchorBounds.right + offset
            break
          case "EndToStart":
            styles.left = leftOfAnchor
            break
          case "MidPoint":
            styles.left =
              anchorBounds.left +
              anchorBounds.width / 2 -
              elementBounds.width / 2
            break
          case "ScreenEdge":
            styles.left = winWidth - elementBounds.width - screenOffset
            break
        }
      }

      // Applies the Y strategy to our styles
      const applyYStrategy = (strategy: Strategy) => {
        switch (strategy) {
          case "StartToStart":
            styles.top = anchorBounds.top
            applyMaxHeight(winHeight - anchorBounds.top - screenOffset)
            break
          case "EndToEnd":
            styles.top = anchorBounds.bottom - elementBounds.height
            applyMaxHeight(anchorBounds.bottom - screenOffset)
            break
          case "StartToEnd":
          default:
            styles.top = anchorBounds.bottom + offset
            applyMaxHeight(winHeight - anchorBounds.bottom - screenOffset)
            break
          case "EndToStart":
            styles.top = anchorBounds.top - elementBounds.height - offset
            applyMaxHeight(anchorBounds.top - screenOffset)
            break
          case "MidPoint":
            styles.top =
              anchorBounds.top +
              anchorBounds.height / 2 -
              elementBounds.height / 2
            break
          case "ScreenEdge":
            styles.top = winHeight - elementBounds.height - screenOffset
            applyMaxHeight(winHeight - 2 * screenOffset)
            break
        }
      }

      // Applies top edge sticking when popover overflows above viewport
      const applyTopEdgeStick = () => {
        styles.top = screenOffset
        applyMaxHeight(winHeight - 2 * screenOffset)
      }

      // Determine X strategy
      if (align === PopoverAlignment.Right) {
        applyXStrategy("EndToEnd")
      } else if (
        align === PopoverAlignment.RightOutside ||
        align === PopoverAlignment.RightContextMenu
      ) {
        applyXStrategy("StartToEnd")
      } else if (
        align === PopoverAlignment.LeftOutside ||
        align === PopoverAlignment.LeftContextMenu
      ) {
        applyXStrategy("EndToStart")
      } else if (align === PopoverAlignment.Center) {
        applyXStrategy("MidPoint")
      } else {
        applyXStrategy("StartToStart")
      }

      // Determine Y strategy
      if (
        align === PopoverAlignment.RightOutside ||
        align === PopoverAlignment.LeftOutside
      ) {
        applyYStrategy("MidPoint")
      } else if (
        align === PopoverAlignment.RightContextMenu ||
        align === PopoverAlignment.LeftContextMenu
      ) {
        applyYStrategy("StartToStart")
        if (styles.top) {
          styles.top -= 5 // Manual adjustment for action menu padding
        }
      } else {
        applyYStrategy("StartToEnd")
      }

      // Handle screen overflow
      if (doesXOverflow()) {
        // Swap left to right
        if (align === PopoverAlignment.Left && canFlipTo(endAlignedLeft)) {
          applyXStrategy("EndToEnd")
        }
        // Swap right-outside to left-outside
        else if (align === PopoverAlignment.RightOutside) {
          applyXStrategy("EndToStart")
        }
      }
      if (doesYOverflowBottom()) {
        // If wrapping, lock to the bottom of the screen and also reposition to
        // the side to not block the anchor
        if (wrap) {
          applyYStrategy("MidPoint")
          if (doesYOverflowBottom()) {
            applyYStrategy("ScreenEdge")
          }
          applyXStrategy("StartToEnd")
          if (doesXOverflow()) {
            applyXStrategy(
              canFlipTo(leftOfAnchor) ? "EndToStart" : "StartToStart"
            )
          }
        }
        // Otherwise invert as normal
        else {
          // If using an outside strategy then lock to the bottom of the screen
          if (
            align === PopoverAlignment.LeftOutside ||
            align === PopoverAlignment.RightOutside
          ) {
            applyYStrategy("ScreenEdge")
          }
          // Otherwise flip above
          else {
            applyYStrategy("EndToStart")
          }
        }
      }
      // Handle top overflow for outside alignments
      if (doesYOverflowTop()) {
        if (
          align === PopoverAlignment.LeftOutside ||
          align === PopoverAlignment.RightOutside
        ) {
          applyTopEdgeStick()
        }
      }

      if (shouldFitViewport) {
        applyHorizontalBounds()
      }
    }

    for (const [key, value] of Object.entries(styles)) {
      const name = key as keyof Styles
      if (name === "widthMode") {
        continue
      }
      if (value != null) {
        element.style[name] = `${value}px`
      } else {
        element.style[name] = ""
      }
    }
  }

  // The actual svelte action callback which creates observers on the relevant
  // DOM elements
  const update = (newOpts: Opts) => {
    latestOpts = newOpts

    // Cleanup old state
    if (resizeObserver) {
      resizeObserver.disconnect()
    }

    // Do nothing if no anchor
    const { anchor } = newOpts
    if (!anchor) {
      return
    }

    // Observe both anchor and element and resize the popover as appropriate
    resizeObserver = new ResizeObserver(() => updatePosition(newOpts))
    resizeObserver.observe(anchor)
    resizeObserver.observe(element)
    resizeObserver.observe(document.body)
  }

  // Apply initial styles which don't need to change
  element.style.position = "fixed"
  element.style.zIndex = "9999"

  // Set up a scroll listener
  document.addEventListener("scroll", scrollUpdate, true)

  // Perform initial update
  update(opts)

  return {
    update,
    destroy() {
      // Cleanup
      if (resizeObserver) {
        resizeObserver.disconnect()
      }
      document.removeEventListener("scroll", scrollUpdate, true)
    },
  }
}
