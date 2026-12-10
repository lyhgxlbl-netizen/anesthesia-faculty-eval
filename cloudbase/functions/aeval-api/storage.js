'use strict';

const fs = require('fs');
const path = require('path');

const COLLECTION_NAME = process.env.AEVAL_COLLECTION || 'aeval_kv';
const DOC_ID = process.env.AEVAL_DOC_ID || 'main_state_v8';

function isEmptyPlainObject(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).length === 0;
}

/**
 * CloudBase document update merges fields, and the SDK drops empty objects,
 * so writing tableC: {} leaves the stored map in place. An empty tableC must
 * be sent as a field remove so the stored 教管 scores are actually deleted.
 * removeField() is db.command.remove (or a test double). The returned object
 * is only the database payload; callers keep the logical state separately.
 */
function cloudBaseUpdatePayload(working, removeField) {
  const { _id, ...payload } = working;
  if (!isEmptyPlainObject(payload.tableC)) return payload;
  return { ...payload, tableC: removeField() };
}

function readEnv(env, key) {
  const value = env && env[key];
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/**
 * 组装 tcb.init 参数。只读环境变量，不在代码里写密钥。
 * TCB_SECRET_ID / TCB_SECRET_KEY 是平台保留名，控制台无法保存；
 * 部署时用 AEVAL_SECRET_ID / AEVAL_SECRET_KEY 作为可写别名。
 */
function resolveCloudBaseInitOptions(env = process.env) {
  const envId = readEnv(env, 'TCB_ENV') || readEnv(env, 'TCB_ENV_ID') || readEnv(env, 'SCF_NAMESPACE');
  const opts = {};
  if (envId) opts.env = envId;

  const apiKey = readEnv(env, 'CLOUDBASE_APIKEY');
  if (apiKey) {
    // CloudBase HTTP 云函数不会自动注入临时密钥，按官方规范显式传入 accessKey
    opts.accessKey = apiKey;
    return opts;
  }

  const pairs = [
    ['TENCENTCLOUD_SECRETID', 'TENCENTCLOUD_SECRETKEY', 'TENCENTCLOUD_SESSIONTOKEN'],
    ['TCB_SECRET_ID', 'TCB_SECRET_KEY', ''],
    ['AEVAL_SECRET_ID', 'AEVAL_SECRET_KEY', ''],
  ];
  for (const [idKey, keyKey, tokenKey] of pairs) {
    const secretId = readEnv(env, idKey);
    const secretKey = readEnv(env, keyKey);
    if (!secretId || !secretKey) continue;
    opts.secretId = secretId;
    opts.secretKey = secretKey;
    if (tokenKey) {
      const sessionToken = readEnv(env, tokenKey);
      if (sessionToken) opts.sessionToken = sessionToken;
    }
    return opts;
  }
  return opts;
}

function createCloudBaseStore() {
  let tcb;
  try {
    tcb = require('@cloudbase/node-sdk');
  } catch (err) {
    throw new Error('缺少依赖 @cloudbase/node-sdk，请在腾讯云开发开启自动安装依赖或执行 npm install');
  }

  const opts = resolveCloudBaseInitOptions(process.env);
  if (!opts.env) {
    throw new Error('缺少环境变量 TCB_ENV / TCB_ENV_ID / SCF_NAMESPACE');
  }

  const app = tcb.init(opts);
  const db = app.database();
  let collectionEnsured = false;

  async function ensureCollection() {
    if (collectionEnsured) return;
    try {
      if (typeof db.createCollection === 'function') {
        await db.createCollection(COLLECTION_NAME);
      }
    } catch (_) {
      // 集合已存在或当前凭证无建表权限时忽略，交由读写触发报错
    }
    collectionEnsured = true;
  }

  async function readRaw(createInitialFn) {
    await ensureCollection();
    const coll = db.collection(COLLECTION_NAME);
    const res = await coll.where({ _id: DOC_ID }).limit(1).get();
    if (res && Array.isArray(res.data) && res.data.length > 0) {
      return res.data[0];
    }
    const init = {
      _id: DOC_ID,
      version: 1,
      ...createInitialFn(),
      updatedAt: new Date().toISOString(),
    };
    try {
      await coll.add(init);
      return init;
    } catch (err) {
      const retry = await coll.where({ _id: DOC_ID }).limit(1).get();
      if (retry && Array.isArray(retry.data) && retry.data.length > 0) {
        return retry.data[0];
      }
      throw err;
    }
  }

  return {
    mode: 'cloudbase',
    async getState(createInitialFn) {
      return readRaw(createInitialFn);
    },
    async mutateState(createInitialFn, mutatorFn) {
      const coll = db.collection(COLLECTION_NAME);
      for (let attempt = 0; attempt < 6; attempt++) {
        const current = await readRaw(createInitialFn);
        const expectedVersion = Number(current.version || 1);
        const working = JSON.parse(JSON.stringify(current));
        const outcome = await mutatorFn(working);
        if (outcome && outcome.noWrite) {
          return { state: current, result: outcome.result };
        }
        working.version = expectedVersion + 1;
        working.updatedAt = new Date().toISOString();
        const clearingTableC = isEmptyPlainObject(working.tableC);
        const dbPayload = cloudBaseUpdatePayload(working, () => db.command.remove());
        const upd = await coll.where({ _id: DOC_ID, version: expectedVersion }).update(dbPayload);
        const updatedCount = Number(upd?.updated ?? upd?.stats?.updated ?? 1);
        if (updatedCount > 0) {
          const { _id: _ignored, ...logical } = working;
          let state = { _id: DOC_ID, ...logical };
          if (clearingTableC) {
            try {
              const freshRes = await coll.where({ _id: DOC_ID }).limit(1).get();
              const fresh = freshRes && Array.isArray(freshRes.data) ? freshRes.data[0] : null;
              if (fresh) {
                state = fresh;
                if (!state.tableC || typeof state.tableC !== 'object' || Array.isArray(state.tableC)) {
                  state.tableC = {};
                }
              } else {
                state.tableC = {};
              }
            } catch (_) {
              state.tableC = {};
            }
          }
          return { state, result: outcome ? outcome.result : undefined };
        }
      }
      throw new Error('并发写入冲突，请稍后重试');
    },
  };
}

function createLocalStore(filePath) {
  let cache = null;
  let queue = Promise.resolve();

  function loadFromDisk(createInitialFn) {
    if (cache) return cache;
    if (filePath && fs.existsSync(filePath)) {
      cache = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return cache;
    }
    cache = {
      _id: DOC_ID,
      version: 1,
      ...createInitialFn(),
      updatedAt: new Date().toISOString(),
    };
    if (filePath) persistToDisk(cache);
    return cache;
  }

  function persistToDisk(obj) {
    if (!filePath) return;
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function runExclusive(taskFn) {
    const p = queue.then(taskFn, taskFn);
    queue = p.then(() => {}, () => {});
    return p;
  }

  return {
    mode: filePath ? 'local-file' : 'memory',
    async getState(createInitialFn) {
      return runExclusive(async () => {
        const s = loadFromDisk(createInitialFn);
        return JSON.parse(JSON.stringify(s));
      });
    },
    async mutateState(createInitialFn, mutatorFn) {
      return runExclusive(async () => {
        const current = loadFromDisk(createInitialFn);
        const working = JSON.parse(JSON.stringify(current));
        const outcome = await mutatorFn(working);
        if (outcome && outcome.noWrite) {
          return { state: JSON.parse(JSON.stringify(current)), result: outcome.result };
        }
        working.version = Number(current.version || 1) + 1;
        working.updatedAt = new Date().toISOString();
        cache = working;
        persistToDisk(cache);
        return {
          state: JSON.parse(JSON.stringify(cache)),
          result: outcome ? outcome.result : undefined,
        };
      });
    },
  };
}

function createAutoStore(options = {}) {
  if (options.store) return options.store;
  const driver = process.env.AEVAL_STORAGE || '';
  if (driver === 'memory') return createLocalStore(null);
  if (driver === 'file' || process.env.AEVAL_DATA_FILE) {
    return createLocalStore(process.env.AEVAL_DATA_FILE || path.join('/tmp', 'aeval_cloud_state.json'));
  }
  const hasCloudEnv = Boolean(
    process.env.CLOUDBASE_APIKEY
    || process.env.TENCENTCLOUD_SECRETID
    || process.env.SCF_NAMESPACE
    || process.env.TCB_ENV_ID
  );
  if (hasCloudEnv || driver === 'cloudbase') {
    return createCloudBaseStore();
  }
  return createLocalStore(path.join('/tmp', 'aeval_local_dev_state.json'));
}

module.exports = {
  COLLECTION_NAME,
  DOC_ID,
  isEmptyPlainObject,
  cloudBaseUpdatePayload,
  resolveCloudBaseInitOptions,
  createCloudBaseStore,
  createLocalStore,
  createAutoStore,
};
