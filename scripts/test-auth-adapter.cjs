/* Public-contract tests for the browser auth adapter. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'nyc-auth-adapter.js'), 'utf8');

function harness({ auth, location = 'https://midlane.test/' } = {}) {
  const values = Object.create(null);
  const storage = {
    getItem: key => values[key] || null,
    setItem: (key, value) => { values[key] = String(value); },
    removeItem: key => { delete values[key]; },
  };
  const calls = [];
  const context = {
    window: {
      localStorage: storage,
      MIDLANE_SUPABASE_URL: 'https://supabase.test',
      MIDLANE_SUPABASE_PUBLISHABLE_KEY: 'publishable-test',
      location: new URL(location),
      history: { replaceState: (_a, _b, next) => { context.window.location = new URL(next, context.window.location.href); } },
      __MIDLANE_SUPABASE_CREATE_CLIENT__: () => ({ auth }),
    },
    URL,
    URLSearchParams,
    Promise,
    setTimeout,
    clearTimeout,
    console,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { authApi: context.window.MidlaneNYCAuth, calls, storage, context };
}

(async () => {
  let signUpCalls = 0;
  const auth = {
    getSession: async () => ({ data: { session: null }, error: null }),
    signInAnonymously: async () => { signUpCalls++; return { data: { session: { access_token: 'anon-token', user: { id: 'anon-uid', is_anonymous: true } } }, error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  };
  const { authApi } = harness({ auth });
  const state = await authApi.ensureGuest();
  assert.strictEqual(signUpCalls, 1, 'no recoverable session should create one anonymous session');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(state)), { connected: true, uid: 'anon-uid', isAnonymous: true, email: '', name: '', error: '' });
  assert.strictEqual(authApi.session().access_token, 'anon-token');
  console.log('Auth adapter contract checks passed.');

  let exchanged = 0;
  let signedUp = 0;
  const callbackAuth = {
    exchangeCodeForSession: async code => { exchanged++; assert.strictEqual(code, 'oauth-code'); return { data: { session: { access_token: 'google-token', user: { id: 'google-uid', email: 'a@example.com', user_metadata: { full_name: 'A User' } } } }, error: null }; },
    getSession: async () => ({ data: { session: null }, error: null }),
    signUp: async () => { signedUp++; return { data: { session: null }, error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  };
  const callback = harness({ auth: callbackAuth, location: 'https://midlane.test/?code=oauth-code&invite=ABC' });
  const callbackState = await callback.authApi.ensureGuest();
  assert.strictEqual(exchanged, 1, 'OAuth callback must exchange before guest creation');
  assert.strictEqual(signedUp, 0, 'successful OAuth callback must not create an anonymous UID');
  assert.strictEqual(callbackState.uid, 'google-uid');
  assert.strictEqual(callback.context.window.location.search, '?invite=ABC');

  const legacyStore = JSON.stringify({ access_token: 'legacy-token', refresh_token: 'legacy-refresh', user: { id: 'legacy-uid' } });
  let migrated = 0;
  const legacy = harness({ auth: {
    getSession: async () => ({ data: { session: null }, error: null }),
    setSession: async value => { migrated++; assert.strictEqual(value.access_token, 'legacy-token'); return { data: { session: { access_token: 'sdk-token', user: { id: 'legacy-uid' } } }, error: null }; },
    signUp: async () => { throw Error('must not sign up after migration'); },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }});
  legacy.storage.setItem('midlane_nyc_supabase_session', legacyStore);
  assert.strictEqual(legacy.storage.getItem('midlane_nyc_supabase_session'), legacyStore);
  const migratedState = await legacy.authApi.ensureGuest();
  assert.strictEqual(migrated, 1); assert.strictEqual(migratedState.uid, 'legacy-uid');
  assert.strictEqual(legacy.storage.getItem('midlane_nyc_supabase_session'), null, 'legacy data is removed only after validated migration');

  let linkArgs;
  const link = harness({ auth: {
    getSession: async () => ({ data: { session: { access_token: 'guest-token', user: { id: 'guest-uid', is_anonymous: true } } }, error: null }),
    linkIdentity: async args => { linkArgs = args; return { data: { identity: { provider: 'google' } }, error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }});
  await link.authApi.ensureGuest(); await link.authApi.linkGoogle();
  assert.strictEqual(linkArgs.provider, 'google'); assert.strictEqual(link.authApi.state().uid, 'guest-uid', 'linking must preserve the anonymous UID');

  let logoutArgs;
  const logout = harness({ auth: {
    getSession: async () => ({ data: { session: { access_token: 'token', user: { id: 'google-uid' } } }, error: null }),
    signOut: async args => { logoutArgs = args; return { error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }});
  let changes = 0; const unsubscribe = logout.authApi.onChange(() => { changes++; });
  await logout.authApi.ensureGuest(); unsubscribe(); await logout.authApi.signOutLocal();
  assert.strictEqual(logoutArgs.scope, 'local'); assert.strictEqual(logout.authApi.state().connected, false);
  assert.strictEqual(changes, 1, 'onChange receives session updates and unsubscribe stops updates');

  const malformed = harness({ auth: { getSession: async () => ({ data: { session: null }, error: null }), signInAnonymously: async () => { throw Error('must not mint guest'); }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } });
  malformed.storage.setItem('midlane_nyc_supabase_session', JSON.stringify({ access_token: 'only-token' }));
  await assert.rejects(malformed.authApi.ensureGuest(), /malformed/); assert(malformed.storage.getItem('midlane_nyc_supabase_session'));

  let refreshErrorSignUps = 0;
  const permanent = harness({ auth: {
    getSession: async () => ({ data: { session: null }, error: new Error('refresh failed') }),
    signInAnonymously: async () => { refreshErrorSignUps++; return { data: { session: null }, error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }});
  await assert.rejects(permanent.authApi.ensureGuest(), /refresh failed/);
  assert.strictEqual(refreshErrorSignUps, 0, 'a known auth refresh error must not mint an anonymous UID');

  let signInArgs;
  const switcher = harness({ auth: {
    signInWithOAuth: async args => { signInArgs = args; return { data: { provider: 'google' }, error: null }; },
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  }});
  await switcher.authApi.signInGoogle();
  assert.strictEqual(signInArgs.provider, 'google'); assert(signInArgs.options.redirectTo.endsWith('/'));

  let factoryOptions;
  const factory = harness({ auth: { getSession: async () => ({ data: { session: null }, error: null }), signInAnonymously: async () => ({ data: { session: { access_token: 't', user: { id: 'u', is_anonymous: true } } }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } });
  factory.context.window.__MIDLANE_SUPABASE_CREATE_CLIENT__ = (_url, _key, options) => { factoryOptions = options; return { auth: { getSession: async () => ({ data: { session: null }, error: null }), signInAnonymously: async () => ({ data: { session: { access_token: 't', user: { id: 'u', is_anonymous: true } } }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }; };
  await factory.authApi.ensureGuest(); assert.strictEqual(factoryOptions.auth.flowType, 'pkce');

  const roomSource = fs.readFileSync(path.join(root, 'nyc-room-adapter.js'), 'utf8');
  let bearer = 'old', refreshes = 0, requests = 0;
  const roomContext = { window: { MidlaneNYCAuth: { ensureGuest: async () => ({ connected: true, uid: 'u' }), accessToken: () => bearer, refreshSession: async () => { refreshes++; bearer = 'new'; return { access_token: bearer, user: { id: 'u' } }; } } }, Promise, setTimeout, clearTimeout, Uint32Array, crypto: { getRandomValues: a => a }, fetch: async (_url, init) => { requests++; assert.strictEqual(init.headers.authorization, `Bearer ${requests === 1 ? 'old' : 'new'}`); return { status: requests === 1 ? 401 : 200, json: async () => ({ ok: true, data: { value: 1 } }) }; } };
  vm.createContext(roomContext); vm.runInContext(roomSource, roomContext); await roomContext.window.MidlaneNYCRoom.call('listMyRooms', {}); assert.strictEqual(refreshes, 1); assert.strictEqual(requests, 2);

  async function callbackFailureScenario(query, label) {
    let anonymous = 0;
    const h = harness({ location: `https://midlane.test/?${query}`, auth: { exchangeCodeForSession: async () => ({ data: {}, error: new Error(label) }), signInAnonymously: async () => { anonymous++; return { data: { session: null }, error: null }; }, getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } });
    await assert.rejects(h.authApi.ensureGuest(), new RegExp(label)); await assert.rejects(h.authApi.ensureGuest(), new RegExp(label)); assert.strictEqual(anonymous, 0, `${label}: signInAnonymously must not run`);
  }
  await callbackFailureScenario('code=bad-code', 'exchange failed');
  await callbackFailureScenario('error_description=denied', 'denied');

  for (const invalidResult of [{ error: new Error('setSession failed'), data: {} }, { error: null, data: { session: null } }]) {
    let anonymous = 0; const h = harness({ auth: { getSession: async () => ({ data: { session: null }, error: null }), setSession: async () => invalidResult, signInAnonymously: async () => { anonymous++; return { data: { session: null }, error: null }; }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } });
    const raw = JSON.stringify({ access_token: 'legacy', refresh_token: 'refresh' }); h.storage.setItem('midlane_nyc_supabase_session', raw); await assert.rejects(h.authApi.ensureGuest()); assert.strictEqual(h.storage.getItem('midlane_nyc_supabase_session'), raw); assert.strictEqual(anonymous, 0);
  }

  let collisionSwitches = 0; const collision = harness({ auth: { getSession: async () => ({ data: { session: { access_token: 'guest-token', user: { id: 'guest', is_anonymous: true } } }, error: null }), linkIdentity: async () => ({ error: new Error('identity collision') }), signInWithOAuth: async () => { collisionSwitches++; }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } });
  await collision.authApi.ensureGuest(); await assert.rejects(collision.authApi.linkGoogle(), /collision/); assert.strictEqual(collision.authApi.state().uid, 'guest'); assert.strictEqual(collision.authApi.accessToken(), 'guest-token'); assert.strictEqual(collisionSwitches, 0);

  const mismatch = harness({ location: 'https://midlane.test/?code=callback', auth: { exchangeCodeForSession: async () => ({ data: { session: { access_token: 'other-token', user: { id: 'other' } } }, error: null }), signInAnonymously: async () => { throw Error('must not mint guest'); }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }); mismatch.storage.setItem('midlane_nyc_google_link_uid', 'expected'); await assert.rejects(mismatch.authApi.ensureGuest(), /different account/); await assert.rejects(mismatch.authApi.ensureGuest(), /different account/);

  let refreshCalls = 0; const refreshed = harness({ auth: { getSession: async () => ({ data: { session: { access_token: 'old-token', user: { id: 'permanent' } } }, error: null }), refreshSession: async () => { refreshCalls++; return { data: { session: { access_token: 'new-token', user: { id: 'permanent' } } }, error: null }; }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }); await refreshed.authApi.ensureGuest(); await refreshed.authApi.refreshSession(); assert.strictEqual(refreshCalls, 1); assert.strictEqual(refreshed.authApi.accessToken(), 'new-token'); assert.strictEqual(refreshed.authApi.state().uid, 'permanent');
  let failedRefreshCalls = 0, failedAnon = 0; const failedRefresh = harness({ auth: { getSession: async () => ({ data: { session: { access_token: 'old-token', user: { id: 'permanent' } } }, error: null }), refreshSession: async () => { failedRefreshCalls++; return { data: {}, error: new Error('refresh denied') }; }, signInAnonymously: async () => { failedAnon++; }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }); await failedRefresh.authApi.ensureGuest(); await assert.rejects(failedRefresh.authApi.refreshSession(), /refresh denied/); assert.strictEqual(failedRefresh.authApi.accessToken(), 'old-token'); assert.strictEqual(failedRefresh.authApi.state().uid, 'permanent'); assert.strictEqual(failedAnon, 0);

  let markerOAuth; const marker = harness({ auth: { signInWithOAuth: async args => { markerOAuth = args; return { data: {}, error: null }; }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }); marker.storage.setItem('midlane_nyc_google_link_uid', 'stale'); await marker.authApi.signInGoogle(); assert([null, ''].includes(marker.storage.getItem('midlane_nyc_google_link_uid'))); assert(markerOAuth);

  let failedFetches = 0, roomRefreshFailures = 0; const roomFail = { window: { MidlaneNYCAuth: { ensureGuest: async () => ({ connected: true, uid: 'u' }), accessToken: () => 'token', refreshSession: async () => { roomRefreshFailures++; throw Error('refresh unavailable'); } } }, Promise, setTimeout, clearTimeout, fetch: async () => { failedFetches++; return { status: 401, json: async () => ({ ok: false }) }; } }; vm.createContext(roomFail); vm.runInContext(roomSource, roomFail); await assert.rejects(roomFail.window.MidlaneNYCRoom.call('listMyRooms', {}), /refresh unavailable/); assert.strictEqual(failedFetches, 1); assert.strictEqual(roomRefreshFailures, 1);
  let second401Fetches = 0, second401Refreshes = 0, secondBearer = 'old'; const roomSecond401 = { window: { MidlaneNYCAuth: { ensureGuest: async () => ({ connected: true, uid: 'u' }), accessToken: () => secondBearer, refreshSession: async () => { second401Refreshes++; secondBearer = 'new'; return { access_token: 'new', user: { id: 'u' } }; } } }, Promise, setTimeout, clearTimeout, fetch: async (_url, init) => { second401Fetches++; assert.strictEqual(init.headers.authorization, `Bearer ${second401Fetches === 1 ? 'old' : 'new'}`); return { status: 401, json: async () => ({ ok: false, message: 'second unauthorized' }) }; } }; vm.createContext(roomSecond401); vm.runInContext(roomSource, roomSecond401); await assert.rejects(roomSecond401.window.MidlaneNYCRoom.call('listMyRooms', {}), /second unauthorized/); assert.strictEqual(second401Fetches, 2); assert.strictEqual(second401Refreshes, 1);
})().catch(error => { console.error(error); process.exitCode = 1; });
