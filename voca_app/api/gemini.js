/**
 * 제비단어 (JebiVoca) - Vercel Serverless Gemini Proxy (/api/gemini)
 * - 1차 모델: gemini-3.5-flash-lite (503 일시 과부하 및 지연 시 1.2초 간격 최대 3회 자동 재시도)
 * - 2차 모델: gemini-3-flash-preview 폴백 (thinkingConfig 비활성화, JSON 무결성 및 MAX_TOKENS 검증)
 * - Firebase ID 토큰 검증으로 인증된 사용자 요청만 처리합니다.
 */
module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  const origin = String(req.headers?.origin || '');
  const allowedOrigin =
    origin && (origin === 'https://jebivoca.vercel.app' || /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin))
      ? origin
      : 'https://jebivoca.vercel.app';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: { message: 'Method Not Allowed' } });
  }

  const apiKey = String(process.env.API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({
      error: { message: 'Vercel 환경변수 API_KEY가 설정되어 있지 않습니다.' }
    });
  }

  const authHeader = String(req.headers?.authorization || '');
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const firebaseWebApiKey = String(
    process.env.FIREBASE_WEB_API_KEY || 'AIzaSyBZpUB5FEVXoEMdnH8E44BXdEtV7O9etrQ'
  ).trim();

  if (!idToken) {
    return res.status(401).json({
      error: { message: 'AI 분석 기능은 Google 로그인 후 이용할 수 있습니다.' }
    });
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseWebApiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      }
    );
    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !Array.isArray(verifyData?.users) || verifyData.users.length === 0) {
      return res.status(401).json({
        error: { message: '로그인 인증이 만료되었습니다. 다시 로그인해 주세요.' }
      });
    }
  } catch (authErr) {
    return res.status(401).json({
      error: { message: '사용자 인증 확인에 실패했습니다. 잠시 후 다시 시도해 주세요.' }
    });
  }

  const startTime = Date.now();

  try {
    const body =
      typeof req.body === 'string'
        ? JSON.parse(req.body || '{}')
        : req.body && typeof req.body === 'object'
        ? req.body
        : {};

    const contents =
      Array.isArray(body.contents) && body.contents.length > 0 ? body.contents : null;

    if (!contents) {
      return res.status(400).json({
        error: { message: '요청 본문에 유효한 contents 배열이 필요합니다.' }
      });
    }

    const requestedMaxTokens = Number(body?.generationConfig?.maxOutputTokens);
    const isBatchRequest = Number.isFinite(requestedMaxTokens) && requestedMaxTokens >= 3000;
    const OVERALL_DEADLINE_MS = 22000;

    const safeMaxTokens =
      Number.isFinite(requestedMaxTokens) && requestedMaxTokens > 0
        ? Math.min(8192, Math.max(2500, requestedMaxTokens))
        : 2500;

    const incomingGenConfig = { ...(body.generationConfig || {}) };
    delete incomingGenConfig.thinkingConfig;

    const baseGenerationConfig = {
      ...incomingGenConfig,
      temperature: 0.15,
      maxOutputTokens: safeMaxTokens
    };

    const models = isBatchRequest
      ? [
          { name: 'gemini-3.5-flash-lite', useThinkingZero: false, maxWaitMs: 14500 },
          { name: 'gemini-3-flash-preview', useThinkingZero: true, maxWaitMs: 7000 }
        ]
      : [
          { name: 'gemini-3.5-flash-lite', useThinkingZero: false, maxWaitMs: 11500 },
          { name: 'gemini-3-flash-preview', useThinkingZero: true, maxWaitMs: 3500 }
        ];

    let lastStatus = 502;
    const triedErrors = [];

    for (const modelSpec of models) {
      const maxAttemptsForModel = modelSpec.name === 'gemini-3.5-flash-lite' ? 3 : 1;

      for (let attempt = 0; attempt < maxAttemptsForModel; attempt++) {
        const remainingMs = OVERALL_DEADLINE_MS - (Date.now() - startTime);
        if (remainingMs < 2000) break;

        if (attempt > 0) {
          const retryDelayMs = modelSpec.name === 'gemini-3.5-flash-lite' ? 1200 : 400;
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }

        const updatedRemainingMs = OVERALL_DEADLINE_MS - (Date.now() - startTime);
        if (updatedRemainingMs < 2000) break;

        const attemptTimeout = Math.min(modelSpec.maxWaitMs, updatedRemainingMs);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          modelSpec.name
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const modelGenConfig = modelSpec.useThinkingZero
          ? { ...baseGenerationConfig, thinkingConfig: { thinkingBudget: 0 } }
          : { ...baseGenerationConfig };

        const requestPayload = {
          ...body,
          contents,
          generationConfig: modelGenConfig
        };

        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timerId = controller ? setTimeout(() => controller.abort(), attemptTimeout) : null;

        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestPayload),
            signal: controller ? controller.signal : undefined
          });
          if (timerId) clearTimeout(timerId);

          const rawText = await response.text();
          let data = {};
          try {
            data = rawText ? JSON.parse(rawText) : {};
          } catch (parseErr) {
            data = { error: { message: `AI 응답 JSON 파싱 실패 (HTTP ${response.status})` } };
          }

          const hasCandidates = Array.isArray(data?.candidates) && data.candidates.length > 0;
          const finishReason = String(data?.candidates?.[0]?.finishReason || '');
          let isValidJsonIfRequested = true;

          if (response.ok && hasCandidates && baseGenerationConfig.responseMimeType === 'application/json') {
            const parts = data?.candidates?.[0]?.content?.parts || [];
            const rawJsonText = parts
              .filter((p) => !p.thought && typeof p.text === 'string')
              .map((p) => p.text)
              .join('')
              .trim();
            try {
              if (!rawJsonText || finishReason === 'MAX_TOKENS') throw new Error('incomplete_json');
              JSON.parse(rawJsonText);
            } catch (e) {
              isValidJsonIfRequested = false;
            }
          }

          if (response.ok && hasCandidates && isValidJsonIfRequested) {
            return res.status(200).json(data);
          }

          lastStatus = response.ok ? 502 : response.status;
          let errMsg =
            data?.error?.message ||
            (!hasCandidates
              ? 'AI 후보 응답이 비어 있습니다.'
              : !isValidJsonIfRequested
              ? 'AI 응답 JSON이 불완전합니다.'
              : `HTTP ${response.status}`);
          if (
            response.status === 403 ||
            String(errMsg).toLowerCase().includes('permission denied')
          ) {
            errMsg = `API 키 권한 오류(403): ${errMsg}`;
          }

          const isRetryableTransient =
            response.status === 503 ||
            response.status === 502 ||
            response.status === 504 ||
            !isValidJsonIfRequested;

          if (isRetryableTransient && attempt + 1 < maxAttemptsForModel) {
            continue;
          }

          triedErrors.push(`${modelSpec.name}(${response.status}): ${errMsg}`);
          break;
        } catch (fetchErr) {
          if (timerId) clearTimeout(timerId);
          const isTimeout = fetchErr?.name === 'AbortError' || fetchErr?.name === 'TimeoutError';
          lastStatus = isTimeout ? 504 : 502;
          const errMsg = isTimeout
            ? 'AI 서버 응답이 지연되었습니다. 잠시 후 다시 시도해 주세요.'
            : fetchErr?.message || '연결 오류';

          if (attempt + 1 < maxAttemptsForModel) {
            continue;
          }

          triedErrors.push(`${modelSpec.name}(${lastStatus}): ${errMsg}`);
          break;
        }
      }
    }

    return res.status(lastStatus).json({
      error: {
        message:
          triedErrors.length > 0
            ? triedErrors.join(' / ')
            : 'AI 서버 호출 중 오류가 발생했습니다.'
      }
    });
  } catch (error) {
    return res.status(500).json({
      error: { message: error?.message || '서버리스 함수 실행 중 오류가 발생했습니다.' }
    });
  }
};