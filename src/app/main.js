// Entry point of the bundle. Placeholder for milestone 0; replaced by the real boot in milestone 5.
import { APP_VERSION, SCHEMA } from '../core/version.js'

const meta = document.querySelector('meta[name="planfile-build"]')
const build = meta ? meta.content : APP_VERSION
window.planfile = { version: APP_VERSION, build, schema: SCHEMA }
document.getElementById('planfile-app').textContent = 'Planfile ' + build
