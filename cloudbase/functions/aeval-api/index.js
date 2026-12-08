'use strict';

const http = require('http');
const url = require('url');
const { createAutoStore } = require('./storage');
const { createHandler } = require('./core');

let cachedHandler = null;

function getDefaultHandler(options = {}) {
  if (options.store) return createHandler(options.store);
  if (!cachedHandler) {
    cachedHandler = createHandler(createAutoStore());
  }
  return cachedHandler;
}

function parseEventQuery(event) {
  return (event && (event.queryStringParameters || event.query)) || {};
}

function decodeEventBody(event) {
  if (!event || !event.body) return '';
  if (typeof event.body === 'object') return JSON.stringify(event.body);
  if (event.isBase64Encoded) {
    return Buffer.from(event.body, 'base64').toString('utf8');
  }
  return String(event.body);
}

/**
 * 腾讯云开发 SCF 事件云函数 / HTTP 访问服务统一入口
 */
exports.main = async (event = {}) => {
  const handler = getDefaultHandler();
  // 支持 API 网关 / CloudBase HTTP 访问服务格式
  if (event.httpMethod || (event.requestContext && event.requestContext.http)) {
    const method = event.httpMethod || event.requestContext.http.method || 'GET';
    const rawPath = event.path || (event.requestContext.http && event.requestContext.http.path) || '/';
    return handler({
      method,
      path: rawPath,
      query: parseEventQuery(event),
      headers: event.headers || {},
      bodyText: decodeEventBody(event),
    });
  }
  // 支持 tcb.callFunction 直接调用格式
  return handler({
    method: 'POST',
    path: '/',
    query: {},
    headers: event.headers || {},
    bodyObj: event,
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
