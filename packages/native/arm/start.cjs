// Read by the package's own Node before the package's own first script, which sets the server to the one it was built for.
process.env.KC_CHECK = '1';
process.env.KC_ONLINE_ORIGIN = process.env.KC_ARM_ORIGIN ?? '';
if (require('node:worker_threads').isMainThread) require('../check.cjs');
