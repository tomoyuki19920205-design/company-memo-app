/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"],
  outputFileTracingIncludes: {
    "/api/discovery/read": [
      "./node_modules/pdfjs-dist/cmaps/**",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/@napi-rs/canvas*/**/*",
    ],
    "/api/monthly-sales": [
      "./node_modules/pdfjs-dist/cmaps/**",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      "./node_modules/@napi-rs/canvas*/**/*",
    ],
    '/api/earnings-calendar': ['./server-data/earnings-calendar/**/*.json', './server-data/earnings-calendar/revised-references.json.gz'],
    '/earnings-calendar': ['./server-data/earnings-calendar/schedules.json', './server-data/earnings-calendar/registry.json', './server-data/earnings-calendar/schedule-supplement.json', './server-data/earnings-calendar/calendar-candidates.json'],
  },
  async headers() {
    return [
      {
        // すべてのルートに適用
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            // 自サイト と TDNET Alerts (web-psi-six-68) からの iframe を許可
            value:
              "frame-ancestors 'self' https://web-psi-six-68.vercel.app;",
          },
        ],
      },
    ];
  },
};
module.exports = nextConfig;
