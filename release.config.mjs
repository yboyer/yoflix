// biome-ignore lint/correctness/noUndeclaredDependencies: The release action installs this package.
import { createReleaseConfig } from '@yboyer/semantic-release-config'

export default createReleaseConfig({
  npm: { npmPublish: false },
  gitAssets: ['package.json', 'package-lock.json'],
})
