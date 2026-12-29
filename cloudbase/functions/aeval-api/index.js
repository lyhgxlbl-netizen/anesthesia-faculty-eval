'use strict';

const http = require('http');
const url = require('url');
const { createAutoStore } = require('./storage');
const { createHandler, isCorsPreflight, corsPreflightResult } = require('./core');

let cachedHandler = null;

function getDefaultHandler(options = {}) {
  if (options.store) return createHandler(options.store);
  if (!cachedHandler) {
    cachedHandler = createHandler(createAutoStore());
  }
  return cachedHandler;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function firstString(...vals) {
  for (const value of vals) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function safeDecode(text) {
  try {
    return decodeURIComponent(String(text).replace(/\+/g, ' '));
  } catch (_) {
    return String(text);
  }
}

function parseQueryString(raw) {
  const out = {};
  if (typeof raw !== 'string' || !raw) return out;
  const source = raw.charAt(0) === '?' ? raw.slice(1) : raw;
  if (!source) return out;
  for (const part of source.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = safeDecode(eq === -1 ? part : part.slice(0, eq));
    const val = eq === -1 ? '' : safeDecode(part.slice(eq + 1));
    if (!key || out[key]) continue;
    if (val !== '') out[key] = val;
  }
  return out;
}

function coerceQueryValue(value) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const coerced = coerceQueryValue(item);
      if (coerced !== '') return coerced;
    }
    return '';
  }
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function flattenQueryObject(obj) {
  const out = {};
  if (!isPlainObject(obj)) return out;
  Object.entries(obj).forEach(([key, value]) => {
    const coerced = coerceQueryValue(value);
    if (coerced !== '') out[key] = coerced;
  });
  return out;
}

function coerceQuerySource(src) {
  if (typeof src !== 'string') return src;
  const trimmed = src.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isPlainObject(parsed)) return parsed;
    } catch (_) {
      // 不是 JSON 时按普通 querystring 解析
    }
  }
  return src;
}

function mergeQuery(sources) {
  const out = {};
  sources.forEach((src) => {
    if (src == null || src === '') return;
    const normalized = coerceQuerySource(src);
    const flat = typeof normalized === 'string' ? parseQueryString(normalized) : flattenQueryObject(normalized);
    Object.entries(flat).forEach(([key, value]) => {
      if (!out[key]) out[key] = value;
    });
  });
  return out;
}

function normalizeHeaders(headers) {
  if (!isPlainObject(headers)) return {};
  const out = {};
  Object.entries(headers).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      const first = value.find((item) => item != null && String(item) !== '');
      if (first != null) out[key] = String(first);
    } else if (value != null && typeof value !== 'object') {
      out[key] = String(value);
    }
  });
  return out;
}

function splitPathAndQuery(raw) {
  const text = String(raw || '').trim();
  if (!text) return { path: '/', query: {} };
  if (/^https?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      return { path: parsed.pathname || '/', query: parseQueryString(parsed.search) };
    } catch (_) {
      // 非法绝对地址时继续按路径字符串切分
    }
  }
  const qIndex = text.indexOf('?');
  const pathPart = (qIndex === -1 ? text : text.slice(0, qIndex)) || '/';
  return {
    path: pathPart.startsWith('/') ? pathPart : `/${pathPart}`,
    query: qIndex === -1 ? {} : parseQueryString(text.slice(qIndex + 1)),
  };
}

function pathScore(path) {
  const clean = String(path || '').replace(/\/+$/, '') || '/';
  return clean === '/' ? 0 : clean.length;
}

function chooseBestRaw(candidates) {
  let best = '';
  let bestScore = -1;
  candidates.forEach((candidate) => {
    if (typeof candidate !== 'string' || !candidate.trim()) return;
    const score = pathScore(splitPathAndQuery(candidate.trim()).path);
    if (score > bestScore) {
      best = candidate.trim();
      bestScore = score;
    }
  });
  return best;
}

function pathBuckets(event) {
  const rc = isPlainObject(event.requestContext) ? event.requestContext : {};
  const http = isPlainObject(rc.http) ? rc.http : {};
  // 只用网关写入的路径字段。不读 x-forwarded-uri 之类可由浏览器带上的头，避免把折叠后的 `/` 改写成任意路由。
  const primary = [event.rawPath, event.requestPath, event.path, rc.path, http.path];
  const secondary = [event.url, event.rawUrl];
  return { primary, secondary, all: primary.concat(secondary) };
}

function pickRawPath(event) {
  const { primary, secondary } = pathBuckets(event);
  const bestPrimary = chooseBestRaw(primary);
  if (bestPrimary && pathScore(splitPathAndQuery(bestPrimary).path) > 0) return bestPrimary;
  return chooseBestRaw(secondary) || bestPrimary || '/';
}

function embeddedQueries(event) {
  const queries = [];
  pathBuckets(event).all.forEach((candidate) => {
    if (typeof candidate !== 'string' || !candidate.includes('?')) return;
    queries.push(splitPathAndQuery(candidate).query);
  });
  return queries;
}

function collectEventHeaders(event) {
  const rc = isPlainObject(event.requestContext) ? event.requestContext : {};
  const http = isPlainObject(rc.http) ? rc.http : {};
  const bags = [
    event.headers,
    event.multiValueHeaders,
    event.headerParameters,
    event.multiValueHeaderParameters,
    rc.headers,
    http.headers,
  ];
  const out = {};
  bags.forEach((bag) => {
    Object.entries(normalizeHeaders(bag)).forEach(([key, value]) => {
      if (value === '') return;
      const existingKey = Object.keys(out).find((k) => k.toLowerCase() === key.toLowerCase());
      if (!existingKey) out[key] = value;
    });
  });
  return out;
}

function explicitMethod(event) {
  const rc = isPlainObject(event.requestContext) ? event.requestContext : {};
  const http = isPlainObject(rc.http) ? rc.http : {};
  return firstString(
    event.httpMethod,
    event.http_method,
    typeof event.method === 'string' ? event.method : '',
    rc.httpMethod,
    typeof rc.method === 'string' ? rc.method : '',
    http.method,
  ).toUpperCase();
}

function looksLikeHttpEvent(event) {
  if (!isPlainObject(event)) return false;
  if (firstString(event.httpMethod, event.http_method)) return true;
  if (typeof event.method === 'string' && event.method.trim()) return true;
  if (typeof event.isBase64Encoded === 'boolean') return true;
  if (event.queryStringParameters != null || event.multiValueQueryStringParameters != null) return true;
  if (event.queryString != null || event.multiValueQueryString != null || typeof event.rawQueryString === 'string') return true;
  const rc = event.requestContext;
  if (isPlainObject(rc) && (rc.http || rc.httpMethod || rc.method || rc.path)) return true;
  if (typeof event.path === 'string' || typeof event.rawPath === 'string' || typeof event.requestPath === 'string') return true;
  if (typeof event.url === 'string' || typeof event.rawUrl === 'string') return true;
  if (event.headers && event.body != null) return true;
  if (isCorsPreflight('', collectEventHeaders(event))) return true;
  return false;
}

function pickMethod(event, hasBody, headers) {
  const explicit = explicitMethod(event);
  if (explicit) return explicit;
  // 只有预检头、没有 httpMethod 时不能按 body 收成 POST，否则会走进动作路由并 404。
  if (isCorsPreflight('', headers)) return 'OPTIONS';
  // 网关没给 method 时：有 body 视为写请求，否则保留 GET，避免把读请求改写成空 POST。
  return hasBody ? 'POST' : 'GET';
}

function decodeEventBody(event) {
  if (!event || event.body == null || event.body === '') return '';
  if (typeof event.body === 'object') {
    try {
      return JSON.stringify(event.body);
    } catch (_) {
      return '';
    }
  }
  if (event.isBase64Encoded) {
    try {
      return Buffer.from(String(event.body), 'base64').toString('utf8');
    } catch (_) {
      return String(event.body);
    }
  }
  return String(event.body);
}

function querySources(event) {
  const rc = isPlainObject(event.requestContext) ? event.requestContext : {};
  return [
    event.queryStringParameters,
    event.multiValueQueryStringParameters,
    event.queryString,
    event.multiValueQueryString,
    event.query,
    event.rawQueryString,
    rc.queryStringParameters,
    rc.multiValueQueryStringParameters,
    rc.queryString,
  ].concat(embeddedQueries(event));
}

/**
 * 腾讯云开发 SCF 事件云函数 / HTTP 访问服务统一入口。
 * 缺 httpMethod 时仍识别 path、query、body 与 event.action，
 * 不能当成 callFunction 的空 query POST，否则 GET ?action=health 会 404「未识别接口动作: /」。
 * OPTIONS（或带 Access-Control-Request-Method 的预检）在进动作路由前直接 204。
 */
exports.main = async (event = {}) => {
  const handler = getDefaultHandler();
  if (!isPlainObject(event)) {
    return handler({ method: 'POST', path: '/', query: {}, headers: {}, bodyText: '', bodyObj: {} });
  }

  const headers = collectEventHeaders(event);
  if (isCorsPreflight(explicitMethod(event), headers)) {
    const originHeader = headers.Origin || headers.origin || headers.ORIGIN || '';
    return corsPreflightResult(originHeader);
  }

  // tcb.callFunction：事件本身就是 { action, payload }，没有 HTTP 字段。
  if (!looksLikeHttpEvent(event)) {
    return handler({
      method: 'POST',
      path: '/',
      query: {},
      headers,
      bodyText: '',
      bodyObj: event,
    });
  }

  const split = splitPathAndQuery(pickRawPath(event));
  const query = mergeQuery(querySources(event));
  if (!query.action && typeof event.action === 'string' && event.action.trim()) {
    query.action = event.action.trim();
  }
  const bodyText = decodeEventBody(event);
  const bodyObj = (!bodyText && isPlainObject(event.payload))
    ? { action: query.action || '', payload: event.payload }
    : null;
  const method = pickMethod(event, Boolean(bodyText) || bodyObj != null, headers);
  return handler({
    method,
    path: split.path || '/',
    query,
    headers,
    bodyText,
    bodyObj,
  });
};

/**
 * 标准 Node.js HTTP Server（支持 CloudBase HTTP 云函数 / 本地开发与 Playwright 联调）
 */
function createServer(options = {}) {
  const handler = getDefaultHandler(options);
  return http.createServer((req, res) => {
    const parsedUrl = url.parse(req.url || '/', true);
    const chunks = [];
    let byteLen = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      byteLen += chunk.length;
      if (byteLen > 4 * 1024 * 1024) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '请求体过大（上限4MB）' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', async () => {
      if (aborted) return;
      const bodyText = Buffer.concat(chunks).toString('utf8');
      const result = await handler({
        method: req.method || 'GET',
        path: parsedUrl.pathname || '/',
        query: parsedUrl.query || {},
        headers: req.headers || {},
        bodyText,
      });
      res.writeHead(result.statusCode || 200, result.headers || { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(result.body || '');
    });
  });
}

exports.createServer = createServer;

// CloudBase HTTP 云函数默认监听 9000 端口；仅在直接运行 node index.js 时启动监听
if (require.main === module) {
  const port = Number(process.env.PORT || process.env.SCF_HTTP_PORT || 9000);
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`[aeval-api] HTTP server listening on http://${host}:${port} (storage=${process.env.AEVAL_STORAGE || 'auto'})`);
  });
}
