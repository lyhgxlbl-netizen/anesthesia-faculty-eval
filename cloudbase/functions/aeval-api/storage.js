'use strict';

const fs = require('fs');
const path = require('path');

const COLLECTION_NAME = process.env.AEVAL_COLLECTION || 'aeval_kv';
const DOC_ID = process.env.AEVAL_DOC_ID || 'main_state_v8';

function createCloudBaseStore() {
  let tcb;
  try {
    tcb = require('@cloudbase/node-sdk');
  } catch (err) {
    throw new Error('缺少依赖 @cloudbase/node-sdk，请在腾讯云开发开启自动安装依赖或执行 npm install');
  }

  const env = process.env.TCB_ENV || process.env.TCB_ENV_ID || process.env.SCF_NAMESPACE;
  if (!env) {
    throw new Error('缺少环境变量 TCB_ENV / TCB_ENV_ID / SCF_NAMESPACE');
  }

  const opts = { env };
  if (process.env.CLOUDBASE_APIKEY) {
    // CloudBase HTTP 云函数不会自动注入临时密钥，按官方规范显式传入 accessKey
    opts.accessKey = process.env.CLOUDBASE_APIKEY;
  } else if (process.env.TENCENTCLOUD_SECRETID && process.env.TENCENTCLOUD_SECRETKEY) {
    opts.secretId = process.env.TENCENTCLOUD_SECRETID;
    opts.secretKey = process.env.TENCENTCLOUD_SECRETKEY;
    if (process.env.TENCENTCLOUD_SESSIONTOKEN) {
      opts.sessionToken = process.env.TENCENTCLOUD_SESSIONTOKEN;
    }
  } else if (process.env.TCB_SECRET_ID && process.env.TCB_SECRET_KEY) {
    opts.secretId = process.env.TCB_SECRET_ID;
    opts.secretKey = process.env.TCB_SECRET_KEY;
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
        const { _id: _omit, ...payload } = working;
        const upd = await coll.where({ _id: DOC_ID, version: expectedVersion }).update(payload);
        const updatedCount = Number(upd?.updated ?? upd?.stats?.updated ?? 1);
        if (updatedCount > 0) {
          return { state: { _id: DOC_ID, ...payload }, result: outcome ? outcome.result : undefined };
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
  createCloudBaseStore,
  createLocalStore,
  createAutoStore,
};
