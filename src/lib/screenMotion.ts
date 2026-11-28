const animations = new Set<Animation>()
let printing = false

function cancelScreenAnimations() {
  animations.forEach((animation) => animation.cancel())
  animations.clear()
}

window.addEventListener('beforeprint', () => {
  printing = true
  cancelScreenAnimations()
})
window.addEventListener('afterprint', () => {
  printing = false
})
const print = matchMedia('print')
print.addEventListener('change', () => {
  if (print.matches) cancelScreenAnimations()
})

export function animateScreen(
  element: HTMLElement,
  keyframes: Keyframe[],
  durationToken: string,
): Animation | undefined {
  if (printing || print.matches || element.closest('.print-root, .invoice-paper') || !element.animate) return
  const style = getComputedStyle(element)
  const duration = Number.parseFloat(style.getPropertyValue(durationToken))
  if (!duration) return
  const animation = element.animate(keyframes, { duration, easing: style.getPropertyValue('--ease-effects').trim() })
  animations.add(animation)
  const forget = () => animations.delete(animation)
  void animation.finished.then(forget, forget)
  return animation
}
