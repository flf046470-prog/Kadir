/**
 * Loaded into the server by `check:restart` (`--import`): Meta's store is the one the check runs. It is out
 * here so that the server itself has no way of being pointed at another store.
 */
const real = globalThis.fetch;
globalThis.fetch = (url, init) => real(String(url).replace('https://graph.oculus.com', process.env.KC_FAKE_STORE), init);
