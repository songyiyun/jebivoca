/**
 * 제비단어 (JebiVoca) - PWA WebAPK 설치용 HTTPS 아이콘 엔드포인트 (/api/icon)
 * - 안드로이드 Chrome WebAPK 빌더는 data: URL이 아닌 실제 HTTPS URL 아이콘을 요구하므로
 *   동일 도메인에서 즉시 제비단어 벡터 아이콘을 반환합니다.
 */
module.exports = function handler(req, res) {
  const rawSize = Number(req.query?.size);
  const size = Number.isFinite(rawSize) && rawSize >= 48 && rawSize <= 1024 ? rawSize : 512;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 36 36">
  <defs>
    <linearGradient id="jebiIconGrad" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#6366f1"/>
      <stop offset="100%" stop-color="#4338ca"/>
    </linearGradient>
  </defs>
  <rect width="36" height="36" rx="8" fill="url(#jebiIconGrad)"/>
  <path d="M28.5 13C26.8 12.2 24.8 12.4 23.2 13.8C20.4 10.6 16.8 8.6 13.2 8.2C14.8 11.4 15.8 14.4 16.2 17C13 18.2 10 19.8 7.5 21.8C9.8 21.6 11.8 21.5 13.4 21.6C12 23.6 10.6 25.6 9.8 27.6C13.4 25.6 16.4 23.2 18.6 20.6C21.8 19.4 24.8 17.6 26.6 15.2C27.4 14.5 28 13.8 28.5 13Z" fill="#ffffff"/>
  <path d="M19.2 18.4C21.8 19.2 24.2 21.2 25.8 23.8C22.8 23 20 21.6 17.6 19.8Z" fill="#c7d2fe"/>
</svg>`;

  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  return res.status(200).send(svg);
};