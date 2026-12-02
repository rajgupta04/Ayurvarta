const { createProxyMiddleware } = require('http-proxy-middleware');

const DEFAULT_TARGET = 'http://localhost:8000';
const proxyTarget = (
  process.env.REACT_APP_API_BASE_URL ||
  process.env.REACT_APP_BACKEND_URL ||
  DEFAULT_TARGET
).replace(/\/$/, '');

module.exports = function setupProxy(app) {
  app.use(
    [
      '/health',
      '/generate-diet-plan',
      '/diet-jobs',
      '/diet-logs',
      '/auth',
      '/assessments',
      '/profile',
      '/foods',
      '/ai',
    ],
    createProxyMiddleware({
      target: proxyTarget,
      changeOrigin: true,
      secure: false,
      timeout: 120000,
      proxyTimeout: 120000,
      logLevel: 'warn',
    })
  );
};
