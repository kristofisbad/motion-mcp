// A file dropped on a page makes Chromium open it in place of the panel. The
// composer handles its own drops first (it prevents the default); everywhere
// else the drop is refused.
export function blockFileDrops(target: Pick<Window, "addEventListener">): void {
  for (const name of ["dragenter", "dragover", "drop"] as const)
    target.addEventListener(name, (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    });
}
