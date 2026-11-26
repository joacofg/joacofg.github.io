/** Holds `button` at the width of its longest label, so a label change never rewraps what sits beside it. */
export function reserveWidest(button: HTMLElement, labels: readonly string[]): void {
  const label = button.textContent;
  button.style.minWidth = '';
  let widest = 0;
  for (const text of labels) {
    button.textContent = text;
    widest = Math.max(widest, button.getBoundingClientRect().width);
  }
  button.textContent = label;
  button.style.minWidth = `${Math.ceil(widest)}px`;
}
