const { constants, copyFileSync, existsSync, readFileSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

// DefaultIcon is read by Explorer even when Lerche is closed. Keep icons outside app.asar.
function verifyIcons(root, associations) {
  const names = new Set(associations.map(({ icon }) => icon))
  for (const name of names) {
    const file = name + '.ico'
    const actual = readFileSync(join(root, 'resources', file))
    if (!actual.equals(readFileSync(join(__dirname, file))) ||
        actual.length < 22 || actual.readUInt32LE(0) !== 65536 || !actual.readUInt16LE(4)) {
      throw new Error('Invalid or stale Windows file icon: ' + file)
    }
  }
  console.log('Verified ' + names.size + ' Windows file icons in ' + root)
}

module.exports = verifyIcons
if (require.main === module) {
  if (!process.argv[2]) throw new Error('Pass the installed or unpacked Lerche folder')
  // Keep the deployment check usable after node_modules and build caches are gone.
  const root = process.argv[2]
  const icons = readdirSync(__dirname).filter((name) => name.endsWith('.ico') && name !== 'icon.ico')
  if (icons.length < 9) throw new Error('Incomplete source icon set')
  if (process.argv[3] === '--restore-missing') {
    if (!existsSync(join(root, 'Lerche.exe')) || !existsSync(join(root, 'resources', 'app.asar'))) {
      throw new Error('Expected a Lerche installation')
    }
    for (const file of icons) {
      const target = join(root, 'resources', file)
      if (!existsSync(target)) copyFileSync(join(__dirname, file), target, constants.COPYFILE_EXCL)
    }
  }
  verifyIcons(root, icons.map((file) => ({ icon: file.slice(0, -4) })))
}
