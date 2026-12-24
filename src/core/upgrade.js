// Replacing the app code in a workspace file (spec 12.3). Pure: used by the app, the CLI and the build.
import { PlanfileError } from './errors.js'
import { extractParts, parseDataText, spliceFile } from './format.js'

/** Compare two versions or build ids (`1.2.3` or `1.2.3+hash`) by their numeric dot segments: -1, 0 or 1. */
export function compareVersions(a, b) {
  const seg = (v) => String(v).split('+')[0].split('.').map((x) => parseInt(x, 10) || 0)
  const x = seg(a)
  const y = seg(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

/**
 * The text of `sourceHtml` (another Planfile file, the new app) carrying this workspace's data text and title.
 * Throws E_NOT_PLANFILE when the source is not a Planfile file, E_NEWER_SCHEMA when the source app's schema is
 * older than the data's, and E_OLDER_BUILD when the source build is older than `currentBuild` (unless `force`).
 */
export function replaceApp(sourceHtml, dataText, title, { force = false, currentBuild = null } = {}) {
  const parts = extractParts(sourceHtml)
  if (!parts) throw new PlanfileError('E_NOT_PLANFILE', 'the source is not a Planfile file')
  const data = parseDataText(dataText)
  if (parts.schema < data.schema) {
    throw new PlanfileError('E_NEWER_SCHEMA', 'the source app understands schema ' + parts.schema + ' but the data is schema ' + data.schema)
  }
  if (!force && currentBuild && compareVersions(parts.build, currentBuild) < 0) {
    throw new PlanfileError('E_OLDER_BUILD', 'the source build ' + parts.build + ' is older than ' + currentBuild)
  }
  return spliceFile(sourceHtml, dataText, title)
}
