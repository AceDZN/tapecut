import { ACCEPT_ATTR, importFiles } from '../../audio'
import { useEditor } from '../../store'

/** Import files and reveal the first new one in the sampler. */
export async function importAndReveal(files: File[] | FileList) {
  const list = Array.from(files)
  if (!list.length) return
  const added = await importFiles(list)
  if (added.length) useEditor.getState().setActiveSource(added[0].id)
}

export function openFilePicker() {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = ACCEPT_ATTR
  input.addEventListener('change', () => {
    if (input.files?.length) void importAndReveal(input.files)
  })
  input.click()
}
