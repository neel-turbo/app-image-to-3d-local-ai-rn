/**
 * The Module Federation "contract" between the shell and mini apps.
 *
 * - Every native library lives ONLY in the host binary; mini apps consume them
 *   as shared singletons (they can't ship native code over the air).
 * - Our own @threed/* packages are singletons too, so there is exactly one
 *   Redux store, one theme, one analytics session and one OTA controller.
 * - The host shares them eagerly (they're in the main bundle); mini apps
 *   share lazily so their bundles only contain fallbacks.
 */
const dependencies = require('./shared-deps.json');

/**
 * @param {{eager?: boolean}} options eager: true for the host, false for mini apps
 */
function getSharedDependencies({eager = true} = {}) {
  return Object.fromEntries(
    Object.entries(dependencies).map(([name, {version}]) => [
      name,
      {singleton: true, eager, version, requiredVersion: version},
    ]),
  );
}

module.exports = {getSharedDependencies, sharedDependencyNames: Object.keys(dependencies), dependencies};
