// Metro config: the default Expo setup, plus a pass-through from the dev server to the backend.
// /api/* and /media/* on the dev server (port 8081) are forwarded to the backend on this computer
// (port 8000). The phone then needs to reach only one address: the one it loaded the app from.
// That also works through `npx expo start --tunnel` when the phone is on another network.
const http = require('http');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const BACKEND = { host: '127.0.0.1', port: Number(process.env.BACKEND_PORT || 8000) };

function forward(req, res) {
  const upstream = http.request(
    { ...BACKEND, path: req.url, method: req.method, headers: { ...req.headers, host: `${BACKEND.host}:${BACKEND.port}` } },
    (r) => { res.writeHead(r.statusCode || 502, r.headers); r.pipe(res); },
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'The backend is not running on this computer (port 8000). Start it, then try again.' }));
  });
  req.pipe(upstream);
}

config.server = config.server || {};
const previous = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const next = previous ? previous(middleware, server) : middleware;
  return (req, res, done) => {
    if (req.url && (req.url.startsWith('/api/') || req.url.startsWith('/media/'))) return forward(req, res);
    return next(req, res, done);
  };
};

module.exports = config;
