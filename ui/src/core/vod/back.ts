/** What Back does in the on-demand player: close a real submenu, otherwise leave. */
export function vodBack(open: { typing: boolean; info: boolean }): 'closeEntry' | 'closeInfo' | 'exit' {
  // Audio and subtitle lists are pickers and handle their own Back.
  if (open.typing) return 'closeEntry';
  if (open.info) return 'closeInfo';
  return 'exit';
}
