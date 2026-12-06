// Loaded before every test file in every workspace. Tests never call the public map services, or
// anything else on the network: a test that needs an answer passes a fake in. This makes an
// accidental real request fail loudly instead of quietly depending on someone else's server.
globalThis.fetch = (input) => Promise.reject(new Error(`A test tried to fetch ${String(input instanceof Request ? input.url : input)}. Tests must not use the network: pass a fake in.`));
